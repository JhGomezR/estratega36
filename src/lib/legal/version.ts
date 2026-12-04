/**
 * @fileoverview Helpers PUROS de versionado legal (sin dependencias de DOM, para
 * usarse tanto en servidor como en cliente). El "sello" combina las versiones de
 * los documentos requeridos en un solo string, de modo que el gate pueda decidir
 * con UNA comparación (`requiredVersion === acceptedVersion`).
 */

import type { LegalDocKind } from './documents';

export type LegalVersions = Partial<Record<LegalDocKind, number>>;

/** Sello combinado: `c@v{n}|k@v{m}` (0 = documento no vigente). */
export function legalStamp(versions: LegalVersions): string {
  return `c@v${versions.consentimiento ?? 0}|k@v${versions.contrato ?? 0}`;
}

/** ¿Hay al menos un documento vigente (versión ≥ 1) que deba aceptarse? */
export function hasRequiredLegal(versions?: LegalVersions): boolean {
  if (!versions) return false;
  return Object.values(versions).some((v) => (v ?? 0) >= 1);
}
