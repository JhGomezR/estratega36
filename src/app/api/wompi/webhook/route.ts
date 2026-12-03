/**
 * Webhook de eventos de WOMPI. La pasarela lo invoca cuando una transacción
 * cambia de estado (normalmente a un estado final). Flujo:
 *
 *   1) Verificar la FIRMA del evento con el secreto de eventos (SHA-256 de las
 *      propiedades firmadas + timestamp + secreto). Si no coincide → 401.
 *   2) Solo `transaction.updated` con estado APPROVED acredita el pago.
 *   3) Mapear la transacción al tenant por `payment_link_id` (guardado en
 *      `tenant.wompiPaymentLink.id` al generar el link).
 *   4) Registrar el pago de forma IDEMPOTENTE (reutiliza la lógica compartida de
 *      facturación: avanza la cobertura y reactiva el tenant si estaba suspendido).
 *
 * No usa sesión de usuario: la autenticidad la da la firma. Siempre que el
 * evento se procese o se ignore intencionalmente respondemos 200 (evita
 * reintentos inútiles); solo ante errores de servidor devolvemos 5xx para que
 * WOMPI reintente.
 *
 *   POST /api/wompi/webhook
 */

import { adminDb } from '@/firebase/admin';
import { logSystem, logSecurity } from '@/lib/central-log';
import { logPlatformAudit } from '@/lib/platform-audit';
import { getWompiConfig, getWompiEventsSecret, verifyEventChecksum, type WompiEvent } from '@/lib/wompi';
import { registerTenantPayment } from '@/lib/billing-register';
import type { Tenant } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 'test'|'prod' del evento vs 'sandbox'|'production' de la config. */
function environmentMismatch(eventEnv: string | undefined, cfgEnv: string | undefined): boolean {
  if (!eventEnv || !cfgEnv) return false; // sin dato → no bloqueamos
  const e = eventEnv.toLowerCase();
  if (cfgEnv === 'production') return e.startsWith('test');
  if (cfgEnv === 'sandbox') return e.startsWith('prod');
  return false;
}

export async function POST(req: Request) {
  let event: WompiEvent;
  try {
    event = (await req.json()) as WompiEvent;
  } catch {
    return Response.json({ ok: false, error: 'Cuerpo inválido.' }, { status: 400 });
  }

  // Secreto de eventos (necesario para verificar). Si no está configurado, no
  // podemos validar nada: 500 para que WOMPI reintente cuando se configure.
  let eventsSecret: string;
  try {
    eventsSecret = await getWompiEventsSecret();
  } catch {
    await logSystem('wompi_webhook_not_configured', {});
    return Response.json({ ok: false, error: 'WOMPI no configurado.' }, { status: 500 });
  }

  // 1) Firma.
  if (!verifyEventChecksum(event, eventsSecret)) {
    void logSecurity({ uid: 'system:wompi' }, 'wompi_webhook_bad_signature', { event: event?.event ?? null });
    return Response.json({ ok: false, error: 'Firma inválida.' }, { status: 401 });
  }

  // Entorno coherente (no dejar que un evento de sandbox afecte producción).
  const cfg = await getWompiConfig();
  if (environmentMismatch(event.environment, cfg?.environment)) {
    await logSystem('wompi_webhook_env_mismatch', { eventEnv: event.environment ?? null, cfgEnv: cfg?.environment ?? null });
    return Response.json({ ok: true, ignored: 'environment' });
  }

  // 2) Solo transacciones aprobadas acreditan pago.
  const tx = event?.data?.transaction;
  if (event.event !== 'transaction.updated' || !tx?.id) {
    return Response.json({ ok: true, ignored: 'event' });
  }
  if (tx.status !== 'APPROVED') {
    await logSystem('wompi_webhook_non_approved', { txId: tx.id, status: tx.status ?? null });
    return Response.json({ ok: true, ignored: 'status' });
  }

  // 3) Mapear al tenant por el id del link de pago.
  const linkId: string | undefined = tx.payment_link_id || undefined;
  if (!linkId) {
    await logSystem('wompi_webhook_no_link', { txId: tx.id });
    return Response.json({ ok: true, ignored: 'no_payment_link' });
  }

  try {
    const q = await adminDb.collection('tenants').where('wompiPaymentLink.id', '==', linkId).limit(1).get();
    if (q.empty) {
      await logSystem('wompi_webhook_unmatched_link', { txId: tx.id, linkId });
      return Response.json({ ok: true, ignored: 'unmatched_link' });
    }
    const tenantDoc = q.docs[0];
    const tenantId = tenantDoc.id;
    const tenantData = tenantDoc.data() as Tenant;

    // Guarda defensiva: el tenant debe cobrar por WOMPI.
    if (tenantData.paymentMethod !== 'wompi') {
      await logSystem('wompi_webhook_tenant_not_wompi', { tenantId, txId: tx.id });
      return Response.json({ ok: true, ignored: 'not_wompi' });
    }

    // CN-012: verificar que el MONTO (y la moneda) de la transacción cubran el
    // del LINK que se emitió a este tenant. El id del link, si se filtra, es
    // adivinable/reutilizable; sin este control una transacción por un monto
    // menor acreditaría igual un ciclo completo. Comparamos contra el monto con
    // el que se generó el link (fuente de verdad almacenada), no contra lo que
    // el evento "diga" que es el monto esperado.
    const expectedCents = tenantData.wompiPaymentLink?.amountInCents ?? null;
    if (expectedCents != null) {
      const paidCents = typeof tx.amount_in_cents === 'number' ? tx.amount_in_cents : null;
      const expectedCurrency = (tenantData.wompiPaymentLink?.currency || 'COP').toUpperCase();
      const paidCurrency = (tx.currency ? String(tx.currency) : expectedCurrency).toUpperCase();
      if (paidCents == null || paidCents < expectedCents || paidCurrency !== expectedCurrency) {
        void logSecurity({ uid: 'system:wompi' }, 'wompi_webhook_amount_mismatch', {
          tenantId,
          txId: tx.id,
          expectedCents,
          paidCents,
          expectedCurrency,
          paidCurrency,
        });
        // No es error de servidor: 200 para no reintentar en bucle.
        return Response.json({ ok: true, ignored: 'amount_mismatch' }, { status: 200 });
      }
    }

    const res = await registerTenantPayment({
      tenantId,
      recordedByUid: 'system:wompi',
      source: 'wompi',
      wompiTransactionId: tx.id,
      wompiPaymentLinkId: linkId,
      paidAmountInCents: typeof tx.amount_in_cents === 'number' ? tx.amount_in_cents : undefined,
      notes: `Pago WOMPI · txn ${tx.id}`,
    });

    if (!res.ok) {
      await logSystem('wompi_webhook_register_failed', { tenantId, txId: tx.id, error: res.error ?? null });
      // Error de datos (no transitorio): 200 para no reintentar en bucle.
      return Response.json({ ok: false, error: res.error }, { status: 200 });
    }
    if (res.alreadyProcessed) {
      return Response.json({ ok: true, alreadyProcessed: true });
    }

    await logPlatformAudit({ uid: 'system:wompi' }, 'tenant:payment', {
      tenantId,
      source: 'wompi',
      txId: tx.id,
      periodEnd: res.periodEnd,
      reactivated: !!res.reactivated,
    });
    return Response.json({ ok: true, periodEnd: res.periodEnd, reactivated: !!res.reactivated });
  } catch (e: any) {
    await logSystem('wompi_webhook_error', { txId: tx?.id ?? null, error: e?.message || 'error' });
    // Error transitorio de servidor: 500 para que WOMPI reintente.
    return Response.json({ ok: false, error: 'Error interno.' }, { status: 500 });
  }
}
