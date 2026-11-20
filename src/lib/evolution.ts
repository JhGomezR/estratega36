/**
 * Cliente servidor de Evolution API (gateway de WhatsApp). SOLO servidor.
 *
 * La app habla con Evolution por la RED INTERNA de Docker (estratega_data), no
 * por el dominio público: `EVOLUTION_URL` = http://evolution:8080. La llave
 * global (`EVOLUTION_API_KEY`) va en la cabecera `apikey`.
 *
 * Evolution es SOLO el transporte: el motor de flujos es nuestro intérprete.
 * Aquí viven el envío de texto y la administración de instancias (fase F).
 */

const TIMEOUT_MS = 10_000;

function base(): string {
  const url = process.env.EVOLUTION_URL;
  if (!url) throw new Error('EVOLUTION_URL no está configurada (ej. http://evolution:8080).');
  return url.replace(/\/$/, '');
}

function apiKey(): string {
  const key = process.env.EVOLUTION_API_KEY;
  if (!key) throw new Error('EVOLUTION_API_KEY no está configurada.');
  return key;
}

/** True si el gateway está configurado (para degradar en UI sin romper). */
export function isEvolutionConfigured(): boolean {
  return !!process.env.EVOLUTION_URL && !!process.env.EVOLUTION_API_KEY;
}

export class EvolutionError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'EvolutionError';
    this.status = status;
  }
}

async function call<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${base()}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', apikey: apiKey(), ...(init.headers || {}) },
      cache: 'no-store',
      signal: controller.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = (body as any)?.message || (body as any)?.error || `Evolution HTTP ${res.status}`;
      throw new EvolutionError(typeof message === 'string' ? message : JSON.stringify(message), res.status);
    }
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Envía un mensaje de texto. `number` en formato internacional sin `+` (ej. 573001112233). */
export async function sendText(instance: string, number: string, text: string): Promise<void> {
  const to = number.replace(/@.*$/, '').replace(/\D/g, '');
  await call(`/message/sendText/${encodeURIComponent(instance)}`, {
    method: 'POST',
    body: JSON.stringify({ number: to, text }),
  });
}

// --------- Administración de instancias (fase F) ---------

/** Crea una instancia (Baileys) y la deja lista para emparejar por QR. */
export async function createInstance(instance: string): Promise<any> {
  return call('/instance/create', {
    method: 'POST',
    body: JSON.stringify({ instanceName: instance, integration: 'WHATSAPP-BAILEYS', qrcode: true }),
  });
}

/** Configura el webhook de la instancia para que apunte a la app Estratega. */
export async function setWebhook(instance: string, webhookUrl: string, secret: string): Promise<any> {
  return call(`/webhook/set/${encodeURIComponent(instance)}`, {
    method: 'POST',
    body: JSON.stringify({
      webhook: {
        enabled: true,
        url: webhookUrl,
        // La app verifica esta cabecera para autenticar el webhook.
        headers: { 'x-webhook-secret': secret, 'Content-Type': 'application/json' },
        byEvents: false,
        base64: false,
        events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
      },
    }),
  });
}

/** Estado de conexión de la instancia (open | connecting | close). */
export async function connectionState(instance: string): Promise<string> {
  const body = await call<any>(`/instance/connectionState/${encodeURIComponent(instance)}`);
  return body?.instance?.state ?? body?.state ?? 'unknown';
}

/** QR / código de emparejamiento para conectar el número. */
export async function connectInstance(instance: string): Promise<any> {
  return call(`/instance/connect/${encodeURIComponent(instance)}`);
}
