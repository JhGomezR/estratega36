/**
 * Escritor central de logs → base dedicada `estratega-logs`, colección
 * `auditLogs`. Soporta categorías: `audit` (acciones), `security` (accesos,
 * bloqueos, intrusiones) y `system` (arranques, cron, fallas críticas).
 *
 * Cada entrada lleva `expireAt` (Timestamp) para la política TTL de Firestore,
 * y `resolved` para poder marcarla como revisada/solucionada desde el visor.
 *
 * Módulo ligero (solo Admin SDK): nunca lanza; loguear no debe romper el flujo.
 */

import { getLogsDb } from '@/firebase/admin';

/** Retención antes del autoborrado por TTL. */
export const LOG_RETENTION_DAYS = 365;

function expireAt(): Date {
  return new Date(Date.now() + LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

type Category = 'audit' | 'security' | 'system';

async function write(entry: Record<string, unknown> & { category: Category; action: string }): Promise<void> {
  try {
    await getLogsDb().collection('auditLogs').add({
      timestamp: new Date().toISOString(),
      resolved: false,
      expireAt: expireAt(),
      ...entry,
    });
  } catch (error) {
    console.error('central-log write failed:', entry.action, error);
  }
}

/** Evento de SEGURIDAD (intentos de acceso, permisos denegados, bloqueos…). */
export async function logSecurity(
  actor: { uid?: string; email?: string | null },
  action: string,
  details?: Record<string, any>,
  tenantId = 'platform'
): Promise<void> {
  await write({
    category: 'security',
    userId: actor.uid || 'anonymous',
    ...(actor.email ? { userEmail: actor.email } : {}),
    tenantId,
    action,
    ...(details ? { details } : {}),
  });
}

/** Evento de SISTEMA (arranque, cron, fallas críticas de la aplicación). */
export async function logSystem(action: string, details?: Record<string, any>): Promise<void> {
  await write({
    category: 'system',
    userId: 'system',
    tenantId: 'platform',
    action,
    ...(details ? { details } : {}),
  });
}

/** Fecha de expiración para escritores que arman su propia entrada (audit). */
export function logExpiry(): Date {
  return expireAt();
}
