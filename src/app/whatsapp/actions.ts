'use server';

/**
 * Server Actions del módulo WhatsApp (lado tenant): persistencia de FLUJOS en
 * Postgres. El aislamiento multi-tenant lo garantizan estas acciones: verifican
 * identidad + permiso (`whatsapp:*`) y SIEMPRE operan sobre `ctx.tenantId`,
 * nunca sobre un tenant suministrado por el cliente.
 *
 * El guardado valida el flujo en el SERVIDOR (no se confía en el cliente) y
 * comprueba, contra el plan del tenant, si puede usar el nodo de IA.
 */

import { getCallerContext, assertCan, type CallerContext } from '@/firebase/authz';
import { adminDb } from '@/firebase/admin';
import { validateFlow, type WaFlowGraph } from '@/lib/wa-flow-schema';
import { isPgConfigured } from '@/lib/pg';
import { listFlows, getFlow, getPublishedFlow, saveFlow, type StoredFlow } from '@/lib/wa-store';

type Ctx = CallerContext & { tenantId: string };

function requireTenant(ctx: CallerContext): asserts ctx is Ctx {
  if (!ctx.tenantId) {
    throw new Error('WhatsApp solo está disponible dentro de una campaña (tenant).');
  }
}

/** True si el plan del tenant incluye el módulo «WhatsApp IA» (nodo `ai`). */
async function tenantAiEnabled(ctx: Ctx): Promise<boolean> {
  if (ctx.isPlatformAdmin) return true; // operador / impersonación → todo
  const snap = await adminDb.collection('tenants').doc(ctx.tenantId).get();
  const pm = (snap.data() as { planModules?: string[] } | undefined)?.planModules;
  if (!Array.isArray(pm)) return true; // sin plan definido → backward-compat
  return pm.includes('whatsapp_ai');
}

export interface SaveFlowInput {
  idToken: string;
  impersonatedTenantId?: string | null;
  flowId?: string | null;
  name: string;
  graph: WaFlowGraph;
  status: 'draft' | 'published';
}

/** Guarda (crea o actualiza) un flujo del tenant. Valida en servidor. */
export async function saveFlowAction(
  input: SaveFlowInput
): Promise<{ id?: string; warnings?: string[]; error?: string }> {
  let ctx: Ctx;
  try {
    const resolved = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(resolved, 'whatsapp:create');
    requireTenant(resolved);
    ctx = resolved;
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }

  if (!isPgConfigured()) {
    return { error: 'El almacenamiento de WhatsApp (Postgres) no está configurado en el servidor.' };
  }

  const name = (input.name || '').trim() || 'Flujo principal';
  const aiEnabled = await tenantAiEnabled(ctx);
  const v = validateFlow(input.graph, { aiEnabled });
  // Para PUBLICAR exigimos un flujo sin errores; un borrador también se valida.
  if (!v.ok) {
    return { error: v.errors[0] || 'El flujo tiene errores.', warnings: v.warnings };
  }

  try {
    const id = await saveFlow({
      tenantId: ctx.tenantId,
      id: input.flowId ?? null,
      name,
      graph: input.graph,
      status: input.status,
    });
    return { id, warnings: v.warnings };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo guardar el flujo.' };
  }
}

/** Lista los flujos del tenant (metadatos). */
export async function listFlowsAction(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
}): Promise<{ flows?: Array<Omit<StoredFlow, 'graph'>>; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'whatsapp:read');
    requireTenant(ctx);
    if (!isPgConfigured()) return { flows: [] };
    const flows = await listFlows(ctx.tenantId);
    return { flows: flows.map(({ graph: _g, ...meta }) => meta) };
  } catch (e: any) {
    return { error: e?.message || 'No se pudieron listar los flujos.' };
  }
}

/**
 * Carga un flujo del tenant: el indicado por `flowId`, o el más reciente
 * (publicado si existe). Devuelve `null` si el tenant aún no tiene flujos.
 */
export async function loadFlowAction(input: {
  idToken: string;
  impersonatedTenantId?: string | null;
  flowId?: string | null;
}): Promise<{ flow?: StoredFlow | null; error?: string }> {
  try {
    const ctx = await getCallerContext(input.idToken, input.impersonatedTenantId);
    assertCan(ctx, 'whatsapp:read');
    requireTenant(ctx);
    if (!isPgConfigured()) return { flow: null };

    if (input.flowId) {
      return { flow: await getFlow(ctx.tenantId, input.flowId) };
    }
    const published = await getPublishedFlow(ctx.tenantId);
    if (published) return { flow: published };
    const all = await listFlows(ctx.tenantId);
    return { flow: all[0] ?? null };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo cargar el flujo.' };
  }
}
