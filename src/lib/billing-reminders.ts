/**
 * Envío de RECORDATORIOS DE PAGO a los tenants antes del vencimiento.
 *
 * Lo invoca el cron de facturación (`/api/cron/billing`). Para cada tenant ACTIVO
 * con cobro (`billing.amount > 0`) calcula los días que faltan hasta su fecha de
 * corte y, al cruzar uno de los umbrales configurados (p. ej. 10/5/3/1), crea
 * una notificación dirigida al tenant en `(default)/notifications` (la misma
 * bandeja que ve el tenant).
 *
 * PAGADO vs NO PAGADO (requisito): la fecha de corte NO se toma del flag
 * `billing.paidThrough` a secas, sino que se VALIDA contra el HISTORIAL DE PAGOS
 * del tenant (`tenants/{id}/payments`, que incluye pagos en efectivo Y por
 * pasarela WOMPI — ambos pasan por `registerTenantPayment`). Se usa el mayor
 * `periodEnd` pagado como cobertura real:
 *  - Si hay un pago que cubre hasta una fecha futura lejana → no se recuerda
 *    (ya pagó, por cualquier método).
 *  - Si NO hay pagos (tenant recién creado, en gracia inicial) → se usa
 *    `paidThrough` como primera fecha límite y SÍ se recuerda.
 * Así, un pago (efectivo o WOMPI) registrado en el historial suprime el aviso,
 * y la ausencia de pago lo dispara.
 *
 * IDEMPOTENCIA: el id del documento es determinista
 * (`billing-reminder__{tenantId}__{YYYY-MM-DD}__{umbral}d`), así que:
 *  - correr el cron varias veces el mismo día NO duplica el aviso;
 *  - al pagar, `paidThrough` avanza → nuevo periodo → nuevos ids (se vuelve a
 *    avisar en el siguiente ciclo), sin tocar los avisos del periodo anterior.
 *
 * Para precisión de "1 día antes", el cron externo debe correr DIARIAMENTE. El
 * algoritmo es tolerante a días perdidos: si se salta una corrida, en la
 * siguiente envía el umbral que corresponda (con el nº de días REAL en el texto).
 */

import { adminDb } from '@/firebase/admin';
import { daysUntilDue, CYCLE_LABEL, type BillingCycle } from '@/lib/billing';
import { normalizeBillingConfig, renderReminderTemplate } from '@/lib/billing-config';
import { logPlatformAudit } from '@/lib/platform-audit';
import type { TenantBilling } from '@/lib/types';

export async function sendPaymentReminders(actorUid = 'system:cron'): Promise<number> {
  const cfgSnap = await adminDb.collection('platformConfig').doc('billing').get();
  const cfg = normalizeBillingConfig(cfgSnap.exists ? cfgSnap.data() : undefined);
  if (!cfg.remindersEnabled || cfg.notifyDaysBefore.length === 0) return 0;

  // Umbrales ascendentes para elegir el MENOR umbral T tal que días <= T.
  const thresholdsAsc = [...cfg.notifyDaysBefore].sort((a, b) => a - b);
  const now = Date.now();

  // CN-003: filtramos los ACTIVOS en el servidor (los suspendidos los maneja el
  // barrido). Evita cargar todos los tenants y hacer lecturas N+1 innecesarias.
  const snap = await adminDb.collection('tenants').where('status', '==', 'active').get();
  let created = 0;

  for (const doc of snap.docs) {
    const t = doc.data() as {
      billing?: TenantBilling;
      displayName?: string;
      wompiPaymentLink?: { url?: string };
      paymentMethod?: string;
    };

    const b = t.billing;
    if (!b?.cycle) continue;                       // sin facturación configurada
    if (!(typeof b.amount === 'number' && b.amount > 0)) continue; // planes gratis no cobran

    // Cobertura REAL validada contra el historial de pagos (efectivo + WOMPI).
    // CN-001: tomamos la fecha de corte MÁS LEJANA entre el historial de pagos y
    // el flag `billing.paidThrough`, para no avisar a quien tiene una extensión
    // de gracia manual (escrita solo en paidThrough, sin registro de pago).
    const paidUntil = await latestPaidPeriodEnd(doc.ref);
    const coverageEnd = latestDate(paidUntil, b.paidThrough);
    if (!coverageEnd) continue;                    // sin fecha de corte determinable

    const days = daysUntilDue(coverageEnd, now);
    if (days === null || days < 0) continue;      // ya vencido → barrido, no recordatorio

    // Menor umbral configurado que ya alcanzamos.
    const threshold = thresholdsAsc.find((x) => days <= x);
    if (threshold === undefined) continue;        // aún más lejos que el mayor umbral

    const ymd = new Date(coverageEnd).toISOString().slice(0, 10);
    const id = `billing-reminder__${doc.id}__${ymd}__${threshold}d`;
    const nref = adminDb.collection('notifications').doc(id);
    if ((await nref.get()).exists) continue;      // ya avisado este umbral/periodo

    const vars: Record<string, string> = {
      dias: String(days),
      fecha: formatDate(coverageEnd),
      monto: formatAmount(b.amount, b.currency),
      moneda: b.currency || '',
      plan: CYCLE_LABEL[b.cycle as BillingCycle] || String(b.cycle || ''),
      tenant: t.displayName || '',
    };

    let body = renderReminderTemplate(cfg.reminderBody, vars);
    // Si el tenant cobra por WOMPI y tiene un link vigente, lo incluimos.
    if (t.paymentMethod === 'wompi' && t.wompiPaymentLink?.url) {
      body += `\n\nPaga aquí: ${t.wompiPaymentLink.url}`;
    }

    await nref.set({
      title: renderReminderTemplate(cfg.reminderTitle, vars),
      body,
      imageUrl: '',
      audience: 'tenant',
      tenantId: doc.id,
      status: 'activo',
      kind: 'billing-reminder',
      createdAt: new Date().toISOString(),
      // CN-005: expiración automática por TTL de Firestore. Un recordatorio deja
      // de tener sentido poco después de la fecha de corte, así que lo marcamos
      // para autoborrado (coverageEnd + gracia) y la colección no se acumula.
      expireAt: reminderExpiry(coverageEnd),
    });
    created++;
  }

  if (created > 0) {
    await logPlatformAudit({ uid: actorUid }, 'tenant:billing_reminders', { created });
  }
  return created;
}

/** Días de gracia tras la fecha de corte antes de autoborrar el recordatorio. */
const REMINDER_GRACE_DAYS = 15;

/** Timestamp de expiración (TTL) de un recordatorio: coverageEnd + gracia. */
function reminderExpiry(coverageEnd: string): Date {
  const base = new Date(coverageEnd).getTime();
  const ms = Number.isFinite(base) ? base : Date.now();
  return new Date(ms + REMINDER_GRACE_DAYS * 24 * 60 * 60 * 1000);
}

/** La más LEJANA de dos fechas ISO (ignora nulos/invalidas). `null` si no hay ninguna. */
function latestDate(a?: string | null, b?: string | null): string | null {
  const cands = [a, b].filter((x): x is string => !!x && Number.isFinite(new Date(x).getTime()));
  if (cands.length === 0) return null;
  return cands.sort((x, y) => new Date(y).getTime() - new Date(x).getTime())[0];
}

/**
 * Mayor `periodEnd` del historial de pagos del tenant (efectivo + WOMPI) =
 * fecha hasta la que REALMENTE pagó. `null` si no hay pagos (gracia inicial).
 */
async function latestPaidPeriodEnd(
  tenantRef: FirebaseFirestore.DocumentReference
): Promise<string | null> {
  const snap = await tenantRef
    .collection('payments')
    .orderBy('periodEnd', 'desc')
    .limit(1)
    .get();
  if (snap.empty) return null;
  const d = snap.docs[0].data() as { periodEnd?: string };
  return d.periodEnd || null;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('es-CO', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

function formatAmount(amount: number, currency?: string): string {
  try {
    return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(amount || 0);
  } catch {
    return String(amount ?? 0);
  }
}
