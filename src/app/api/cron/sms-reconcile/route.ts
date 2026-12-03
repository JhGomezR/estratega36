/**
 * Endpoint de cron para CONCILIAR los envíos SMS asíncronos con Inalambria.
 * Un programador externo lo llama periódicamente. Protegido por `CRON_SECRET`.
 *
 *   GET /api/cron/sms-reconcile?key=<CRON_SECRET>
 *   GET /api/cron/sms-reconcile        (Authorization: Bearer <CRON_SECRET>)
 */

import { reconcileSmsJobs } from '@/lib/sms-reconcile';
import { logSystem } from '@/lib/central-log';
import { authorizeCron } from '@/lib/cron-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = authorizeCron(req);
  if (!auth.ok) return auth.response;
  try {
    const res = await reconcileSmsJobs();
    await logSystem('cron_sms_reconcile', res);
    return Response.json({ ok: true, ...res });
  } catch (e: any) {
    await logSystem('cron_sms_reconcile_error', { error: e?.message || 'error' });
    return Response.json({ ok: false, error: e?.message || 'Error en la conciliación.' }, { status: 500 });
  }
}
