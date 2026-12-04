'use server';

/**
 * @fileoverview Server actions del CATÁLOGO legal (Control Plane). Solo operador
 * de plataforma. Las políticas/contratos son editables y VERSIONADAS:
 *  - `seedLegalCatalog`  — inicializa el catálogo publicando v1 desde la semilla.
 *  - `saveLegalDraft`    — guarda el borrador en edición (HTML con variables).
 *  - `publishLegalVersion` — publica una nueva versión inmutable y la PROPAGA
 *    (fan-out) a la base de cada tenant del país, obligando a re-aceptar.
 *
 * El catálogo vive en `(default)` (legalDocuments/{country}-{kind} + versions/).
 * La escritura es siempre por Admin SDK (las reglas niegan escritura de cliente).
 */

import { z } from 'zod';
import { adminDb, getTenantDb } from '@/firebase/admin';
import { requirePlatformAdmin } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import { legalStamp } from '@/lib/legal/version';
import { hashHtml, ensureCatalogSeeded } from '@/lib/legal/catalog-sync';
import {
  legalCatalogKey,
  legalDocTitle,
  getLegalCountry,
  LEGAL_COUNTRIES,
  type LegalCountryCode,
  type LegalDocKind,
} from '@/lib/legal/documents';
import type { LegalVersionMap } from '@/lib/types';

const COUNTRY = z.enum(['CO', 'MX', 'AR', 'SV', 'GT']);
const KIND = z.enum(['consentimiento', 'contrato']);

/**
 * Inicializa el catálogo publicando v1 (desde el contenido semilla) para los
 * documentos que aún no tengan versión. Idempotente.
 */
export async function seedLegalCatalog(input: {
  idToken: string;
}): Promise<{ success: boolean; created?: number; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    let created = 0;
    for (const c of LEGAL_COUNTRIES) {
      created += await ensureCatalogSeeded(c.code, caller.name || 'Operador');
    }
    await logPlatformAudit(caller, 'legal:seed_catalog', { created });
    return { success: true, created };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo inicializar el catálogo.' };
  }
}

/** Guarda el borrador (HTML + título) de un documento del catálogo. */
export async function saveLegalDraft(input: {
  idToken: string;
  country: LegalCountryCode;
  kind: LegalDocKind;
  html: string;
  title?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const country = COUNTRY.parse(input.country);
    const kind = KIND.parse(input.kind);
    const html = z.string().max(200_000).parse(input.html);
    const title = input.title?.trim() || legalDocTitle(kind, getLegalCountry(country).name);

    const key = legalCatalogKey(country, kind);
    await adminDb.collection('legalDocuments').doc(key).set(
      {
        country,
        kind,
        draftHtml: html,
        draftTitle: title,
        draftUpdatedAt: new Date().toISOString(),
        updatedByName: caller.name || 'Operador',
      },
      { merge: true }
    );
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo guardar el borrador.' };
  }
}

/**
 * Publica una nueva versión inmutable del documento (toma el borrador vigente),
 * sube `currentVersion` y PROPAGA la versión a todos los tenants del país:
 * replica el doc a su base y sube `requiredVersions.{kind}` + sello, dejándolos
 * "pendientes" hasta que re-acepten.
 */
export async function publishLegalVersion(input: {
  idToken: string;
  country: LegalCountryCode;
  kind: LegalDocKind;
  notes?: string;
}): Promise<{ success: boolean; version?: number; affectedTenants?: number; failedTenants?: number; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const country = COUNTRY.parse(input.country);
    const kind = KIND.parse(input.kind);
    const notes = z.string().max(2000).optional().parse(input.notes);

    const key = legalCatalogKey(country, kind);
    const docRef = adminDb.collection('legalDocuments').doc(key);
    const snap = await docRef.get();
    if (!snap.exists) {
      return { success: false, error: 'El documento no existe en el catálogo. Inicialízalo primero.' };
    }
    const data = snap.data() as { draftHtml?: string; draftTitle?: string; currentVersion?: number } | undefined;
    const html = (data?.draftHtml || '').trim();
    if (!html) return { success: false, error: 'El borrador está vacío; no hay nada que publicar.' };

    const nextVersion = (data?.currentVersion || 0) + 1;
    const title = data?.draftTitle?.trim() || legalDocTitle(kind, getLegalCountry(country).name);
    const contentHash = hashHtml(html);
    const publishedAt = new Date().toISOString();

    // 1) Versión inmutable + marcar como vigente en el catálogo.
    await docRef.collection('versions').doc(String(nextVersion)).set({
      version: nextVersion,
      title,
      html,
      contentHash,
      publishedAt,
      publishedByUid: caller.uid,
      publishedByName: caller.name || 'Operador',
      ...(notes ? { notes } : {}),
    });
    await docRef.update({ currentVersion: nextVersion, title });

    // 2) Fan-out: replicar a cada tenant ACTIVADO del país y forzar re-aceptación.
    const tenantsSnap = await adminDb.collection('tenants').where('country', '==', country).get();
    let affected = 0;
    let failed = 0;
    for (const tDoc of tenantsSnap.docs) {
      const t = tDoc.data() as { databaseId?: string } | undefined;
      const databaseId = t?.databaseId;
      if (!databaseId || databaseId === '(default)') continue;
      try {
        const db = getTenantDb(databaseId);
        const legalRef = db.collection('settings').doc('legal');
        const legalSnap = await legalRef.get();
        if (!legalSnap.exists) continue; // tenant sin legal activado: se sembrará al activar.
        const legal = legalSnap.data() as { requiredVersions?: LegalVersionMap } | undefined;

        const requiredVersions: LegalVersionMap = { ...(legal?.requiredVersions || {}), [kind]: nextVersion };
        const requiredVersion = legalStamp(requiredVersions);

        await db.collection('legalDocuments').doc(kind).set({
          country,
          kind,
          version: nextVersion,
          title,
          html,
          contentHash,
          publishedAt,
        });
        await legalRef.set({ requiredVersions, requiredVersion }, { merge: true });
        await tDoc.ref.set({ legal: { country, requiredVersions, requiredVersion } }, { merge: true });
        affected += 1;
      } catch (e: any) {
        failed += 1;
        console.error(`publishLegalVersion: fallo propagando a "${tDoc.id}":`, e?.message);
      }
    }

    await logPlatformAudit(caller, 'legal:publish_version', { country, kind, version: nextVersion, affected, failed });
    return { success: true, version: nextVersion, affectedTenants: affected, failedTenants: failed };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo publicar la versión.' };
  }
}
