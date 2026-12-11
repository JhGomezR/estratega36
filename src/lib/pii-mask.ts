/**
 * @fileoverview Enmascaramiento de PII en pantalla (display-only).
 *
 * Reglas de visibilidad por rol (ver `Role.maskPhone` / `Role.maskEmail`):
 *  - Por defecto (campo ausente) el rol ve el dato ENMASCARADO.
 *  - El administrador del tenant puede desactivar el enmascaramiento por rol.
 *  - Los administradores/operadores de plataforma NUNCA se enmascaran.
 *
 * Además, un votante con reclamo en trámite (`claimStatus === 'reclamo'`) se
 * enmascara para TODOS (bloqueo de uso), incluso administradores.
 *
 * Esto es un control de PRESENTACIÓN; no reemplaza el cifrado a nivel de campo.
 */

import type { Role } from '@/lib/types';

/** `3001234567` → `300***4567`. Conserva 3 primeros y 4 últimos dígitos. */
export function maskPhoneValue(value?: string | null): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  const digits = v.replace(/\D/g, '');
  if (digits.length <= 4) return '*'.repeat(Math.max(digits.length, 1));
  const head = digits.slice(0, 3);
  const tail = digits.slice(-4);
  return `${head}***${tail}`;
}

/** `1234567` → `12***567`. Conserva 2 primeros y 3 últimos caracteres. */
export function maskIdNumberValue(value?: string | null): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  if (v.length <= 5) return '*'.repeat(Math.max(v.length, 1));
  return `${v.slice(0, 2)}***${v.slice(-3)}`;
}

/** `juan.perez@dominio.com` → `j***@dominio.com`. Conserva 1er carácter y dominio. */
export function maskEmailValue(value?: string | null): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  const at = v.indexOf('@');
  if (at <= 0) return '***';
  const local = v.slice(0, at);
  const domain = v.slice(at + 1);
  const head = local.slice(0, 1);
  return `${head}***@${domain}`;
}

/**
 * Resuelve si un rol debe ver enmascarados teléfono/correo.
 * `isAdmin` (admin del tenant u operador de plataforma) nunca enmascara.
 * Campo ausente en el rol = enmascarado por defecto.
 */
export function resolveMasking(
  role: Pick<Role, 'maskPhone' | 'maskEmail'> | null | undefined,
  isAdmin: boolean
): { maskPhone: boolean; maskEmail: boolean } {
  if (isAdmin) return { maskPhone: false, maskEmail: false };
  return {
    maskPhone: role?.maskPhone ?? true,
    maskEmail: role?.maskEmail ?? true,
  };
}
