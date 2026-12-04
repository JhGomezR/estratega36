'use server';

/**
 * @fileoverview Server actions del módulo legal del tenant.
 *
 * `acceptTenantLegal` registra la aceptación de los documentos legales
 * (consentimiento + contrato) por parte del administrador del tenant. Es una
 * acción jurídicamente relevante, por eso corre en el servidor:
 *  - verifica con el ID token que quien acepta es el admin/owner del tenant;
 *  - nunca confía en el tenantId/databaseId que mande el cliente (lo resuelve
 *    desde el Control Plane a partir de los claims);
 *  - deja constancia (quién, cuándo, versión) en la base del tenant y
 *    denormaliza el estado en el Control Plane para el panel del operador.
 */

import { adminDb, getTenantDb } from '@/firebase/admin';
import { requireTenantCaller } from '@/firebase/claims';
import { requiredLegalDocIds, type LegalCountryCode, type LegalDocKind } from '@/lib/legal/documents';

const ADMIN_ROLE_NAMES = new Set(['admin', 'super', 'super_admin', 'administrador']);

export async function acceptTenantLegal(input: {
  idToken: string;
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
    let isOwner = tenant?.ownerUid === caller.uid;
    let adminName = '';
    const userSnap = await db.collection('users').doc(caller.uid).get();
    const userData = userSnap.exists ? (userSnap.data() as { firstName?: string; lastName?: string } | undefined) : undefined;
    adminName = `${userData?.firstName ?? ''} ${userData?.lastName ?? ''}`.trim() || 'Administrador';
    if (!isOwner) {
      const roleSnap = await db.collection('roles').doc(caller.roleId).get();
      const roleName = (roleSnap.exists ? (roleSnap.data() as { name?: string } | undefined)?.name : '') || '';
      if (!ADMIN_ROLE_NAMES.has(roleName.toLowerCase())) {
        return { success: false, error: 'Solo el administrador del tenant puede aceptar los documentos.' };
      }
    }

    // 3) Config legal vigente (país + versión requerida) desde la base del tenant.
    const legalSnap = await db.collection('settings').doc('legal').get();
    const legal = legalSnap.exists
      ? (legalSnap.data() as { country?: LegalCountryCode; requiredVersion?: string } | undefined)
      : undefined;
    const country = legal?.country;
    const requiredVersion = legal?.requiredVersion;
    if (!country || !requiredVersion) {
      return { success: false, error: 'La configuración legal del tenant está incompleta. Contacta al operador.' };
    }

    // 4) Registrar la aceptación de cada documento requerido + actualizar estado.
    const acceptedAt = new Date().toISOString();
    const batch = db.batch();
    const docIds = requiredLegalDocIds(country, requiredVersion);
    for (const docId of docIds) {
      const kind: LegalDocKind = docId.includes('contrato') ? 'contrato' : 'consentimiento';
      batch.set(db.collection('legalAcceptances').doc(docId), {
        documentId: docId,
        kind,
        country,
        version: requiredVersion,
        acceptedByUid: caller.uid,
        acceptedByName: adminName,
        acceptedAt,
      });
    }
    batch.set(
      db.collection('settings').doc('legal'),
      { acceptedVersion: requiredVersion, acceptedAt, acceptedByUid: caller.uid, acceptedByName: adminName },
      { merge: true }
    );
    await batch.commit();

    // 5) Denormalizar al Control Plane para el panel del operador.
    await tenantRef.set(
      {
        legal: {
          country,
          requiredVersion,
          acceptedVersion: requiredVersion,
          acceptedAt,
          acceptedByName: adminName,
        },
      },
      { merge: true }
    );

    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo registrar la aceptación.' };
  }
}
