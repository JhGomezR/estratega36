'use server';

/**
 * @fileoverview Server actions del módulo legal del tenant.
 *
 * `acceptTenantLegal` registra la aceptación de los documentos legales vigentes
 * (consentimiento + contrato) por parte del administrador del tenant. Es una
 * acción jurídicamente relevante, por eso corre en el servidor:
 *  - verifica con el ID token que quien acepta es el admin/owner del tenant;
 *  - nunca confía en el tenantId/databaseId que mande el cliente (lo resuelve
 *    desde el Control Plane a partir de los claims);
 *  - acepta las versiones vigentes por tipo y guarda el HASH del contenido
 *    aceptado (valor probatorio) en la base del tenant, y denormaliza el estado
 *    en el Control Plane para el panel del operador.
 */

import { adminDb, getTenantDb } from '@/firebase/admin';
import { requireTenantCaller } from '@/firebase/claims';
import { legalStamp, type LegalVersions } from '@/lib/legal/version';
import { tenantAcceptanceId, type LegalCountryCode, type LegalDocKind } from '@/lib/legal/documents';

const ADMIN_ROLE_NAMES = new Set(['admin', 'super', 'super_admin', 'administrador']);

export async function acceptTenantLegal(input: {
  idToken: string;
  /** Sello (`requiredVersion`) que el cliente mostró; se valida contra el vigente. */
  expectedVersion?: string;
}): Promise<{ success: boolean; error?: string }> {
  let caller: { uid: string; tenantId: string; roleId: string };
  try {
    caller = await requireTenantCaller(input.idToken);
  } catch (e: any) {
    return { success: false, error: e?.message || 'No autenticado.' };
  }

  try {
    // 1) Resolver la base dedicada del tenant desde el Control Plane (nunca del cliente).
    const tenantRef = adminDb.collection('tenants').doc(caller.tenantId);
    const tenantSnap = await tenantRef.get();
    if (!tenantSnap.exists) return { success: false, error: 'El tenant no existe.' };
    const tenant = tenantSnap.data() as { databaseId?: string; ownerUid?: string } | undefined;
    const databaseId = tenant?.databaseId;
    if (!databaseId || databaseId === '(default)') {
      return { success: false, error: 'El tenant no tiene una base dedicada válida.' };
    }
    const db = getTenantDb(databaseId);

    // 2) Autorización: solo el owner o un rol admin del tenant puede aceptar.
    const isOwner = tenant?.ownerUid === caller.uid;
    const userSnap = await db.collection('users').doc(caller.uid).get();
    const userData = userSnap.exists ? (userSnap.data() as { firstName?: string; lastName?: string } | undefined) : undefined;
    const adminName = `${userData?.firstName ?? ''} ${userData?.lastName ?? ''}`.trim() || 'Administrador';
    if (!isOwner) {
      const roleSnap = await db.collection('roles').doc(caller.roleId).get();
      const roleName = (roleSnap.exists ? (roleSnap.data() as { name?: string } | undefined)?.name : '') || '';
      if (!ADMIN_ROLE_NAMES.has(roleName.toLowerCase())) {
        return { success: false, error: 'Solo el administrador del tenant puede aceptar los documentos.' };
      }
    }

    // 3) Config legal vigente (país + versiones requeridas) desde la base del tenant.
    const legalSnap = await db.collection('settings').doc('legal').get();
    const legal = legalSnap.exists
      ? (legalSnap.data() as { country?: LegalCountryCode; requiredVersions?: LegalVersions } | undefined)
      : undefined;
    const country = legal?.country;
    const requiredVersions = legal?.requiredVersions;
    if (!country || !requiredVersions || Object.keys(requiredVersions).length === 0) {
      return { success: false, error: 'La configuración legal del tenant está incompleta. Contacta al operador.' };
    }

    // Anti-TOCTOU: la aceptación debe vincularse a la versión que el cliente vio.
    // Si entre la lectura y la aceptación se publicó una versión nueva, se rechaza
    // para que el representante revise el contenido vigente antes de aceptar.
    const requiredStamp = legalStamp(requiredVersions);
    if (input.expectedVersion && input.expectedVersion !== requiredStamp) {
      return {
        success: false,
        error: 'Los documentos legales cambiaron. Vuelve a revisarlos antes de aceptar.',
      };
    }

    // 4) Registrar la aceptación de cada documento vigente (con hash) + estado.
    const acceptedAt = new Date().toISOString();
    const batch = db.batch();
    const acceptedVersions: LegalVersions = {};
    for (const kind of Object.keys(requiredVersions) as LegalDocKind[]) {
      const version = requiredVersions[kind];
      if (!version || version < 1) continue;
      acceptedVersions[kind] = version;
      // Hash del contenido vigente que el admin está aceptando (si existe).
      const docSnap = await db.collection('legalDocuments').doc(kind).get();
      const contentHash = docSnap.exists ? (docSnap.data() as { contentHash?: string } | undefined)?.contentHash : undefined;
      const docId = tenantAcceptanceId(kind, version);
      batch.set(db.collection('legalAcceptances').doc(docId), {
        documentId: docId,
        kind,
        country,
        version,
        ...(contentHash ? { contentHash } : {}),
        acceptedByUid: caller.uid,
        acceptedByName: adminName,
        acceptedAt,
      });
    }

    const acceptedVersion = legalStamp(acceptedVersions);
    batch.set(
      db.collection('settings').doc('legal'),
      { acceptedVersions, acceptedVersion, acceptedAt, acceptedByUid: caller.uid, acceptedByName: adminName },
      { merge: true }
    );
    await batch.commit();

    // 5) Denormalizar al Control Plane para el panel del operador.
    await tenantRef.set(
      {
        legal: {
          country,
          requiredVersions,
          acceptedVersions,
          requiredVersion: requiredStamp,
          acceptedVersion,
          acceptedAt,
          acceptedByName: adminName,
        },
      },
      { merge: true }
    );

    return { success: true };
  } catch (e: any) {
    // No exponer el mensaje crudo al cliente (puede filtrar databaseId/rutas
    // internas). Se registra en servidor y se devuelve un mensaje genérico.
    console.error('acceptTenantLegal:', e?.message || e);
    return { success: false, error: 'No se pudo registrar la aceptación. Intenta de nuevo o contacta al operador.' };
  }
}
