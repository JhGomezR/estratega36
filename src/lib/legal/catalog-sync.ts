/**
 * @fileoverview Utilidades de SERVIDOR (Admin SDK) para el catálogo legal.
 * Sembrado del catálogo (publicar v1 desde la semilla), lectura de versiones
 * vigentes y replicación a la base de un tenant. NO importa `render.ts` (que
 * arrastra DOMPurify/jsdom); solo helpers puros de versión.
 *
 * Solo debe importarse desde código de servidor (server actions / rutas).
 */

import { createHash } from 'crypto';
import { adminDb } from '@/firebase/admin';
import { legalStamp, type LegalVersions } from './version';
import {
  SEED_LEGAL_DOCS,
  legalCatalogKey,
  LEGAL_DOC_KINDS,
  type LegalCountryCode,
  type LegalDocKind,
} from './documents';

export function hashHtml(html: string): string {
  return createHash('sha256').update(html, 'utf8').digest('hex');
}

export interface CatalogPublishedDoc {
  kind: LegalDocKind;
  version: number;
  title: string;
  html: string;
  contentHash: string;
  publishedAt: string;
}

/**
 * Garantiza que el catálogo tenga una versión PUBLICADA (v1) para cada tipo de
 * documento del país. Idempotente: si ya hay `currentVersion >= 1`, no toca nada.
 */
export async function ensureCatalogSeeded(
  country: LegalCountryCode,
  publishedByName = 'Semilla inicial'
): Promise<number> {
  const publishedAt = new Date().toISOString();
  let seeded = 0;
  for (const seed of SEED_LEGAL_DOCS.filter((s) => s.country === country)) {
    const ref = adminDb.collection('legalDocuments').doc(legalCatalogKey(seed.country, seed.kind));
    const snap = await ref.get();
    const cur = snap.exists ? ((snap.data() as { currentVersion?: number })?.currentVersion || 0) : 0;
    if (cur >= 1) continue;
    const contentHash = hashHtml(seed.html);
    await ref.collection('versions').doc('1').set({
      version: 1,
      title: seed.title,
      html: seed.html,
      contentHash,
      publishedAt,
      publishedByUid: 'system',
      publishedByName,
    });
    await ref.set(
      {
        country: seed.country,
        kind: seed.kind,
        title: seed.title,
        currentVersion: 1,
        draftHtml: seed.html,
        draftTitle: seed.title,
        draftUpdatedAt: publishedAt,
        updatedByName: publishedByName,
      },
      { merge: true }
    );
    seeded += 1;
  }
  return seeded;
}

/** Documentos publicados vigentes de un país (lee versions/{currentVersion}). */
export async function currentCatalogDocs(country: LegalCountryCode): Promise<CatalogPublishedDoc[]> {
  const out: CatalogPublishedDoc[] = [];
  for (const kind of LEGAL_DOC_KINDS) {
    const ref = adminDb.collection('legalDocuments').doc(legalCatalogKey(country, kind));
    const snap = await ref.get();
    if (!snap.exists) continue;
    const ver = (snap.data() as { currentVersion?: number })?.currentVersion || 0;
    if (ver < 1) continue;
    const vSnap = await ref.collection('versions').doc(String(ver)).get();
    if (!vSnap.exists) continue;
    const v = vSnap.data() as { title: string; html: string; contentHash: string; publishedAt: string };
    out.push({ kind, version: ver, title: v.title, html: v.html, contentHash: v.contentHash, publishedAt: v.publishedAt });
  }
  return out;
}

/**
 * Siembra/actualiza los documentos legales vigentes en la base del tenant desde
 * el catálogo (sin marcar aceptación). Devuelve las versiones requeridas y el
 * sello combinado. Garantiza antes que el catálogo del país esté publicado.
 */
export async function seedTenantLegalFromCatalog(
  db: FirebaseFirestore.Firestore,
  country: LegalCountryCode
): Promise<{ requiredVersions: LegalVersions; requiredVersion: string }> {
  await ensureCatalogSeeded(country);
  const docs = await currentCatalogDocs(country);
  const requiredVersions: LegalVersions = {};
  for (const doc of docs) {
    requiredVersions[doc.kind] = doc.version;
    await db.collection('legalDocuments').doc(doc.kind).set({
      country,
      kind: doc.kind,
      version: doc.version,
      title: doc.title,
      html: doc.html,
      contentHash: doc.contentHash,
      publishedAt: doc.publishedAt,
    });
  }
  return { requiredVersions, requiredVersion: legalStamp(requiredVersions) };
}
