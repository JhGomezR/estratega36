/**
 * @fileoverview Render seguro de los documentos legales almacenados (HTML con
 * variables `{{...}}`). Sustituye las variables por los datos del cliente y
 * SANITIZA el resultado con DOMPurify antes de inyectarlo en el DOM (defensa en
 * profundidad: aunque el HTML lo autoría solo un operador de plataforma, nunca
 * se confía en él al renderizar).
 *
 * Usa `dompurify` (navegador) y NO `isomorphic-dompurify`: este último arrastra
 * `jsdom` al bundle del servidor y rompe el build de producción (su `undici`
 * crashea al cargarse en Node). Sin DOM (SSR/prerender) DOMPurify es no-op y
 * devuelve la entrada sin tocar; la sanitización real ocurre en el navegador,
 * que es donde estos documentos se renderizan (el panel/editor cargan los datos
 * client-side). Alineado con la intención original: sanitizar SOLO en cliente.
 */

import DOMPurify from 'dompurify';
import {
  getLegalCountry,
  PRODUCT_NAME,
  PROVIDER_LEGAL_NAME,
  type LegalCountryCode,
} from './documents';

export interface LegalRenderParams {
  companyName?: string;
  representativeName?: string;
  dataRegion?: string;
  country: LegalCountryCode;
  /** Fecha de aceptación (informativa); si viene, se inserta en el texto. */
  acceptanceDate?: string;
}

/** Variables disponibles para el editor WYSIWYG (menú "Insertar variable"). */
export const LEGAL_VARIABLES: { token: string; label: string }[] = [
  { token: 'razonSocial', label: 'Razón social del cliente' },
  { token: 'representante', label: 'Representante legal' },
  { token: 'regionDatos', label: 'Región de datos' },
  { token: 'pais', label: 'País' },
  { token: 'ley', label: 'Ley / marco' },
  { token: 'autoridad', label: 'Autoridad de control' },
  { token: 'derechos', label: 'Derechos del titular' },
  { token: 'notaSensibles', label: 'Nota de datos sensibles' },
  { token: 'proveedor', label: 'Proveedor (AXCYS)' },
  { token: 'producto', label: 'Producto' },
  { token: 'fechaAceptacion', label: 'Fecha de aceptación' },
];

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function valuesFor(params: LegalRenderParams): Record<string, string> {
  const c = getLegalCountry(params.country);
  return {
    razonSocial: params.companyName || '—',
    representante: params.representativeName || '—',
    regionDatos: params.dataRegion || 'la región configurada por el proveedor de nube',
    pais: c.name,
    ley: c.law,
    autoridad: c.authority,
    derechos: c.rights,
    notaSensibles: c.consentNote,
    proveedor: PROVIDER_LEGAL_NAME,
    producto: PRODUCT_NAME,
    fechaAceptacion: params.acceptanceDate ? ` con fecha ${params.acceptanceDate}` : '',
  };
}

/** Sustituye las variables `{{token}}` (valor escapado) por los datos del cliente. */
export function substituteLegalVars(html: string, params: LegalRenderParams): string {
  const values = valuesFor(params);
  return (html || '').replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_m, key: string) => {
    const v = values[key];
    return v !== undefined ? escapeHtml(v) : `{{${key}}}`;
  });
}

/** HTML listo para inyectar: variables sustituidas + sanitizado. */
export function renderLegalHtml(html: string, params: LegalRenderParams): string {
  const substituted = substituteLegalVars(html, params);
  return DOMPurify.sanitize(substituted, { USE_PROFILES: { html: true } });
}

/** Sanitiza HTML tal cual (sin variables), p. ej. para la vista de edición. */
export function sanitizeLegalHtml(html: string): string {
  return DOMPurify.sanitize(html || '', { USE_PROFILES: { html: true } });
}
