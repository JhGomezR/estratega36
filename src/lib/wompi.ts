/**
 * Cliente servidor de la pasarela WOMPI. SOLO servidor: lo importan las Server
 * Actions. La cuenta es ÚNICA de plataforma; los secretos viven CIFRADOS en
 * `(default)/integrations/wompi` y se descifran aquí al momento de usarlos.
 *
 * La llave PÚBLICA no es secreta (se usa en el checkout del cliente), por eso se
 * guarda en claro. La llave privada y los secretos de eventos/integridad SÍ son
 * secretos → cifrados en reposo.
 *
 * Docs: https://docs.wompi.co — endpoint de comercio para validar la llave
 * pública y obtener los tokens de aceptación.
 */

import { adminDb } from '@/firebase/admin';
import { decryptSecret } from '@/lib/crypto';
import type { WompiConfig } from '@/lib/types';

export type WompiEnvironment = 'sandbox' | 'production';

/** URL base de la API de WOMPI según el entorno. */
export function wompiBaseUrl(env: WompiEnvironment): string {
  return env === 'production' ? 'https://production.wompi.co/v1' : 'https://sandbox.wompi.co/v1';
}

export class WompiError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'WompiError';
    this.code = code;
    this.status = status;
  }
}

/** Lee el doc de configuración (sin descifrar secretos). */
export async function getWompiConfig(): Promise<WompiConfig | null> {
  const snap = await adminDb.collection('integrations').doc('wompi').get();
  return snap.exists ? (snap.data() as WompiConfig) : null;
}

/** Devuelve la llave privada en claro (solo servidor). Lanza si no está configurada. */
export async function getWompiPrivateKey(): Promise<string> {
  const cfg = await getWompiConfig();
  if (!cfg?.privateKeyCipher) {
    throw new WompiError('La pasarela WOMPI no está configurada.', 'NOT_CONFIGURED', 400);
  }
  return decryptSecret(cfg.privateKeyCipher);
}

/** Devuelve el secreto de eventos en claro (firma de webhooks). Solo servidor. */
export async function getWompiEventsSecret(): Promise<string> {
  const cfg = await getWompiConfig();
  if (!cfg?.eventsSecretCipher) {
    throw new WompiError('WOMPI no tiene configurado el secreto de eventos.', 'NOT_CONFIGURED', 400);
  }
  return decryptSecret(cfg.eventsSecretCipher);
}

/** Devuelve el secreto de integridad en claro (firma del checkout). Solo servidor. */
export async function getWompiIntegritySecret(): Promise<string> {
  const cfg = await getWompiConfig();
  if (!cfg?.integritySecretCipher) {
    throw new WompiError('WOMPI no tiene configurado el secreto de integridad.', 'NOT_CONFIGURED', 400);
  }
  return decryptSecret(cfg.integritySecretCipher);
}

export interface WompiMerchant {
  name: string;
  legalName?: string;
  /** El entorno coincide (pub_test en sandbox, pub_prod en producción). */
  acceptanceToken?: string;
}

/**
 * Valida la llave pública consultando el comercio en WOMPI. Es una llamada de
 * SOLO LECTURA que envía únicamente la llave PÚBLICA (no secreta) — ningún dato
 * del usuario ni secreto sale de la plataforma. Devuelve datos del comercio y el
 * token de aceptación si la llave es válida.
 */
export async function fetchMerchant(publicKey: string, env: WompiEnvironment): Promise<WompiMerchant> {
  const url = `${wompiBaseUrl(env)}/merchants/${encodeURIComponent(publicKey)}`;
  let res: Response;
  try {
    res = await fetch(url, { method: 'GET', cache: 'no-store' });
  } catch (e: any) {
    throw new WompiError(e?.message || 'No se pudo conectar con WOMPI.', 'NETWORK', 0);
  }
  const body = await res.json().catch(() => ({} as any));
  if (!res.ok) {
    const message = body?.error?.reason || body?.error?.type || 'Llave pública inválida o entorno incorrecto.';
    throw new WompiError(message, body?.error?.type || `HTTP_${res.status}`, res.status);
  }
  const data = body?.data || {};
  return {
    name: data?.name || 'Comercio WOMPI',
    legalName: data?.legal_name,
    acceptanceToken: data?.presigned_acceptance?.acceptance_token,
  };
}
