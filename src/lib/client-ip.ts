/**
 * @fileoverview Extracción/validación de la IP del cliente desde cabeceras de
 * proxy. CN-011: `X-Forwarded-For` lo fija el cliente y puede traer basura o una
 * lista `cliente, proxy1, proxy2`. Validar antes de persistir o de usar la IP
 * para construir una URL evita inyección en rutas (p. ej. ipapi.co) / SSRF y
 * logs envenenados.
 */

/** True si `v` parece una IPv4 (octetos 0-255) o una IPv6 (hex y ':'). */
export function isValidIp(v: string): boolean {
  if (!v || v.length > 45) return false;
  if (/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(v)) {
    return v.split('.').every((o) => Number(o) <= 255);
  }
  return v.includes(':') && /^[0-9a-fA-F:]+$/.test(v);
}

/**
 * Extrae y valida la IP del cliente desde el header `X-Forwarded-For` (toma el
 * primer valor de la lista). Devuelve '' si no hay una IP bien formada.
 */
export function parseClientIp(forwarded: string | null): string {
  if (!forwarded) return '';
  const first = (forwarded.split(',')[0] || '').trim();
  return isValidIp(first) ? first : '';
}
