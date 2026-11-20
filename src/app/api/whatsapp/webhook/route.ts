/**
 * Webhook de Evolution API → motor de flujos de WhatsApp. SOLO servidor.
 *
 * Evolution reenvía aquí los eventos de la instancia (MESSAGES_UPSERT,
 * CONNECTION_UPDATE). Este endpoint:
 *   1. AUTENTICA el webhook por `x-webhook-secret` (comparación en tiempo
 *      constante). Evolution lo envía porque lo configuramos en setWebhook().
 *   2. Resuelve el TENANT por la instancia (aislamiento multi-tenant).
 *   3. DEDUPLICA por message_id (idempotente: no procesa dos veces).
 *   4. Corre el intérprete (máquina de estados) con efectos inyectados
 *      (callAi = RAG, callHttp = fetch guardado anti-SSRF).
 *   5. Envía las respuestas por Evolution respetando el CUPO mensual.
 *   6. Persiste la sesión.
 *
 * Nunca lanza hacia Evolution: ante cualquier error responde 200 para no
 * provocar reintentos en bucle; los errores se registran en el log central.
 */

import { timingSafeEqual } from 'crypto';
import { adminDb } from '@/firebase/admin';
import { logSystem } from '@/lib/central-log';
import { monthKeyTZ } from '@/lib/tz';
import { advanceFlow, type InterpreterDeps, type SessionState } from '@/lib/wa-interpreter';
import { guardedFetch } from '@/lib/ssrf';
import { sendText, isEvolutionConfigured } from '@/lib/evolution';
import { answerWithRag } from '@/ai/flows/whatsapp-rag';
import {
  getConfigByInstance,
  getPublishedFlow,
  loadSession,
  saveSession,
  clearSession,
  recordInboundOnce,
  recordOutbound,
  incrementSentWithinQuota,
} from '@/lib/wa-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Compara dos secretos en tiempo constante (evita ataques de temporización). */
function secretEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Extrae el texto del mensaje de WhatsApp (varios formatos de Evolution). */
function extractText(message: any): string | null {
  if (!message) return null;
  if (typeof message.conversation === 'string') return message.conversation;
  if (message.extendedTextMessage?.text) return message.extendedTextMessage.text;
  if (message.buttonsResponseMessage?.selectedDisplayText) return message.buttonsResponseMessage.selectedDisplayText;
  if (message.listResponseMessage?.title) return message.listResponseMessage.title;
  if (message.imageMessage?.caption) return message.imageMessage.caption;
  if (message.ephemeralMessage?.message) return extractText(message.ephemeralMessage.message);
  return null;
}

async function tenantWaLimit(tenantId: string): Promise<number> {
  const snap = await adminDb.collection('tenants').doc(tenantId).get();
  const value = (snap.data() as { maxWhatsappPerMonth?: number } | undefined)?.maxWhatsappPerMonth;
  return typeof value === 'number' && value > 0 ? value : 0; // 0 = ilimitado
}

export async function POST(req: Request) {
  // 1) Autenticación del webhook.
  const expected = process.env.WHATSAPP_WEBHOOK_SECRET;
  if (!expected) {
    await logSystem('wa_webhook_misconfig', { reason: 'WHATSAPP_WEBHOOK_SECRET ausente' });
    return Response.json({ ok: false, error: 'Webhook no configurado.' }, { status: 500 });
  }
  const provided = req.headers.get('x-webhook-secret') || '';
  if (!secretEquals(provided, expected)) {
    return Response.json({ ok: false, error: 'No autorizado.' }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: 'Cuerpo inválido.' }, { status: 400 });
  }

  const event: string = body?.event || '';
  const instance: string = body?.instance || body?.instanceName || '';
  if (!instance) return Response.json({ ok: true, ignored: 'sin instancia' });

  // 2) Resolver tenant por instancia.
  let cfg;
  try {
    cfg = await getConfigByInstance(instance);
  } catch (e: any) {
    await logSystem('wa_webhook_error', { stage: 'config', instance, error: e?.message });
    return Response.json({ ok: true, ignored: 'error de configuración' });
  }
  if (!cfg) return Response.json({ ok: true, ignored: 'instancia desconocida' });
  const tenantId = cfg.tenantId;

  // Solo procesamos mensajes entrantes.
  if (event && event !== 'messages.upsert' && event !== 'MESSAGES_UPSERT') {
    return Response.json({ ok: true, ignored: `evento ${event}` });
  }

  const data = Array.isArray(body?.data) ? body.data[0] : body?.data;
  const key = data?.key || {};
  const remoteJid: string = key?.remoteJid || '';
  const fromMe: boolean = key?.fromMe === true;
  const messageId: string | null = key?.id || null;

  // Ignorar: nuestros propios mensajes, grupos, difusión, sin destinatario.
  if (fromMe || !remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') {
    return Response.json({ ok: true, ignored: 'no aplica' });
  }

  const text = extractText(data?.message);
  if (!text || !text.trim()) {
    return Response.json({ ok: true, ignored: 'sin texto' });
  }

  try {
    // 3) Idempotencia: no procesar dos veces el mismo mensaje.
    const isNew = await recordInboundOnce(tenantId, messageId, { remoteJid, text, pushName: data?.pushName });
    if (!isNew) return Response.json({ ok: true, ignored: 'duplicado' });

    // 4) Flujo publicado del tenant.
    const flow = await getPublishedFlow(tenantId);
    if (!flow) return Response.json({ ok: true, ignored: 'sin flujo publicado' });

    // Estado de la conversación (o arranque limpio).
    const loaded = await loadSession(tenantId, remoteJid);
    const startedWithFlow = loaded?.flowId === flow.id;
    const state: SessionState = startedWithFlow && loaded
      ? loaded.state
      : { currentNode: null, vars: {} };
    state.vars = {
      ...state.vars,
      lastMessage: text,
      pushName: data?.pushName || state.vars.pushName || '',
      remoteJid,
    };

    // Efectos inyectados.
    const deps: InterpreterDeps = {
      callAi: ({ prompt, vars }) => answerWithRag({ tenantId, prompt, vars }),
      callHttp: async ({ method, url }) => {
        const res = await guardedFetch(url, { method });
        const out = await res.text();
        return out.slice(0, 2000); // acota lo que entra como variable
      },
    };

    // 5) Avanzar el flujo.
    const result = await advanceFlow(flow.graph, state, text, deps);
    if (result.error) {
      await logSystem('wa_flow_error', { tenantId, instance, error: result.error });
    }

    // 6) Enviar respuestas respetando el cupo.
    const month = monthKeyTZ(new Date().toISOString());
    const limit = await tenantWaLimit(tenantId);
    let sent = 0;
    let quotaExhausted = false;
    if (result.outbound.length && isEvolutionConfigured()) {
      for (const msg of result.outbound) {
        const allowed = await incrementSentWithinQuota(tenantId, month, limit);
        if (!allowed) {
          quotaExhausted = true;
          break;
        }
        try {
          await sendText(instance, remoteJid, msg);
          await recordOutbound(tenantId, 'auto', msg);
          sent++;
        } catch (e: any) {
          await logSystem('wa_send_error', { tenantId, instance, error: e?.message });
        }
      }
    }

    // 7) Persistir sesión.
    if (result.ended) {
      await clearSession(tenantId, remoteJid);
    } else {
      await saveSession(tenantId, remoteJid, flow.id, result.state);
    }

    return Response.json({ ok: true, sent, ended: result.ended, quotaExhausted });
  } catch (e: any) {
    await logSystem('wa_webhook_error', { stage: 'process', tenantId, instance, error: e?.message });
    // 200 para que Evolution no reintente en bucle.
    return Response.json({ ok: true, error: 'procesamiento fallido' });
  }
}
