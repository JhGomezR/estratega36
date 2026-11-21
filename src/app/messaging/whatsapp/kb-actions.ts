'use server';

/**
 * Server Actions de la BASE DE CONOCIMIENTO (RAG) del módulo WhatsApp — Fase E.
 * Subir, listar y borrar los documentos que alimentan el nodo `ai`. Solo tenants
 * con el módulo «WhatsApp IA» (`whatsapp_ai`). Aislamiento: todo por
 * `ctx.tenantId`; el troceado + embeddings se hacen en el servidor.
 */

import { randomUUID } from 'crypto';
import { getCallerContext, assertCan, type CallerContext } from '@/firebase/authz';
import { adminDb } from '@/firebase/admin';
import { isPgConfigured } from '@/lib/pg';
import { chunkText } from '@/lib/kb-chunk';
import { listKbGroups, deleteKbGroup, type KbGroup } from '@/lib/wa-store';
import { ingestKbDocument } from '@/ai/flows/whatsapp-rag';

type Ctx = CallerContext & { tenantId: string };

const MAX_DOC_CHARS = 50_000;

function requireTenant(ctx: CallerContext): asserts ctx is Ctx {
  if (!ctx.tenantId) throw new Error('WhatsApp solo está disponible dentro de una campaña (tenant).');
}

/** Exige que el plan del tenant incluya «WhatsApp IA». */
async function assertAiEnabled(ctx: Ctx): Promise<void> {
  if (ctx.isPlatformAdmin) return;
  const snap = await adminDb.collection('tenants').doc(ctx.tenantId).get();
  const pm = (snap.data() as { planModules?: string[] } | undefined)?.planModules;
  if (Array.isArray(pm) && !pm.includes('whatsapp_ai')) {
    throw new Error('La base de conocimiento requiere el módulo «WhatsApp IA» en tu plan.');
  }
}

/** Lista los documentos de la KB (agrupados por carga). */
export async function listKbAction(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
}): Promise<{ docs?: KbGroup[]; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'whatsapp:read');
    requireTenant(ctx);
    await assertAiEnabled(ctx);
    if (!isPgConfigured()) return { docs: [] };
    return { docs: await listKbGroups(ctx.tenantId) };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo listar la base de conocimiento.' };
  }
}

/** Sube un documento: lo trocea, lo embebe (Gemini) y lo guarda en pgvector. */
export async function addKbAction(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
  title: string;
  content: string;
}): Promise<{ groupId?: string; chunks?: number; error?: string }> {
  let ctx: Ctx;
  try {
    const resolved = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(resolved, 'whatsapp:create');
    requireTenant(resolved);
    await assertAiEnabled(resolved);
    ctx = resolved;
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }

  if (!isPgConfigured()) return { error: 'El almacenamiento de WhatsApp (Postgres) no está configurado.' };

  const title = (input.title || '').trim() || 'Documento';
  const content = (input.content || '').trim();
  if (content.length < 1) return { error: 'El contenido no puede estar vacío.' };
  if (content.length > MAX_DOC_CHARS) return { error: `El documento supera el máximo de ${MAX_DOC_CHARS} caracteres.` };

  const chunks = chunkText(content);
  if (chunks.length === 0) return { error: 'No se obtuvo contenido para indexar.' };

  const groupId = randomUUID();
  try {
    // Cada fragmento comparte `source` = groupId (para listar/borrar como un doc).
    for (const chunk of chunks) {
      await ingestKbDocument({ tenantId: ctx.tenantId, title, content: chunk, source: groupId });
    }
    return { groupId, chunks: chunks.length };
  } catch (e: any) {
    // Mejor esfuerzo: limpiar lo insertado si algo falló a mitad.
    try { await deleteKbGroup(ctx.tenantId, groupId); } catch { /* noop */ }
    return { error: e?.message || 'No se pudo indexar el documento (¿falta GEMINI_API_KEY?).' };
  }
}

/** Borra un documento completo (todos sus fragmentos) de la KB del tenant. */
export async function deleteKbAction(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
  groupId: string;
}): Promise<{ deleted?: number; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'whatsapp:create');
    requireTenant(ctx);
    await assertAiEnabled(ctx);
    if (!input.groupId) return { error: 'Documento inválido.' };
    const deleted = await deleteKbGroup(ctx.tenantId, input.groupId);
    return { deleted };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo borrar el documento.' };
  }
}
