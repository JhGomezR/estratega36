/**
 * @fileoverview Derivación de permisos RBAC a partir de los MÓDULOS de un plan.
 *
 * El gating real es PLAN ∩ RBAC: un plan define qué módulos existen y cada rol
 * define qué acciones puede hacer. Por eso los permisos de los roles de un
 * tenant NO son arbitrarios: solo tienen sentido los de grupos cuyos módulos
 * están incluidos en el plan (ver `PERMISSION_GROUP_MODULES` en types.ts).
 *
 * Reglas (petición del producto):
 *  - El rol fundador "Admin" lleva POR DEFECTO TODOS los permisos del plan.
 *  - Si el plan cambia, los permisos del Admin se recomputan (gana los módulos
 *    nuevos, pierde los que el plan ya no incluye).
 *  - Los demás roles se PODAN a los módulos vigentes (se retiran permisos de
 *    módulos que el plan ya no incluye), pero no se les agregan nuevos: esos
 *    los asigna el operador del tenant a la carta.
 *
 * Funciones PURAS (sin dependencias de servidor): seguras de importar en
 * cualquier lado. El re-sync contra Firestore vive en `@/firebase/role-sync`.
 */

import { permissionGroups, PERMISSION_GROUP_MODULES, APP_MODULES } from '@/lib/types';

/** Todas las claves de módulo conocidas (equivale a "plan que habilita todo"). */
export const ALL_MODULE_KEYS: string[] = APP_MODULES.map((m) => m.key);

/**
 * Permisos del rol Admin para un conjunto de módulos de plan: TODAS las acciones
 * de cada grupo cuyos módulos intersectan con `planModules`. Los grupos sin
 * módulos (p. ej. `log`, exclusivo de la administración de plataforma) nunca se
 * incluyen.
 */
export function adminPermissionsForModules(planModules: readonly string[]): string[] {
  const enabled = new Set(planModules);
  const perms: string[] = [];
  for (const [group, actions] of Object.entries(permissionGroups)) {
    const groupModules = PERMISSION_GROUP_MODULES[group] ?? [];
    if (groupModules.length === 0) continue; // log → nunca a un tenant
    if (groupModules.some((m) => enabled.has(m))) {
      for (const action of actions) perms.push(`${group}:${action}`);
    }
  }
  return perms;
}

/** True si `permission` (`grupo:accion`) sigue habilitado por los módulos del plan. */
export function isPermissionEnabledByModules(
  permission: string,
  planModules: readonly string[]
): boolean {
  const group = permission.split(':')[0];
  const groupModules = PERMISSION_GROUP_MODULES[group] ?? [];
  if (groupModules.length === 0) return false;
  const enabled = new Set(planModules);
  return groupModules.some((m) => enabled.has(m));
}

/**
 * Poda la lista de permisos de un rol a los habilitados por `planModules`
 * (retira los de módulos ausentes; NO agrega). Preserva el orden original.
 */
export function prunePermissionsToModules(
  permissions: readonly string[],
  planModules: readonly string[]
): string[] {
  return permissions.filter((p) => isPermissionEnabledByModules(p, planModules));
}
