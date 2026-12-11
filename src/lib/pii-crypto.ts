/**
 * @fileoverview Cifrado a nivel de campo para PII de votantes (documento y
 * teléfono), con ÍNDICE CIEGO para búsquedas/duplicados sin revelar el dato.
 *
 * Estrategia:
 *  - `encryptPii` / `decryptPii`: AES-256-GCM (confidencialidad en reposo).
 *  - `blindIndex`: HMAC-SHA256 DETERMINISTA del valor normalizado → permite
 *    comparar igualdad (dedupe, opt-out, búsqueda exacta) sin descifrar.
 *  - La clave maestra vive en `PII_ENC_KEY` (env / Secret Manager), NUNCA en
 *    Firestore ni en el cliente. Solo se usa en el SERVIDOR (Node crypto).
 *
 * Separación de claves: de la maestra se derivan dos subclaves (cifrado y MAC)
 * para no reutilizar el mismo material criptográfico en ambos usos.
 *
 * Formato de salida del cifrado: base64( iv[12] | authTag[16] | ciphertext ).
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto';

function masterKey(): string {
  const secret = process.env.PII_ENC_KEY;
  if (!secret) {
    throw new Error('PII_ENC_KEY no está configurada; no se puede cifrar/descifrar PII de votantes.');
  }
  return secret;
}

/** Subclave de cifrado (32 bytes). */
function encKey(): Buffer {
  return createHash('sha256').update(`${masterKey()}|pii-enc`, 'utf8').digest();
}

/** Subclave MAC para el índice ciego (32 bytes). */
function macKey(): Buffer {
  return createHash('sha256').update(`${masterKey()}|pii-mac`, 'utf8').digest();
}

/** Normaliza un documento para el índice ciego: alfanumérico en mayúsculas. */
export function normalizeIdNumber(value: string): string {
  return (value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Normaliza un teléfono para el índice ciego: últimos 10 dígitos (sin país). */
export function normalizePhoneIndex(value: string): string {
  const digits = (value || '').replace(/\D/g, '');
  return digits.slice(-10);
}

/** HMAC-SHA256 determinista del valor ya normalizado (hex). Cadena vacía → ''. */
export function blindIndex(normalized: string): string {
  if (!normalized) return '';
  return createHmac('sha256', macKey()).update(normalized, 'utf8').digest('hex');
}

/** Cifra un texto plano → base64(iv|tag|ciphertext). */
export function encryptPii(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

/** Descifra el formato anterior. Lanza si la llave o los datos no cuadran. */
export function decryptPii(payload: string): string {
  const raw = Buffer.from(payload, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', encKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
