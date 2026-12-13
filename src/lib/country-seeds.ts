/**
 * Semillas base del catálogo geográfico por país (Control Plane) y el mapeo del
 * código de país (CO/MX/AR/SV/GT) al id del documento `(default)/locations/{id}`.
 *
 * Colombia trae todos sus municipios; los demás traen la base (divisiones de
 * primer nivel + capital con lat/lng), ampliables luego con «Importar».
 * Este módulo NO es 'use server': lo comparten las Server Actions del catálogo
 * y el sembrado de geografía por tenant.
 */

import municipios from '@/data/co-municipios.json';
import mxEstados from '@/data/mx-estados.json';
import arProvincias from '@/data/ar-provincias.json';
import svDepartamentos from '@/data/sv-departamentos.json';
import gtDepartamentos from '@/data/gt-departamentos.json';

export type SeedCity = { label: string; name: string; dept: string; lat: number; lng: number };

/** País del catálogo global: metadatos + datos base. Clave = id de `(default)/locations/{id}`. */
export const COUNTRY_SEEDS: Record<string, { name: string; currency: string; language: string; data: SeedCity[] }> = {
  colombia: { name: 'Colombia', currency: 'COP', language: 'es', data: municipios as SeedCity[] },
  mexico: { name: 'México', currency: 'MXN', language: 'es', data: mxEstados as SeedCity[] },
  argentina: { name: 'Argentina', currency: 'ARS', language: 'es', data: arProvincias as SeedCity[] },
  'el-salvador': { name: 'El Salvador', currency: 'USD', language: 'es', data: svDepartamentos as SeedCity[] },
  guatemala: { name: 'Guatemala', currency: 'GTQ', language: 'es', data: gtDepartamentos as SeedCity[] },
};

/** Países sembrables para la UI del admin (orden de presentación). */
export const SEEDABLE_COUNTRIES: { id: string; name: string }[] = [
  { id: 'colombia', name: 'Colombia' },
  { id: 'mexico', name: 'México' },
  { id: 'argentina', name: 'Argentina' },
  { id: 'el-salvador', name: 'El Salvador' },
  { id: 'guatemala', name: 'Guatemala' },
];

/** Código de país del alta de tenant → id del documento del catálogo global. */
export const COUNTRY_CODE_TO_CATALOG_ID: Record<'CO' | 'MX' | 'AR' | 'SV' | 'GT', string> = {
  CO: 'colombia',
  MX: 'mexico',
  AR: 'argentina',
  SV: 'el-salvador',
  GT: 'guatemala',
};
