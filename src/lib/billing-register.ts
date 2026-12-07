/**
 * Registro de un pago de tenant, COMPARTIDO por el registro manual del operador
 * (`admin/billing/actions.ts → recordPayment`) y por el webhook de WOMPI
 * (`api/wompi/webhook`). Fuente única de verdad del efecto de "pagar":
 *   - deja constancia en `tenants/{id}/payments`,
 *   - avanza `billing.paidThrough` un ciclo (desde hoy o desde la cobertura
 *     vigente, la mayor),
 *   - marca `billing.status = 'al_dia'`,
 *   - REACTIVA el tenant si estaba suspendido por impago.
 *
 * Idempotente para pagos de pasarela: con `wompiTransactionId`, el documento de
 * pago usa un id determinista (`wompi-{txnId}`) y, si ya existe, no se duplica.
 * Solo servidor (Admin SDK sobre el Control Plane).
 */

import { adminDb } from '@/firebase/admin';
import { addCycle, CYCLE_LABEL, type BillingCycle } from '@/lib/billing';
import { formatLongDate, formatMoney } from '@/lib/notification-templates';
import { sendTenantTemplateNotification } from '@/lib/notification-send';
import type { TenantBilling } from '@/lib/types';

export interface RegisterPaymentInput {
  tenantId: string;
  recordedByUid: string;
  recordedByEmail?: string;
  notes?: string;
  /** Origen del pago. Ausente = 'manual'. */
  source?: 'manual' | 'wompi';
  /** Id de la transacción WOMPI (habilita la idempotencia). */
  wompiTransactionId?: string;
  /** Id del link de pago WOMPI que originó la transacción. */
  wompiPaymentLinkId?: string;
  /** Monto pagado en centavos reportado por la pasarela (informativo). */
  paidAmountInCents?: number;
}

export interface RegisterPaymentResult {
  ok: boolean;
  error?: string;
  /** El pago ya estaba registrado (evento repetido) — no se hizo nada. */
  alreadyProcessed?: boolean;
  periodEnd?: string;
  reactivated?: boolean;
}

export async function registerTenantPayment(input: RegisterPaymentInput): Promise<RegisterPaymentResult> {
  const ref = adminDb.collection('tenants').doc(input.tenantId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, error: 'Tenant no encontrado.' };
  const t = snap.data() as { billing?: TenantBilling; status?: string; displayName?: string };
  const billing = t.billing;
  if (!billing?.cycle) return { ok: false, error: 'El tenant no tiene facturación configurada.' };

  const paymentsCol = ref.collection('payments');

  // Idempotencia para pasarela: id determinista por transacción.
  let payRef = paymentsCol.doc();
  if (input.wompiTransactionId) {
    payRef = paymentsCol.doc(`wompi-${input.wompiTransactionId}`);
    if ((await payRef.get()).exists) return { ok: true, alreadyProcessed: true };
  }

  const nowIso = new Date().toISOString();
  // Base: la cobertura vigente si aún es futura, o "ahora" si ya venció.
  const base = new Date(billing.paidThrough).getTime() > Date.now() ? billing.paidThrough : nowIso;
  const periodEnd = addCycle(base, billing.cycle);

  await payRef.set({
    amount: billing.amount ?? 0,
    currency: billing.currency || 'COP',
    cycle: billing.cycle,
    periodStart: base,
    periodEnd,
    paidAt: nowIso,
    recordedByUid: input.recordedByUid,
    ...(input.recordedByEmail ? { recordedByEmail: input.recordedByEmail } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
    source: input.source || 'manual',
    ...(input.wompiTransactionId ? { wompiTransactionId: input.wompiTransactionId } : {}),
    ...(input.wompiPaymentLinkId ? { wompiPaymentLinkId: input.wompiPaymentLinkId } : {}),
    ...(typeof input.paidAmountInCents === 'number' ? { paidAmountInCents: input.paidAmountInCents } : {}),
  });

  const update: Record<string, unknown> = {
    'billing.paidThrough': periodEnd,
    'billing.status': 'al_dia',
    'billing.lastPaymentAt': nowIso,
  };
  const reactivated = t.status === 'inactive';
  if (reactivated) update.status = 'active';
  await ref.update(update);

  // Efectos de notificación al pagar (best effort: una falla aquí NO rompe el
  // registro del pago, que ya quedó hecho):
  //  - Se borran recordatorios y avisos de vencido vigentes (ya no aplican).
  //  - Se envía "gracias por el pago" y, si reactivó, "cuenta reactivada".
  try {
    await clearPaymentNotifications(input.tenantId);

    const ymd = periodEnd.slice(0, 10);
    const expireAt = new Date(Date.now() + NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const vars: Record<string, string> = {
      tenant: t.displayName || '',
      plan: CYCLE_LABEL[billing.cycle as BillingCycle] || String(billing.cycle || ''),
      monto: formatMoney(billing.amount, billing.currency),
      moneda: billing.currency || '',
      fecha: formatLongDate(periodEnd),
    };

    await sendTenantTemplateNotification({
      tenantId: input.tenantId,
      key: 'payment_thanks',
      vars,
      docId: `tpl-payment_thanks-${input.tenantId}-${ymd}`,
      expireAt,
    });
    if (reactivated) {
      await sendTenantTemplateNotification({
        tenantId: input.tenantId,
        key: 'account_reactivated',
        vars,
        docId: `tpl-account_reactivated-${input.tenantId}-${ymd}`,
        expireAt,
      });
    }
  } catch (error) {
    console.error('Efectos de notificación del pago fallaron (tenant):', input.tenantId, error);
  }

  return { ok: true, periodEnd, reactivated };
}

/** Días de retención (TTL) de las notificaciones de pago (gracias/reactivación/vencido). */
const NOTIFICATION_RETENTION_DAYS = 30;

/**
 * Borra las notificaciones de recordatorio (`billing-reminder`) y de vencido
 * (`payment_overdue`) vigentes de un tenant: al pagar dejan de aplicar.
 */
async function clearPaymentNotifications(tenantId: string): Promise<void> {
  try {
    // Solo filtro por tenantId (equality simple, sin índice compuesto) y descarto
    // el `kind` en memoria: por tenant hay muy pocas notificaciones.
    const snap = await adminDb.collection('notifications').where('tenantId', '==', tenantId).get();
    if (snap.empty) return;
    const toClear = new Set(['billing-reminder', 'payment_overdue']);
    const batch = adminDb.batch();
    let n = 0;
    snap.docs.forEach((d) => {
      if (toClear.has((d.data() as { kind?: string }).kind || '')) {
        batch.delete(d.ref);
        n++;
      }
    });
    if (n > 0) await batch.commit();
  } catch (error) {
    console.error('No se pudieron limpiar las notificaciones de pago del tenant:', tenantId, error);
  }
}
