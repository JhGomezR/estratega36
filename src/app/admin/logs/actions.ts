'use server';

/**
 * Control Plane — visor de auditoría UNIFICADO. Todos los logs (de cualquier
 * tenant y de la plataforma) viven en la base central `estratega-logs`,
 * etiquetados con `tenantId` (o `'platform'`). Este Server Action (Admin SDK)
 * la consulta con filtro opcional por tenant. Solo operadores con `audit:read`.
 */

import type { Query } from 'firebase-admin/firestore';
import { getLogsDb } from '@/firebase/admin';
import { requirePlatformPermission } from '@/firebase/claims';
import type { AuditLog } from '@/lib/types';

export type AuditLogRow = AuditLog & { id: string };

export async function listAuditLogs(input: {
  idToken: string;
  /** 'all' (todos), 'platform', o un tenantId. */
  scope: string;
  limit?: number;
}): Promise<{ logs?: AuditLogRow[]; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'audit:read');
    const limit = Math.min(Math.max(input.limit ?? 200, 1), 500);

    const col = getLogsDb().collection('auditLogs');
    // 'all' → solo orden por fecha (índice de un campo, automático).
    // por tenant → where + orderBy (requiere índice compuesto tenantId,timestamp).
    const query: Query =
      input.scope && input.scope !== 'all'
        ? col.where('tenantId', '==', input.scope).orderBy('timestamp', 'desc')
        : col.orderBy('timestamp', 'desc');

    const snap = await query.limit(limit).get();
    const logs: AuditLogRow[] = snap.docs.map((d) => {
      const { expireAt, ...rest } = d.data() as AuditLog & { expireAt?: unknown };
      return { id: d.id, ...rest };
    });
    return { logs };
  } catch (e: any) {
    return { error: e?.message || 'No se pudieron cargar los logs.' };
  }
}

/** Marca un log como revisado/solucionado (o lo desmarca). */
export async function setLogResolved(input: {
  idToken: string;
  id: string;
  resolved: boolean;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'audit:read');
    await getLogsDb().collection('auditLogs').doc(input.id).update(
      input.resolved
        ? { resolved: true, resolvedBy: caller.email || caller.uid, resolvedAt: new Date().toISOString() }
        : { resolved: false, resolvedBy: null, resolvedAt: null }
    );
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar el log.' };
  }
}
