/**
 * Endpoint de cron para la suspensión automática por impago. Un programador
 * EXTERNO (cron del VPS, cron-job.org, etc.) lo llama a la frecuencia deseada.
 * Protegido por el secreto `CRON_SECRET` (env). No usa sesión de usuario.
 *
 *   GET /api/cron/billing?key=<CRON_SECRET>
 *   GET /api/cron/billing        (Authorization: Bearer <CRON_SECRET>)
 */

import { sweepOverdueTenants } from '@/lib/billing-sweep';
import { sendPaymentReminders } from '@/lib/billing-reminders';
import { logSystem } from '@/lib/central-log';
import { authorizeCron } from '@/lib/cron-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = authorizeCron(req);
  if (!auth.ok) return auth.response;
  try {
    // 1) Recordatorios de pago (antes de suspender): avisa a los que están por
    //    vencer según los umbrales configurados (p. ej. 10/5/3/1 días).
    const reminders = await sendPaymentReminders('system:cron');
    // 2) Barrido de morosos: suspende a los que ya vencieron.
    const suspended = await sweepOverdueTenants('system:cron');
    await logSystem('cron_billing_run', { reminders, suspended });
    return Response.json({ ok: true, reminders, suspended });
  } catch (e: any) {
    await logSystem('cron_billing_error', { error: e?.message || 'error' });
    return Response.json({ ok: false, error: e?.message || 'Error en el barrido.' }, { status: 500 });
  }
}
