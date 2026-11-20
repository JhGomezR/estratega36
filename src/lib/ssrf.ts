/**
 * Guardas anti-SSRF para las llamadas HTTP salientes que dispara un flujo de
 * WhatsApp (nodo `http`). El tenant controla la URL, así que un flujo malicioso
 * podría apuntar a la red interna (metadata de la nube, Postgres, Evolution,
 * Traefik). Aquí BLOQUEAMOS esquemas no-http y destinos privados/loopback.
 *
 * Lógica pura y testeable. La protección real exige además re-resolver el DNS
 * tras validar (defensa contra rebinding) — eso lo hace el fetch guardado.
 */

/** Rango de IP privado/reservado conocido (bloqueado). */
function isBlockedIPv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([a, Number(m[2]), Number(m[3]), Number(m[4])].some((n) => n > 255)) return true;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // loopback
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local / metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast / reservado
  return false;
}

/** True si una IP (v4 o v6) resuelta cae en un rango interno/reservado. */
function isBlockedAddress(ip: string): boolean {
  const addr = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/^::ffff:/, '');
  if (isBlockedIPv4(addr)) return true;
  if (addr === '::1' || addr === '::') return true;
  if (addr.startsWith('fc') || addr.startsWith('fd')) return true; // ULA
  if (addr.startsWith('fe80')) return true; // link-local
  return false;
}

/** Nombres de host internos que no deben alcanzarse desde un flujo. */
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'postgres',
  'redis',
  'evolution',
  'traefik',
  'metadata',
  'metadata.google.internal',
]);

export interface SsrfCheck {
  ok: boolean;
  reason?: string;
}

/** Valida una URL de nodo `http`. No resuelve DNS (eso va en el fetch guardado). */
export function checkOutboundUrl(raw: string): SsrfCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'URL inválida.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: `Esquema no permitido: ${url.protocol}` };
  }
  // hostname de IPv6 viene entre corchetes: los quitamos para comparar.
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.has(host)) {
    return { ok: false, reason: `Host interno bloqueado: ${host}` };
  }
  // IPv6 loopback / ULA / link-local.
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
    return { ok: false, reason: 'IPv6 interno bloqueado.' };
  }
  if (isBlockedIPv4(host)) {
    return { ok: false, reason: `IP privada/reservada bloqueada: ${host}` };
  }
  // `.localhost`, `.internal`, `.local` resuelven a la red interna.
  if (/\.(localhost|internal|local)$/.test(host)) {
    return { ok: false, reason: `Dominio interno bloqueado: ${host}` };
  }
  return { ok: true };
}

/**
 * Resuelve el hostname y verifica que NINGUNA IP resuelta sea interna. Cierra el
 * hueco de SSRF por DNS (un dominio público que apunta a una IP privada, p. ej.
 * a 169.254.169.254). Solo servidor (usa el módulo `dns`).
 */
async function assertResolvesToPublic(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, '');
  // Si ya es IP literal, checkOutboundUrl la validó; no hace falta resolver.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return;
  const { lookup } = await import('dns/promises');
  let records: Array<{ address: string }> = [];
  try {
    records = await lookup(host, { all: true });
  } catch {
    throw new Error('Petición bloqueada (SSRF): no se pudo resolver el host.');
  }
  for (const r of records) {
    if (isBlockedAddress(r.address)) {
      throw new Error(`Petición bloqueada (SSRF): ${host} resuelve a una IP interna.`);
    }
  }
}

/**
 * fetch guardado: valida el esquema/host, resuelve DNS y rechaza destinos
 * internos (anti-SSRF, incl. rebinding por resolución), y aplica timeout.
 * Solo servidor.
 */
export async function guardedFetch(
  rawUrl: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const check = checkOutboundUrl(rawUrl);
  if (!check.ok) throw new Error(`Petición bloqueada (SSRF): ${check.reason}`);

  await assertResolvesToPublic(new URL(rawUrl).hostname);

  const timeoutMs = init.timeoutMs ?? 8_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(rawUrl, {
      ...init,
      signal: controller.signal,
      redirect: 'manual', // no seguir redirects a destinos internos
      cache: 'no-store',
    });
  } finally {
    clearTimeout(timer);
  }
}
