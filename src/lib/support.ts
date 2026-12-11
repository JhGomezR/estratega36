/**
 * Resolución del contacto de SOPORTE que ve el app del tenant.
 *
 *  - Soporte PRIMARIO  → lo atiende AXCYS (datos públicos de la empresa).
 *  - Soporte TERCIARIO → lo atiende un reseller (usuario de plataforma
 *    `userType: 'reseller'`); sus datos se denormalizan en la base del tenant
 *    al aprovisionar para no tener que leer el Control Plane desde el cliente.
 *
 * El documento resultante se guarda en `settings/support` de la base del
 * tenant y lo lee la página `/soporte`.
 */

import { PROVIDER_CONTACT_EMAIL, PROVIDER_LEGAL_NAME } from '@/lib/legal/documents';
import type { TenantSupportSettings } from '@/lib/types';

/** Contacto de soporte primario (AXCYS). Datos públicos de la empresa. */
export const AXCYS_SUPPORT: TenantSupportSettings = {
  level: 'primario',
  name: 'AXCYS',
  legalName: PROVIDER_LEGAL_NAME,
  email: PROVIDER_CONTACT_EMAIL,
  web: 'https://axcys.com.co',
};

/**
 * Construye el documento `settings/support`. Para terciario usa los datos del
 * reseller (los que existan); si faltan todos, cae a AXCYS como respaldo seguro
 * para que el tenant nunca quede sin un canal de soporte visible.
 */
export function buildTenantSupportDoc(
  level: 'primario' | 'terciario',
  reseller?: { name?: string; email?: string; phone?: string }
): TenantSupportSettings {
  if (
    level === 'terciario' &&
    reseller &&
    (reseller.name || reseller.email || reseller.phone)
  ) {
    return {
      level: 'terciario',
      name: (reseller.name || '').trim() || 'Soporte',
      ...(reseller.email ? { email: reseller.email } : {}),
      ...(reseller.phone ? { phone: reseller.phone } : {}),
    };
  }
  return AXCYS_SUPPORT;
}
