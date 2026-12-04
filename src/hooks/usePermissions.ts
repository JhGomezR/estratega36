
"use client"

import { useDoc, useFirestore, useMemoFirebase, useUser, usePlatformClaims } from "@/firebase"
import type { Role, User } from "@/lib/types"
import { permissionGroups } from "@/lib/types"
import { doc } from "firebase/firestore"
import { useCallback, useMemo } from "react"

export function usePermissions() {
  const { user: authUser, isUserLoading: isAuthLoading } = useUser()
  const firestore = useFirestore()
  const claims = usePlatformClaims()

  const userRef = useMemoFirebase(
    () => (firestore && authUser ? doc(firestore, `users/${authUser.uid}`) : null),
    [firestore, authUser]
  )
  const { data: user, isLoading: isUserLoading } = useDoc<User>(userRef)

  const roleRef = useMemoFirebase(
    () => (firestore && user?.roleId ? doc(firestore, `roles/${user.roleId}`) : null),
    [firestore, user?.roleId]
  )
  const { data: role, isLoading: isRoleLoading } = useDoc<Role>(roleRef)

  const permissions = useMemo(() => {
    // Platform operators (claim `platformAdmin`) get full access — this is what
    // grants total control when they enter a tenant ("impersonation"). Replaces
    // the previous hardcoded super-admin email.
    if (claims?.platformAdmin) {
        const allPermissions = new Set<string>();
        Object.keys(permissionGroups).forEach(module => {
            permissionGroups[module].forEach(action => {
                allPermissions.add(`${module}:${action}`);
            });
        });
        return allPermissions;
    }
    if (!role) return new Set<string>()
    return new Set(role.permissions)
  }, [role, claims])
  
  // IMPORTANTE: estas funciones DEBEN ser estables (useCallback). Varias páginas
  // las pasan como dependencia de useMemoFirebase; si cambiaran de identidad en
  // cada render, la ref de Firestore se recrearía y useCollection se re-suscribiría
  // en bucle (spinner infinito + consultas repetidas). Dependen solo de `permissions`.
  const hasPermission = useCallback(
    (permission: string) => permissions.has(permission),
    [permissions]
  )

  const hasAnyPermission = useCallback(
    (permissionsToCheck: string[]) => permissionsToCheck.some(p => permissions.has(p)),
    [permissions]
  )

  // Admin del tenant (o operador de plataforma). Mismo criterio que el resto del
  // código: rol cuyo nombre incluye "admin"/"super". Los admin quedan exentos de
  // las restricciones de visibilidad por campaña.
  const isAdmin = useMemo(() => {
    if (claims?.platformAdmin) return true;
    const name = role?.name?.toLowerCase() || "";
    return name.includes("admin") || name.includes("super");
  }, [claims, role]);

  return {
    user,
    role,
    isAdmin,
    permissions,
    hasPermission,
    hasAnyPermission,
    isLoading: isAuthLoading || isUserLoading || isRoleLoading,
  }
}
