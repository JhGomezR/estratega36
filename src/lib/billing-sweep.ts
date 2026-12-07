/**
 * Barrido de morosos (compartido por la Server Action y el endpoint de cron).
 * Suspende (status inactive + billing vencido) los tenants ACTIVOS cuya
 * cobertura ya expiró. Nunca lanza por el log; devuelve cuántos suspendió.
 */

import { adminDb } from '@/firebase/admin';
import { CYCLE_LABEL, type BillingCycle } from '@/lib/billing';
import { formatLongDate, formatMoney } from '@/lib/notification-templates';
import { sendTenantTemplateNotification } from '@/lib/notification-send';
import { logPlatformAudit } from '@/lib/platform-audit';
import type { TenantBilling } from '@/lib/types';

/** Días de retención (TTL) del aviso de vencido/suspensión. */
const OVERDUE_RETENTION_DAYS = 30;

export async function sweepOverdueTenants(actorUid = 'system:cron'): Promise<number> {
  const now = Date.now();
  const snap = await adminDb.collection('tenants').where('status', '==', 'active').get();
  const batch = adminDb.batch();
  const suspendedTenants: { id: string; billing?: TenantBilling; displayName?: string }[] = [];
  snap.docs.forEach((d) => {
    const t = d.data() as { billing?: TenantBilling; displayName?: string };
    if (t.billing?.paidThrough && new Date(t.billing.paidThrough).getTime() < now) {
      batch.update(d.ref, { status: 'inactive', 'billing.status': 'vencido' });
      suspendedTenants.push({ id: d.id, billing: t.billing, displayName: t.displayName });
    }
  });

  const suspended = suspendedTenants.length;
  if (suspended > 0) {
    await batch.commit();
    await logPlatformAudit({ uid: actorUid }, 'tenant:billing_sweep', { suspended });

    // Aviso de "pago vencido / servicio suspendido" (best effort: no romper el
    // barrido ya confirmado). Idempotente por periodo (paidThrough).
    const expireAt = new Date(Date.now() + OVERDUE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    for (const st of suspendedTenants) {
      const b = st.billing;
      const ymd = (b?.paidThrough || '').slice(0, 10);
      try {
        await sendTenantTemplateNotification({
          tenantId: st.id,
          key: 'payment_overdue',
          vars: {
            tenant: st.displayName || '',
            plan: b?.cycle ? CYCLE_LABEL[b.cycle as BillingCycle] || String(b.cycle) : '',
            monto: formatMoney(b?.amount, b?.currency),
            moneda: b?.currency || '',
            fecha: formatLongDate(b?.paidThrough),
          },
          docId: `tpl-payment_overdue-${st.id}-${ymd}`,
          expireAt,
        });
      } catch (error) {
        console.error('No se pudo enviar el aviso de vencido al tenant:', st.id, error);
      }
    }
  }
  return suspended;
}
