/**
 * Cliente servidor de Inalambria Express (SMS). SOLO servidor: lo importan las
 * Server Actions. La cuenta es ÚNICA de plataforma; la API key vive CIFRADA en
 * `(default)/integrations/inalambria` y se descifra aquí al momento de usarla.
 *
 * Endpoints usados (ver OpenAPI): /messages/send, /messages/send/template,
 * /messages/job/{jobId}, /messages/balance, /messages/history.
 */

import { adminDb } from '@/firebase/admin';
import { decryptSecret } from '@/lib/crypto';
import type { InalambriaConfig } from '@/lib/types';

const BASE_URL = 'https://api.inalambria.express/v1';

/** Error con el código estable del catálogo de Inalambria (p. ej. INSUFFICIENT_BALANCE). */
export class InalambriaError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'InalambriaError';
    this.code = code;
    this.status = status;
  }
}

/** Lee el doc de configuración (sin descifrar la key). */
export async function getInalambriaConfig(): Promise<InalambriaConfig | null> {
  const snap = await adminDb.collection('integrations').doc('inalambria').get();
  return snap.exists ? (snap.data() as InalambriaConfig) : null;
}

/** Devuelve la API key en claro (solo servidor). Lanza si no está configurada. */
export async function getInalambriaApiKey(): Promise<string> {
  const cfg = await getInalambriaConfig();
  if (!cfg?.apiKeyCipher) {
    throw new InalambriaError('La integración de SMS (Inalambria) no está configurada.', 'NOT_CONFIGURED', 400);
  }
  return decryptSecret(cfg.apiKeyCipher);
}

async function call<T = any>(apiKey: string, path: string, init: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
    cache: 'no-store',
  });
  const body = await res.json().catch(() => ({} as any));
  if (!res.ok) {
    const code = body?.data?.errorCode || body?.code || `HTTP_${res.status}`;
    const message = body?.detail || body?.message || 'Error al comunicarse con Inalambria.';
    throw new InalambriaError(message, code, res.status);
  }
  return body as T;
}

export type SendResult =
  | { mode: 'async'; jobId: string; status: string }
  | { mode: 'sync'; consumptionId: string; amount: number; messages: number };

function normalizeSend(body: any): SendResult {
  if (body?.jobId) return { mode: 'async', jobId: body.jobId, status: body.status };
  return { mode: 'sync', consumptionId: body.consumptionId, amount: body.amount, messages: body.messages };
}

/** Envío masivo del MISMO texto a varios destinatarios (E.164). Modo async. */
export async function sendSms(
  apiKey: string,
  params: { content: string; recipients: string[]; scheduledAt?: string; flashSms?: boolean }
): Promise<SendResult> {
  const body = await call(apiKey, '/messages/send', {
    method: 'POST',
    body: JSON.stringify({ ...params, async: true }),
  });
  return normalizeSend(body);
}

/** Envío PERSONALIZADO con plantilla `{{var}}` y variables por destinatario. Modo async. */
export async function sendSmsTemplate(
  apiKey: string,
  params: {
    pattern: string;
    recipients: { phone: string; variables: Record<string, string | number> }[];
    scheduledAt?: string;
    flashSms?: boolean;
  }
): Promise<SendResult> {
  const body = await call(apiKey, '/messages/send/template', {
    method: 'POST',
    body: JSON.stringify({ ...params, async: true }),
  });
  return normalizeSend(body);
}

export interface JobStatus {
  id: string;
  status: 'PENDING' | 'AWAITING_ANALYSIS' | 'AWAITING_DISPATCH' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  consumptionId: string | null;
  amount: number | null;
  nMessages: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

/** Estado de un job async (para conciliación). */
export async function getJob(apiKey: string, jobId: string): Promise<JobStatus | null> {
  return call<JobStatus | null>(apiKey, `/messages/job/${encodeURIComponent(jobId)}`, { method: 'GET' });
}

export interface Balance {
  balance: number;
  currency: string;
  estimatedMessages: number;
}

/** Saldo GLOBAL de la cuenta de plataforma (panel admin). */
export async function getBalance(apiKey: string): Promise<Balance> {
  return call<Balance>(apiKey, '/messages/balance', { method: 'GET' });
}

/** Historial GLOBAL de la cuenta de plataforma (panel admin). */
export async function getHistory(
  apiKey: string,
  query?: { limit?: number; offset?: number }
): Promise<{ consumptions: any[]; total: number }> {
  const qs = new URLSearchParams();
  if (query?.limit) qs.set('limit', String(query.limit));
  if (query?.offset) qs.set('offset', String(query.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return call(apiKey, `/messages/history${suffix}`, { method: 'GET' });
}
