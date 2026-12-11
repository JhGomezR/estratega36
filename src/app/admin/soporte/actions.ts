'use server';

/**
 * Control Plane — configuración del SOPORTE PRIMARIO (AXCYS).
 *
 * Guarda título, razón social, correo y web en `platformConfig/support` y, al
 * guardar, los replica (fan-out, best-effort) en `settings/support` de cada
 * tenant con soporte PRIMARIO, para que su página /soporte muestre los datos
 * actualizados sin tener que leer el Control Plane.
 *
 * Solo operadores de plataforma. Acceso por Admin SDK (Server Actions).
 */

import { adminDb, getTenantDb } from '@/firebase/admin';
import { requirePlatformAdmin } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import {
  buildTenantSupportDoc,
  normalizeSupportConfig,
  type SupportConfig,
} from '@/lib/support';

export type { SupportConfig } from '@/lib/support';

export async function getSupportConfig(input: { idToken: string }): Promise<{ config?: SupportConfig; error?: string }> {
  try {
    await requirePlatformAdmin(input.idToken);
    const snap = await adminDb.collection('platformConfig').doc('support').get();
    return { config: normalizeSupportConfig(snap.exists ? (snap.data() as Partial<SupportConfig>) : undefined) };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo cargar la configuración de soporte.' };
  }
}

export async function saveSupportConfig(input: {
  idToken: string;
  config: SupportConfig;
}): Promise<{ success: boolean; updated?: number; scanned?: number; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const clean = normalizeSupportConfig(input.config);
    await adminDb.collection('platformConfig').doc('support').set(clean, { merge: true });

    // Fan-out a los tenants con soporte PRIMARIO (o sin nivel = primario). Los
    // terciarios muestran el contacto del reseller y se excluyen.
    const supportDoc = buildTenantSupportDoc('primario', { axcys: clean });
    const tenantsSnap = await adminDb.collection('tenants').get();
    const targets = tenantsSnap.docs
      .map((d) => {
        const data = d.data() as { databaseId?: string; support?: { level?: string } } | undefined;
        return { id: d.id, databaseId: data?.databaseId, level: data?.support?.level };
      })
      .filter((t) => t.level !== 'terciario' && !!t.databaseId && t.databaseId !== '(default)');

    const scanned = targets.length;
    let updated = 0;
    // Concurrencia acotada: lotes de 10 para no alargar con muchos tenants.
    const CHUNK = 10;
    for (let i = 0; i < targets.length; i += CHUNK) {
      const batch = targets.slice(i, i + CHUNK);
      const results = await Promise.allSettled(
        batch.map((t) => getTenantDb(t.databaseId!).collection('settings').doc('support').set(supportDoc))
      );
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled') updated++;
        else console.error(`saveSupportConfig: fallo al replicar en "${batch[idx].id}":`, (r.reason as any)?.message);
      });
    }

    await logPlatformAudit(caller, 'config:support_update', { scanned, updated });
    return { success: true, updated, scanned };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo guardar la configuración de soporte.' };
  }
}
