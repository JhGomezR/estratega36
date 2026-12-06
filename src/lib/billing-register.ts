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
import { addCycle } from '@/lib/billing';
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
  const t = snap.data() as { billing?: TenantBilling; status?: string };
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

  // CN-005: al pagar, los recordatorios de pago vigentes de ESTE tenant pierden
  // sentido → se borran para que no se acumulen ni confundan al cliente. Best
  // effort: una falla aquí no debe romper el registro del pago (ya hecho).
  await clearBillingReminders(input.tenantId);

  return { ok: true, periodEnd, reactivated };
}

/** Borra las notificaciones de recordatorio de pago (`kind='billing-reminder'`) de un tenant. */
async function clearBillingReminders(tenantId: string): Promise<void> {
  try {
    const snap = await adminDb
      .collection('notifications')
      .where('tenantId', '==', tenantId)
      .where('kind', '==', 'billing-reminder')
      .get();
    if (snap.empty) return;
    const batch = adminDb.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (error) {
    console.error('No se pudieron limpiar los recordatorios de pago del tenant:', tenantId, error);
  }
}
