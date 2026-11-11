/**
 * Conciliación de envíos SMS asíncronos. Recorre los tenants, consulta en
 * Inalambria el estado de cada job pendiente (`queued`/`processing`) y actualiza
 * el registro + el contador de cupo del mes con el número REAL de mensajes.
 *
 * La cuenta de Inalambria es única de plataforma, por eso se usa una sola API
 * key para consultar todos los jobs. Nunca lanza por tenant: aísla errores.
 */

import { adminDb, getTenantDb } from '@/firebase/admin';
import { getInalambriaApiKey, getJob } from '@/lib/inalambria';
import { monthKeyTZ } from '@/lib/tz';
import type { SmsMessageStatus } from '@/lib/types';

function mapStatus(jobStatus: string): SmsMessageStatus | null {
  switch (jobStatus) {
    case 'COMPLETED':
      return 'sent';
    case 'FAILED':
      return 'failed';
    case 'CANCELLED':
      return 'cancelled';
    case 'PENDING':
    case 'AWAITING_ANALYSIS':
    case 'AWAITING_DISPATCH':
    case 'PROCESSING':
      return 'processing';
    default:
      return null;
  }
}

export async function reconcileSmsJobs(): Promise<{ checked: number; updated: number }> {
  let apiKey: string;
  try {
    apiKey = await getInalambriaApiKey();
  } catch {
    return { checked: 0, updated: 0 }; // integración sin configurar → nada que conciliar
  }

  const tenants = await adminDb.collection('tenants').get();
  let checked = 0;
  let updated = 0;

  for (const t of tenants.docs) {
    const databaseId = (t.data() as { databaseId?: string }).databaseId;
    if (!databaseId) continue;
    const db = getTenantDb(databaseId);

    let pending;
    try {
      pending = await db
        .collection('smsMessages')
        .where('status', 'in', ['queued', 'processing'])
        .limit(200)
        .get();
    } catch {
      continue;
    }

    for (const doc of pending.docs) {
      const m = doc.data() as {
        jobId?: string;
        estimatedMessages?: number;
        createdAt?: string;
        status?: SmsMessageStatus;
      };
      if (!m.jobId) continue;
      checked++;

      let job;
      try {
        job = await getJob(apiKey, m.jobId);
      } catch {
        continue;
      }
      if (!job) continue;

      const next = mapStatus(job.status);
      if (!next || next === m.status) continue;

      const estimated = m.estimatedMessages ?? 0;
      const actual = job.nMessages ?? 0;
      const month = monthKeyTZ(m.createdAt || new Date().toISOString());
      const usageRef = db.collection('messaging').doc(`usage-${month}`);

      try {
        await db.runTransaction(async (tx) => {
          const uSnap = await tx.get(usageRef);
          const u = uSnap.data() as { smsReserved?: number; smsSent?: number } | undefined;
          let reserved = u?.smsReserved ?? 0;
          let sent = u?.smsSent ?? 0;

          if (next === 'sent') {
            reserved = Math.max(reserved + (actual - estimated), 0); // ajusta reserva a lo real
            sent += actual;
          } else if (next === 'failed' || next === 'cancelled') {
            reserved = Math.max(reserved - estimated, 0); // libera la reserva
          }
          tx.set(usageRef, { smsReserved: reserved, smsSent: sent }, { merge: true });

          const upd: Record<string, unknown> = { status: next, updatedAt: new Date().toISOString() };
          if (next === 'sent') {
            upd.actualMessages = actual;
            if (job.consumptionId) upd.consumptionId = job.consumptionId;
          }
          if (job.errorCode) upd.errorCode = job.errorCode;
          tx.update(doc.ref, upd);
        });
        updated++;
      } catch {
        // No bloquear la conciliación del resto por un fallo puntual.
      }
    }
  }

  return { checked, updated };
}
