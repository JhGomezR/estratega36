'use server';

/**
 * Server Actions del panel de WhatsApp de PLATAFORMA (Fase F): visión global del
 * uso y la salud de las instancias por tenant. Solo operadores de plataforma con
 * el permiso `whatsapp:read`.
 */

import { requirePlatformPermission } from '@/firebase/claims';
import { adminDb } from '@/firebase/admin';
import { monthKeyTZ } from '@/lib/tz';
import { isPgConfigured } from '@/lib/pg';
import { listAllConfigsWithUsage } from '@/lib/wa-store';

export interface AdminWaOverviewRow {
  tenantId: string;
  tenantName: string;
  instance: string;
  number: string | null;
  connected: boolean;
  sentThisMonth: number;
  limit: number;
}

/** Resumen cross-tenant: instancias, conexión y consumo del mes. */
export async function adminWhatsappOverview(input: {
  idToken: string;
}): Promise<{ rows?: AdminWaOverviewRow[]; configured: boolean; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'whatsapp:read');
    if (!isPgConfigured()) return { configured: false, rows: [] };

    const month = monthKeyTZ(new Date().toISOString());
    const base = await listAllConfigsWithUsage(month);

    // Enriquecer con el nombre y el cupo del tenant (registro en (default)).
    const rows: AdminWaOverviewRow[] = await Promise.all(
      base.map(async (r) => {
        const snap = await adminDb.collection('tenants').doc(r.tenantId).get();
        const d = snap.data() as { name?: string; maxWhatsappPerMonth?: number } | undefined;
        return {
          tenantId: r.tenantId,
          tenantName: d?.name || r.tenantId,
          instance: r.evolutionInstance,
          number: r.number,
          connected: r.connected,
          sentThisMonth: r.sentThisMonth,
          limit: typeof d?.maxWhatsappPerMonth === 'number' ? d.maxWhatsappPerMonth : 0,
        };
      })
    );
    return { configured: true, rows };
  } catch (e: any) {
    return { configured: false, error: e?.message || 'No se pudo cargar el resumen.' };
  }
}
