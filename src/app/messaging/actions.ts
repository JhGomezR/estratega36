'use server';

/**
 * Server Actions de MENSAJERÍA (SMS) para el tenant. El envío real sale por
 * Inalambria Express (cuenta única de plataforma); el CUPO por tenant lo
 * contamos nosotros con reserva atómica en `messaging/usage-YYYY-MM`.
 *
 * La API key vive CIFRADA en el Control Plane y solo se descifra en el servidor.
 */

import type { Query } from 'firebase-admin/firestore';
import { getCallerContext, assertCan, type CallerContext } from '@/firebase/authz';
import { adminDb } from '@/firebase/admin';
import {
  getInalambriaApiKey,
  getInalambriaConfig,
  sendSms as inalambriaSend,
  sendSmsTemplate,
  InalambriaError,
} from '@/lib/inalambria';
import { countSms } from '@/lib/sms-segments';
import { monthKeyTZ } from '@/lib/tz';
import { logAudit } from '@/lib/audit-log';
import type { SmsMessage } from '@/lib/types';

export type Audience = { type: 'all' | 'campaign'; campaignId?: string; label?: string };

type Ctx = CallerContext & { tenantId: string };

/** Garantiza que la mensajería se usa dentro de un tenant. */
function requireTenant(ctx: CallerContext): asserts ctx is Ctx {
  if (!ctx.tenantId) {
    throw new Error('La mensajería solo está disponible dentro de una campaña (tenant).');
  }
}

/** Normaliza un teléfono a E.164 (por defecto Colombia). Devuelve null si inválido. */
function normalizePhone(raw?: string): string | null {
  if (!raw) return null;
  const s = raw.replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) return /^\+\d{8,15}$/.test(s) ? s : null;
  const digits = s.replace(/\D/g, '');
  if (digits.length === 10) return `+57${digits}`; // móvil CO
  if (digits.length === 12 && digits.startsWith('57')) return `+${digits}`;
  return null;
}

function audienceLabel(a: Audience): string {
  if (a.label) return a.label;
  return a.type === 'campaign' ? `Campaña ${a.campaignId ?? ''}`.trim() : 'Todos los votantes';
}

/** Construye la lista de destinatarios (E.164, sin duplicados) según la audiencia. */
async function buildRecipients(ctx: Ctx, audience: Audience): Promise<string[]> {
  let q: Query = ctx.db.collection('voters');
  if (audience.type === 'campaign' && audience.campaignId) {
    q = q.where('campaignId', '==', audience.campaignId);
  }
  const snap = await q.get();
  const phones = new Set<string>();
  snap.docs.forEach((d) => {
    const v = d.data() as { phone?: string; status?: string };
    if (v.status === 'inactivo') return;
    const p = normalizePhone(v.phone);
    if (p) phones.add(p);
  });
  return [...phones];
}

/** Destinatarios con variables para plantilla `{{nombre}}` / `{{apellido}}`. */
async function buildRecipientsWithVars(
  ctx: Ctx,
  audience: Audience
): Promise<{ phone: string; variables: Record<string, string> }[]> {
  let q: Query = ctx.db.collection('voters');
  if (audience.type === 'campaign' && audience.campaignId) {
    q = q.where('campaignId', '==', audience.campaignId);
  }
  const snap = await q.get();
  const out: { phone: string; variables: Record<string, string> }[] = [];
  const seen = new Set<string>();
  snap.docs.forEach((d) => {
    const v = d.data() as { phone?: string; status?: string; firstName?: string; lastName?: string };
    if (v.status === 'inactivo') return;
    const p = normalizePhone(v.phone);
    if (!p || seen.has(p)) return;
    seen.add(p);
    out.push({ phone: p, variables: { nombre: v.firstName || '', apellido: v.lastName || '' } });
  });
  return out;
}

async function tenantSmsLimit(tenantId: string): Promise<number> {
  const snap = await adminDb.collection('tenants').doc(tenantId).get();
  const value = (snap.data() as { maxSmsPerMonth?: number } | undefined)?.maxSmsPerMonth;
  return typeof value === 'number' && value > 0 ? value : 0; // 0 = ilimitado
}

/** Reserva `estimated` mensajes contra el cupo del mes (atómico). Lanza si excede. */
async function reserveSmsQuota(ctx: Ctx, estimated: number): Promise<void> {
  const month = monthKeyTZ(new Date().toISOString());
  const usageRef = ctx.db.collection('messaging').doc(`usage-${month}`);
  const limit = await tenantSmsLimit(ctx.tenantId);
  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(usageRef);
    const data = snap.data() as { smsReserved?: number; smsSent?: number } | undefined;
    const reserved = data?.smsReserved ?? 0;
    if (limit > 0 && reserved + estimated > limit) {
      const remaining = Math.max(limit - reserved, 0);
      throw new Error(`Cupo de SMS del plan alcanzado este mes (límite ${limit}, disponibles ${remaining}).`);
    }
    tx.set(usageRef, { month, smsReserved: reserved + estimated, smsSent: data?.smsSent ?? 0 }, { merge: true });
  });
}

/** Libera `amount` mensajes reservados (cuando el envío falla). */
async function releaseSmsQuota(ctx: Ctx, amount: number): Promise<void> {
  const month = monthKeyTZ(new Date().toISOString());
  const usageRef = ctx.db.collection('messaging').doc(`usage-${month}`);
  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(usageRef);
    const reserved = (snap.data() as { smsReserved?: number } | undefined)?.smsReserved ?? 0;
    tx.set(usageRef, { smsReserved: Math.max(reserved - amount, 0) }, { merge: true });
  });
}

export interface SmsEstimate {
  recipients: number;
  segments: number;
  estimatedMessages: number;
  limit: number; // 0 = ilimitado
  used: number;
  remaining: number | null; // null = ilimitado
  configured: boolean;
}

/** Previsualiza destinatarios, segmentos y cupo restante (sin enviar). */
export async function estimateSms(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
  audience: Audience;
  content: string;
}): Promise<{ estimate?: SmsEstimate; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'message:read');
    requireTenant(ctx);

    const recipients = await buildRecipients(ctx, input.audience);
    const segments = input.content.trim() ? countSms(input.content).segments : 0;
    const estimatedMessages = recipients.length * segments;

    const limit = await tenantSmsLimit(ctx.tenantId);
    const month = monthKeyTZ(new Date().toISOString());
    const usageSnap = await ctx.db.collection('messaging').doc(`usage-${month}`).get();
    const used = (usageSnap.data() as { smsReserved?: number } | undefined)?.smsReserved ?? 0;
    const cfg = await getInalambriaConfig();

    return {
      estimate: {
        recipients: recipients.length,
        segments,
        estimatedMessages,
        limit,
        used,
        remaining: limit > 0 ? Math.max(limit - used, 0) : null,
        configured: !!cfg?.configured,
      },
    };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo estimar el envío.' };
  }
}

/** Envía un SMS INMEDIATO (mismo texto) a la audiencia seleccionada. */
export async function sendSmsAction(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
  audience: Audience;
  content: string;
  flashSms?: boolean;
  personalized?: boolean;
  /** ISO 8601; si viene, el envío se programa en Inalambria. */
  scheduledAt?: string;
}): Promise<{ success?: boolean; id?: string; jobId?: string; error?: string }> {
  let ctx: Ctx;
  try {
    const resolved = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(resolved, 'message:create');
    requireTenant(resolved);
    ctx = resolved;
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }

  const content = (input.content || '').trim();
  if (content.length < 1) return { error: 'El mensaje no puede estar vacío.' };

  const personalized = !!input.personalized;
  const scheduledAt = input.scheduledAt && input.scheduledAt.trim() ? input.scheduledAt : undefined;
  if (scheduledAt && new Date(scheduledAt).getTime() <= Date.now()) {
    return { error: 'La fecha de programación debe ser futura.' };
  }

  // Destinatarios (con variables si es personalizado).
  let recipientsCount: number;
  let plainRecipients: string[] = [];
  let varRecipients: { phone: string; variables: Record<string, string> }[] = [];
  try {
    if (personalized) {
      varRecipients = await buildRecipientsWithVars(ctx, input.audience);
      recipientsCount = varRecipients.length;
    } else {
      plainRecipients = await buildRecipients(ctx, input.audience);
      recipientsCount = plainRecipients.length;
    }
  } catch (e: any) {
    return { error: e?.message || 'No se pudieron resolver los destinatarios.' };
  }
  if (recipientsCount === 0) {
    return { error: 'No hay destinatarios con teléfono válido para esa audiencia.' };
  }

  const segments = countSms(content).segments || 1;
  const estimated = recipientsCount * segments;

  try {
    await reserveSmsQuota(ctx, estimated);
  } catch (e: any) {
    return { error: e?.message || 'Cupo de SMS insuficiente.' };
  }

  let result;
  try {
    const apiKey = await getInalambriaApiKey();
    result = personalized
      ? await sendSmsTemplate(apiKey, { pattern: content, recipients: varRecipients, scheduledAt, flashSms: input.flashSms })
      : await inalambriaSend(apiKey, { content, recipients: plainRecipients, scheduledAt, flashSms: input.flashSms });
  } catch (e: any) {
    await releaseSmsQuota(ctx, estimated).catch(() => {});
    const msg = e instanceof InalambriaError ? `Inalambria (${e.code}): ${e.message}` : e?.message || 'No se pudo enviar.';
    return { error: msg };
  }

  const now = new Date().toISOString();
  const record: Omit<SmsMessage, 'id'> = {
    content,
    personalized,
    type: scheduledAt ? 'scheduled' : 'immediate',
    ...(scheduledAt ? { scheduledAt } : {}),
    flashSms: !!input.flashSms,
    audience: audienceLabel(input.audience),
    recipientsCount,
    estimatedMessages: estimated,
    status: result.mode === 'async' ? 'queued' : 'sent',
    ...(result.mode === 'async'
      ? { jobId: result.jobId }
      : { consumptionId: result.consumptionId, actualMessages: result.messages }),
    createdByUid: ctx.uid,
    createdAt: now,
  };
  const ref = await ctx.db.collection('smsMessages').add(record);

  await logAudit(
    input.idToken,
    'sms:sent',
    { count: recipientsCount, estimated, audience: record.audience, personalized, scheduled: !!scheduledAt },
    input.impersonatedTenantId
  );

  return { success: true, id: ref.id, jobId: result.mode === 'async' ? result.jobId : undefined };
}

/** Lista el historial de envíos del tenant (más recientes primero). */
export async function listMyMessages(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
  limit?: number;
}): Promise<{ messages?: (SmsMessage & { id: string })[]; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'message:read');
    if (!ctx.tenantId) return { messages: [] };
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
    const snap = await ctx.db.collection('smsMessages').orderBy('createdAt', 'desc').limit(limit).get();
    return { messages: snap.docs.map((d) => ({ ...(d.data() as Omit<SmsMessage, 'id'>), id: d.id })) };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo cargar el historial.' };
  }
}
