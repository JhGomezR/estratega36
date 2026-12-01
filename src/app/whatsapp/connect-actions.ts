'use server';

/**
 * Server Actions de CONEXIÓN de WhatsApp (Fase F, lado tenant): aprovisionar la
 * instancia de Evolution del tenant, registrar el webhook y emparejar el número
 * por QR. Aislamiento: todo opera sobre `ctx.tenantId` (nunca del cliente); el
 * nombre de instancia se DERIVA del tenant, no se acepta del cliente.
 */

import { getCallerContext, assertCan, type CallerContext } from '@/firebase/authz';
import { adminDb } from '@/firebase/admin';
import { monthKeyTZ } from '@/lib/tz';
import { isPgConfigured } from '@/lib/pg';
import { getConfig, getUsage, upsertConfig, getPublishedFlow } from '@/lib/wa-store';
import {
  isEvolutionConfigured,
  createInstance,
  setWebhook,
  connectInstance,
  connectionState,
  EvolutionError,
} from '@/lib/evolution';

type Ctx = CallerContext & { tenantId: string };

function requireTenant(ctx: CallerContext): asserts ctx is Ctx {
  if (!ctx.tenantId) throw new Error('WhatsApp solo está disponible dentro de una campaña (tenant).');
}

/** Nombre de instancia Evolution DERIVADO del tenant (nunca del cliente). */
function instanceName(tenantId: string): string {
  return `estratega-${tenantId}`.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60);
}

function webhookUrl(): string {
  const domain = process.env.APP_DOMAIN;
  if (!domain) throw new Error('APP_DOMAIN no está configurado: no se puede registrar el webhook.');
  return `https://${domain.replace(/\/$/, '')}/api/whatsapp/webhook`;
}

async function tenantWaLimit(tenantId: string): Promise<number> {
  const snap = await adminDb.collection('tenants').doc(tenantId).get();
  const value = (snap.data() as { maxWhatsappPerMonth?: number } | undefined)?.maxWhatsappPerMonth;
  return typeof value === 'number' && value > 0 ? value : 0;
}

export interface WhatsappStatus {
  ready: boolean; // Postgres + Evolution configurados en el server
  instance: string | null;
  connected: boolean;
  state: string | null; // open | connecting | close | unknown
  number: string | null;
  hasPublishedFlow: boolean;
  usage: { sent: number; limit: number };
}

/** Estado de la conexión + uso del mes. No muta nada. */
export async function getWhatsappStatus(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
}): Promise<{ status?: WhatsappStatus; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'whatsapp:read');
    requireTenant(ctx);

    const ready = isPgConfigured() && isEvolutionConfigured();
    if (!ready) {
      return { status: { ready: false, instance: null, connected: false, state: null, number: null, hasPublishedFlow: false, usage: { sent: 0, limit: 0 } } };
    }

    const cfg = await getConfig(ctx.tenantId);
    let state: string | null = null;
    if (cfg?.evolutionInstance) {
      try {
        state = await connectionState(cfg.evolutionInstance);
      } catch {
        state = 'unknown';
      }
      // Reflejar el estado real en la config.
      const connected = state === 'open';
      if (cfg.connected !== connected) {
        await upsertConfig({ tenantId: ctx.tenantId, evolutionInstance: cfg.evolutionInstance, number: cfg.number, mode: cfg.mode, connected });
      }
    }

    const month = monthKeyTZ(new Date().toISOString());
    const usage = await getUsage(ctx.tenantId, month);
    const limit = await tenantWaLimit(ctx.tenantId);
    const published = await getPublishedFlow(ctx.tenantId);

    return {
      status: {
        ready: true,
        instance: cfg?.evolutionInstance ?? null,
        connected: state === 'open',
        state,
        number: cfg?.number ?? null,
        hasPublishedFlow: !!published,
        usage: { sent: usage.sent, limit },
      },
    };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo obtener el estado.' };
  }
}

export interface ConnectResult {
  state: string | null;
  qrBase64?: string | null;
  pairingCode?: string | null;
}

/**
 * Aprovisiona (idempotente) la instancia del tenant, registra el webhook y
 * devuelve el QR/código para emparejar el número en WhatsApp.
 */
export async function connectWhatsapp(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
}): Promise<{ result?: ConnectResult; error?: string }> {
  let ctx: Ctx;
  try {
    const resolved = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(resolved, 'whatsapp:create');
    requireTenant(resolved);
    ctx = resolved;
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }

  if (!isPgConfigured() || !isEvolutionConfigured()) {
    return { error: 'WhatsApp no está configurado en el servidor (Postgres/Evolution).' };
  }
  const secret = process.env.WHATSAPP_WEBHOOK_SECRET;
  if (!secret) return { error: 'WHATSAPP_WEBHOOK_SECRET no está configurado en el servidor.' };

  const instance = instanceName(ctx.tenantId);
  try {
    // 1) Crear instancia (idempotente: si ya existe, continuamos).
    let qrBase64: string | null = null;
    let pairingCode: string | null = null;
    try {
      const created: any = await createInstance(instance);
      qrBase64 = created?.qrcode?.base64 ?? null;
      pairingCode = created?.qrcode?.pairingCode ?? null;
    } catch (e) {
      if (!(e instanceof EvolutionError) || (e.status !== 403 && e.status !== 409)) throw e;
      // 403/409 ⇒ ya existe: seguimos.
    }

    // 2) Registrar webhook (idempotente).
    await setWebhook(instance, webhookUrl(), secret);

    // 3) Si no tenemos QR aún, pedir conexión para obtenerlo.
    if (!qrBase64) {
      try {
        const conn: any = await connectInstance(instance);
        qrBase64 = conn?.base64 ?? conn?.qrcode?.base64 ?? null;
        pairingCode = conn?.pairingCode ?? conn?.code ?? pairingCode;
      } catch {
        /* puede estar ya conectada */
      }
    }

    // 4) Guardar/actualizar la config del tenant.
    const state = await connectionState(instance).catch(() => 'unknown');
    await upsertConfig({ tenantId: ctx.tenantId, evolutionInstance: instance, mode: 'baileys', connected: state === 'open' });

    return { result: { state, qrBase64, pairingCode } };
  } catch (e: any) {
    const msg = e instanceof EvolutionError ? `Evolution: ${e.message}` : e?.message;
    return { error: msg || 'No se pudo conectar WhatsApp.' };
  }
}
