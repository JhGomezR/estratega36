'use server';

/**
 * Server Actions de MENSAJERÍA (SMS) para el tenant. El envío real sale por
 * Inalambria Express (cuenta única de plataforma); el CUPO por tenant lo
 * contamos nosotros con reserva atómica en `messaging/usage-YYYY-MM`.
 *
 * La API key vive CIFRADA en el Control Plane y solo se descifra en el servidor.
 */

import type { Query } from 'firebase-admin/firestore';
import { getCallerContext, assertCan, can, type CallerContext } from '@/firebase/authz';
import { adminDb } from '@/firebase/admin';
import {
  getInalambriaApiKey,
  getInalambriaConfig,
  sendSms as inalambriaSend,
  sendSmsTemplate,
  InalambriaError,
} from '@/lib/inalambria';
import { countSms } from '@/lib/sms-segments';
import { reconcilePendingForDb } from '@/lib/sms-reconcile';
import { monthKeyTZ } from '@/lib/tz';
import { logAudit } from '@/lib/audit-log';
import { decryptPii } from '@/lib/pii-crypto';
import type { SmsMessage } from '@/lib/types';

/** Teléfono en claro de un votante: descifra `phoneEnc` o cae al legacy `phone`. */
function voterPhonePlain(v: { phone?: string; phoneEnc?: string }): string | undefined {
  if (v.phoneEnc) {
    try { return decryptPii(v.phoneEnc); } catch { return undefined; }
  }
  return v.phone;
}

export type Audience = {
  type: 'all' | 'campaign' | 'geo';
  campaignId?: string;
  /** Centro de la geocerca (solo type === 'geo'). El radio lo fija administración. */
  center?: { lat: number; lng: number };
  label?: string;
};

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

/** Distancia en km entre dos coordenadas (haversine). */
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

type GeoFilter = { lat: number; lng: number; radiusKm: number } | null;
function geoFilterFor(audience: Audience, radiusKm?: number): GeoFilter {
  return audience.type === 'geo' && audience.center && radiusKm
    ? { lat: audience.center.lat, lng: audience.center.lng, radiusKm }
    : null;
}
function withinGeo(geo: GeoFilter, lat?: number, lng?: number): boolean {
  if (!geo) return true;
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  return haversineKm(geo.lat, geo.lng, lat, lng) <= geo.radiusKm;
}

/** Radio de geocerca (km) definido por administración; 5 km por defecto. */
async function geoRadiusKm(audience: Audience): Promise<number | undefined> {
  if (audience.type !== 'geo') return undefined;
  const cfg = await getInalambriaConfig();
  return cfg?.geofenceRadiusKm && cfg.geofenceRadiusKm > 0 ? cfg.geofenceRadiusKm : 5;
}

/** Construye la lista de destinatarios (E.164, sin duplicados) según la audiencia. */
async function buildRecipients(ctx: Ctx, audience: Audience, radiusKm?: number): Promise<string[]> {
  let q: Query = ctx.db.collection('voters');
  if (audience.type === 'campaign' && audience.campaignId) {
    q = q.where('campaignId', '==', audience.campaignId);
  }
  const snap = await q.get();
  const geo = geoFilterFor(audience, radiusKm);
  const phones = new Set<string>();
  snap.docs.forEach((d) => {
    const v = d.data() as {
      phone?: string; phoneEnc?: string; status?: string; latitude?: number; longitude?: number;
      optOut?: boolean; claimStatus?: string;
    };
    if (v.status === 'inactivo') return;
    // Opt-out (respondió "SALIR"/baja) o reclamo en trámite: excluidos de envíos.
    if (v.optOut === true || v.claimStatus === 'reclamo') return;
    if (!withinGeo(geo, v.latitude, v.longitude)) return;
    const p = normalizePhone(voterPhonePlain(v));
    if (p) phones.add(p);
  });
  return [...phones];
}

/** Destinatarios con variables para plantilla `{{nombre}}` / `{{apellido}}`. */
async function buildRecipientsWithVars(
  ctx: Ctx,
  audience: Audience,
  radiusKm?: number
): Promise<{ phone: string; variables: Record<string, string> }[]> {
  let q: Query = ctx.db.collection('voters');
  if (audience.type === 'campaign' && audience.campaignId) {
    q = q.where('campaignId', '==', audience.campaignId);
  }
  const snap = await q.get();
  const geo = geoFilterFor(audience, radiusKm);
  const out: { phone: string; variables: Record<string, string> }[] = [];
  const seen = new Set<string>();
  snap.docs.forEach((d) => {
    const v = d.data() as {
      phone?: string; phoneEnc?: string; status?: string; firstName?: string; lastName?: string;
      latitude?: number; longitude?: number; optOut?: boolean; claimStatus?: string;
    };
    if (v.status === 'inactivo') return;
    // Opt-out o reclamo en trámite: excluidos de envíos.
    if (v.optOut === true || v.claimStatus === 'reclamo') return;
    if (!withinGeo(geo, v.latitude, v.longitude)) return;
    const p = normalizePhone(voterPhonePlain(v));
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
  /** Radio aplicado cuando la audiencia es geocerca (km). */
  geofenceRadiusKm?: number;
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

    if (input.audience.type === 'geo' && !input.audience.center) {
      return { error: 'Marca un punto en el mapa para la geocerca.' };
    }
    const radiusKm = await geoRadiusKm(input.audience);
    const recipients = await buildRecipients(ctx, input.audience, radiusKm);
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
        geofenceRadiusKm: radiusKm,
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

  if (input.audience.type === 'geo' && !input.audience.center) {
    return { error: 'Marca un punto en el mapa para la geocerca.' };
  }
  const radiusKm = await geoRadiusKm(input.audience);

  // Destinatarios (con variables si es personalizado).
  let recipientsCount: number;
  let plainRecipients: string[] = [];
  let varRecipients: { phone: string; variables: Record<string, string> }[] = [];
  try {
    if (personalized) {
      varRecipients = await buildRecipientsWithVars(ctx, input.audience, radiusKm);
      recipientsCount = varRecipients.length;
    } else {
      plainRecipients = await buildRecipients(ctx, input.audience, radiusKm);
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
    audience: input.audience.type === 'geo' ? `Geocerca (~${radiusKm} km)` : audienceLabel(input.audience),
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

/**
 * Concilia los envíos pendientes (`queued`/`processing`) de ESTE tenant contra
 * Inalambria: consulta cada `jobId` y actualiza el estado + el cupo real. Lo usa
 * el botón «Actualizar» del historial para que refleje el estado del operador.
 */
export async function reconcileMyMessages(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
}): Promise<{ checked?: number; updated?: number; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'message:read');
    requireTenant(ctx);
    // La conciliación ajusta el cupo del tenant (operación propia del envío),
    // así que solo la dispara quien puede enviar. Los usuarios de solo lectura
    // ven el historial pero no provocan ajustes de cupo: no-op silencioso.
    if (!can(ctx, 'message:create')) return { checked: 0, updated: 0 };
    let apiKey: string;
    try {
      apiKey = await getInalambriaApiKey();
    } catch {
      return { checked: 0, updated: 0 }; // integración sin configurar → nada que conciliar
    }
    return await reconcilePendingForDb(ctx.db, apiKey);
  } catch (e: any) {
    return { error: e?.message || 'No se pudo conciliar el estado de los envíos.' };
  }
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
