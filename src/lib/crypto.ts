/**
 * Cifrado simétrico para secretos en reposo (AES-256-GCM).
 *
 * Se usa para guardar la API key de Inalambria CIFRADA en Firestore (Control
 * Plane). La llave maestra vive en `MESSAGING_ENC_KEY` (env / Secret Manager),
 * NUNCA en Firestore. Solo se usa en el servidor (Node crypto).
 *
 * Formato de salida: base64( iv[12] | authTag[16] | ciphertext ).
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/** Deriva una llave de 32 bytes desde `MESSAGING_ENC_KEY` (cualquier longitud). */
function masterKey(): Buffer {
  const secret = process.env.MESSAGING_ENC_KEY;
  if (!secret) {
    throw new Error('MESSAGING_ENC_KEY no está configurada; no se puede cifrar/descifrar la API key.');
  }
  return createHash('sha256').update(secret, 'utf8').digest(); // 32 bytes
}

/** Cifra un texto plano y devuelve base64(iv|tag|ciphertext). */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

/** Descifra el formato anterior. Lanza si la llave o los datos no cuadran. */
export function decryptSecret(payload: string): string {
  const raw = Buffer.from(payload, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', masterKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
