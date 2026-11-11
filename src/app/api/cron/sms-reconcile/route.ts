/**
 * Endpoint de cron para CONCILIAR los envíos SMS asíncronos con Inalambria.
 * Un programador externo lo llama periódicamente. Protegido por `CRON_SECRET`.
 *
 *   GET /api/cron/sms-reconcile?key=<CRON_SECRET>
 *   GET /api/cron/sms-reconcile        (Authorization: Bearer <CRON_SECRET>)
 */

import { reconcileSmsJobs } from '@/lib/sms-reconcile';
import { logSystem } from '@/lib/central-log';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ ok: false, error: 'CRON_SECRET no está configurado en el servidor.' }, { status: 500 });
  }
  const url = new URL(req.url);
  const key = url.searchParams.get('key') || (req.headers.get('authorization') || '').replace('Bearer ', '');
  if (key !== secret) {
    return Response.json({ ok: false, error: 'No autorizado.' }, { status: 401 });
  }
  try {
    const res = await reconcileSmsJobs();
    await logSystem('cron_sms_reconcile', res);
    return Response.json({ ok: true, ...res });
  } catch (e: any) {
    await logSystem('cron_sms_reconcile_error', { error: e?.message || 'error' });
    return Response.json({ ok: false, error: e?.message || 'Error en la conciliación.' }, { status: 500 });
  }
}
