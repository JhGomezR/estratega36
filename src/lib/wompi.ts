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

import { createHash } from 'crypto';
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

/** URL pública (hosted checkout) que abre el cliente para pagar un link. */
export function paymentLinkUrl(id: string): string {
  return `https://checkout.wompi.co/l/${id}`;
}

/** Resuelve una ruta tipo "transaction.id" contra el objeto `data` del evento. */
function resolvePath(data: any, path: string): unknown {
  return path.split('.').reduce<any>((acc, key) => (acc == null ? undefined : acc[key]), data);
}

/** Comparación de hex en tiempo (casi) constante, insensible a mayúsculas. */
function safeHexEqual(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export interface WompiEvent {
  event?: string;
  data?: any;
  timestamp?: number;
  environment?: string;
  signature?: { checksum?: string; properties?: string[] };
}

/**
 * Verifica la firma de un evento WOMPI. Algoritmo oficial:
 *   SHA256( valores(signature.properties, en orden) + timestamp + eventsSecret )
 * y se compara (insensible a mayúsculas) con `signature.checksum`. Devuelve false
 * si falta la firma, las propiedades o el checksum, o si no coincide.
 */
export function verifyEventChecksum(event: WompiEvent, eventsSecret: string): boolean {
  const sig = event?.signature;
  if (!sig?.checksum || !Array.isArray(sig.properties) || sig.properties.length === 0) return false;
  const data = event?.data ?? {};
  let concatenated = '';
  for (const prop of sig.properties) {
    const value = resolvePath(data, prop);
    if (value == null) return false; // una propiedad firmada ausente invalida la firma
    concatenated += String(value);
  }
  concatenated += String(event.timestamp ?? '') + eventsSecret;
  const digest = createHash('sha256').update(concatenated, 'utf8').digest('hex');
  return safeHexEqual(digest, sig.checksum);
}

export interface CreatePaymentLinkParams {
  /** Nombre corto del link (lo ve el cliente). */
  name: string;
  /** Descripción del cobro. */
  description: string;
  /** Monto fijo EN CENTAVOS (COP). null = el cliente elige el monto. */
  amountInCents: number | null;
  /** Un solo pago aprobado (true) o reutilizable (false). */
  singleUse?: boolean;
  /** Referencia interna (aquí: tenantId). Máx 36 chars. */
  sku?: string;
  /** Vencimiento ISO 8601 (opcional). */
  expiresAt?: string;
  /** Redirección tras el pago (opcional). */
  redirectUrl?: string;
}

export interface PaymentLink {
  id: string;
  url: string;
  amountInCents: number | null;
  currency: 'COP';
}

/**
 * Crea un LINK DE PAGO en WOMPI (POST /v1/payment_links) con la llave PRIVADA.
 * Devuelve el id y la URL pública (`checkout.wompi.co/l/{id}`). Solo servidor.
 * El monto va SIEMPRE en centavos; `currency` siempre 'COP'.
 */
export async function createPaymentLink(
  privateKey: string,
  env: WompiEnvironment,
  params: CreatePaymentLinkParams,
): Promise<PaymentLink> {
  const payload: Record<string, unknown> = {
    name: params.name,
    description: params.description,
    single_use: params.singleUse ?? true,
    collect_shipping: false,
  };
  if (params.amountInCents != null) {
    payload.amount_in_cents = params.amountInCents;
    payload.currency = 'COP';
  }
  if (params.sku) payload.sku = params.sku.slice(0, 36);
  if (params.expiresAt) payload.expires_at = params.expiresAt;
  if (params.redirectUrl) payload.redirect_url = params.redirectUrl;

  let res: Response;
  try {
    res = await fetch(`${wompiBaseUrl(env)}/payment_links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${privateKey}` },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
  } catch (e: any) {
    throw new WompiError(e?.message || 'No se pudo conectar con WOMPI.', 'NETWORK', 0);
  }
  const body = await res.json().catch(() => ({} as any));
  if (!res.ok) {
    const err = body?.error;
    const message =
      err?.reason ||
      (err?.messages ? JSON.stringify(err.messages) : undefined) ||
      err?.type ||
      'No se pudo crear el link de pago.';
    throw new WompiError(message, err?.type || `HTTP_${res.status}`, res.status);
  }
  const id = body?.data?.id as string | undefined;
  if (!id) throw new WompiError('WOMPI no devolvió el id del link.', 'NO_ID', res.status);
  return { id, url: paymentLinkUrl(id), amountInCents: params.amountInCents, currency: 'COP' };
}
