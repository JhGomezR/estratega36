/**
 * @fileoverview Autenticación de endpoints de cron por secreto compartido
 * (`CRON_SECRET`). SOLO servidor. No usa sesión de usuario.
 *
 * CN-007: la comparación del secreto es en TIEMPO CONSTANTE (hash SHA-256 +
 * `timingSafeEqual`) para no filtrar información por canal de temporización.
 * Hashear ambos lados iguala la longitud (evita el throw de `timingSafeEqual`
 * por tamaños distintos y no filtra la longitud del secreto).
 */

import { createHash, timingSafeEqual } from 'crypto';

/** Comparación en tiempo constante de dos strings. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Extrae el secreto presentado por el llamador: cabecera `Authorization:
 * Bearer <secreto>` (preferida) o, por compatibilidad, el query param `key`.
 */
export function extractCronKey(req: Request): string {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) return auth.slice('Bearer '.length).trim();
  const url = new URL(req.url);
  return url.searchParams.get('key') || '';
}

/**
 * Autoriza una petición de cron contra `CRON_SECRET`. Devuelve:
 *  - `{ ok: true }` si el secreto coincide;
 *  - `{ ok: false, response }` con la respuesta HTTP a devolver (500 si falta la
 *    configuración, 401 si no autoriza). No revela cuál de los dos falló.
 */
export function authorizeCron(req: Request): { ok: true } | { ok: false; response: Response } {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: 'CRON_SECRET no está configurado en el servidor.' },
        { status: 500 }
      ),
    };
  }
  const key = extractCronKey(req);
  if (!key || !safeEqual(key, secret)) {
    return { ok: false, response: Response.json({ ok: false, error: 'No autorizado.' }, { status: 401 }) };
  }
  return { ok: true };
}
