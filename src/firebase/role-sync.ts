/**
 * @fileoverview Re-sincroniza los roles de un tenant con los módulos de su plan.
 * SOLO servidor (usa el Admin SDK). Ver reglas en `@/lib/role-permissions`.
 */

import type { Firestore } from 'firebase-admin/firestore';
import { adminPermissionsForModules, prunePermissionsToModules } from '@/lib/role-permissions';

/** Compara dos listas de permisos como conjuntos (orden/duplicados irrelevantes). */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  for (const x of b) if (!sa.has(x)) return false;
  return true;
}

/**
 * Ajusta los permisos de TODOS los roles de `db` a los módulos `modules`:
 *  - rol `admin` → set COMPLETO del plan (gana módulos nuevos, pierde ausentes).
 *  - resto de roles → se PODAN a los módulos vigentes (no se agregan nuevos).
 *
 * Es idempotente (omite escrituras no-op) y se ejecuta en un solo batch.
 * Devuelve cuántos roles cambiaron.
 */
export async function resyncTenantRoles(
  db: Firestore,
  modules: readonly string[]
): Promise<number> {
  const rolesSnap = await db.collection('roles').get();
  if (rolesSnap.empty) return 0;
  const adminPerms = adminPermissionsForModules(modules);
  const batch = db.batch();
  let changed = 0;
  for (const roleDoc of rolesSnap.docs) {
    const current: string[] = Array.isArray(roleDoc.data()?.permissions)
      ? (roleDoc.data()!.permissions as string[])
      : [];
    const next = roleDoc.id === 'admin' ? adminPerms : prunePermissionsToModules(current, modules);
    if (!sameSet(current, next)) {
      batch.update(roleDoc.ref, { permissions: next });
      changed++;
    }
  }
  if (changed > 0) await batch.commit();
  return changed;
}
