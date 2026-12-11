/**
 * Resolución del contacto de SOPORTE que ve el app del tenant.
 *
 *  - Soporte PRIMARIO  → lo atiende AXCYS. Sus datos (título, razón social,
 *    correo y web) son CONFIGURABLES desde /admin/soporte y se guardan en
 *    `platformConfig/support` (Control Plane). Los valores por defecto viven en
 *    `AXCYS_SUPPORT` por si la configuración aún no existe.
 *  - Soporte TERCIARIO → lo atiende un reseller (usuario de plataforma
 *    `userType: 'reseller'`); su contacto (nombre, correo de soporte, teléfono y
 *    web) se denormaliza en la base del tenant al aprovisionar.
 *
 * El documento resultante se guarda en `settings/support` de la base del
 * tenant y lo lee la página `/soporte`.
 *
 * Módulo PURO (sin 'use server') para poder compartirse entre las Server
 * Actions del admin y el cliente.
 */

import { PROVIDER_CONTACT_EMAIL, PROVIDER_LEGAL_NAME } from '@/lib/legal/documents';
import type { TenantSupportSettings } from '@/lib/types';

/** Configuración editable del soporte primario (AXCYS). */
export type SupportConfig = {
  name: string;
  legalName?: string;
  email?: string;
  web?: string;
};

/** Contacto de soporte primario (AXCYS) por defecto. Datos públicos. */
export const AXCYS_SUPPORT: TenantSupportSettings = {
  level: 'primario',
  name: 'AXCYS',
  legalName: PROVIDER_LEGAL_NAME,
  email: PROVIDER_CONTACT_EMAIL,
  web: 'https://axcys.com.co',
};

/**
 * Sanea la configuración de soporte de AXCYS. Un campo ausente (undefined) cae
 * al valor por defecto; un campo en blanco ('') se respeta como vacío para
 * permitir borrarlo. Acota longitudes.
 */
export function normalizeSupportConfig(raw?: Partial<SupportConfig> | null): SupportConfig {
  const r = raw || {};
  const pick = (v: string | undefined, def: string | undefined) =>
    (v === undefined ? def ?? '' : v).trim();
  const name = (pick(r.name, AXCYS_SUPPORT.name) || AXCYS_SUPPORT.name).slice(0, 120);
  const legalName = pick(r.legalName, AXCYS_SUPPORT.legalName).slice(0, 200);
  const email = pick(r.email, AXCYS_SUPPORT.email).slice(0, 160);
  const web = pick(r.web, AXCYS_SUPPORT.web).slice(0, 200);
  return {
    name,
    ...(legalName ? { legalName } : {}),
    ...(email ? { email } : {}),
    ...(web ? { web } : {}),
  };
}

/**
 * Construye el documento `settings/support` que se replica en la base del
 * tenant. Primario → config de AXCYS (o defaults). Terciario → datos del
 * reseller (los que existan); si faltan todos, cae a AXCYS como respaldo seguro
 * para que el tenant nunca quede sin un canal de soporte visible.
 */
export function buildTenantSupportDoc(
  level: 'primario' | 'terciario',
  opts?: {
    axcys?: Partial<SupportConfig> | null;
    reseller?: { name?: string; email?: string; phone?: string; web?: string };
  }
): TenantSupportSettings {
  const reseller = opts?.reseller;
  if (
    level === 'terciario' &&
    reseller &&
    (reseller.name || reseller.email || reseller.phone || reseller.web)
  ) {
    return {
      level: 'terciario',
      name: (reseller.name || '').trim() || 'Soporte',
      ...(reseller.email ? { email: reseller.email } : {}),
      ...(reseller.phone ? { phone: reseller.phone } : {}),
      ...(reseller.web ? { web: reseller.web } : {}),
    };
  }
  const axcys = normalizeSupportConfig(opts?.axcys);
  return { level: 'primario', ...axcys };
}
