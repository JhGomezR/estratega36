/**
 * Acceso a datos del módulo WhatsApp sobre Postgres (schema `whatsapp`). SOLO
 * servidor. TODO método recibe `tenantId` y lo ejecuta con contexto de tenant
 * (`tquery`/`withTenant`), que fija el GUC `app.tenant_id` para que las políticas
 * RLS limiten las filas a ese tenant. Doble barrera: filtro explícito por
 * `tenant_id` en el SQL + RLS en la base.
 *
 * Las operaciones CROSS-TENANT legítimas (resolver el tenant por instancia en el
 * webhook, vistas de plataforma) usan `pquery`/`withPlatform`, que marca el
 * contexto de plataforma. Nunca interpola valores en SQL (siempre `$1,$2,...`).
 */

import { tquery, pquery, withTenant } from '@/lib/pg';
import type { WaFlowGraph } from '@/lib/wa-flow-schema';
import type { SessionState } from '@/lib/wa-interpreter';

export interface TenantWaConfig {
  tenantId: string;
  evolutionInstance: string;
  number: string | null;
  mode: 'baileys' | 'cloud';
  connected: boolean;
}

export interface StoredFlow {
  id: string;
  name: string;
  graph: WaFlowGraph;
  status: 'draft' | 'published';
  updatedAt: string;
}

// -------- Config por tenant / por instancia --------

/**
 * Resuelve el tenant a partir de la instancia Evolution (lo usa el webhook).
 * CROSS-TENANT por naturaleza (aún no conocemos el tenant) → contexto plataforma.
 */
export async function getConfigByInstance(instance: string): Promise<TenantWaConfig | null> {
  const { rows } = await pquery<any>(
    `SELECT tenant_id, evolution_instance, number, mode, connected
       FROM wa_tenant_config WHERE evolution_instance = $1`,
    [instance]
  );
  if (!rows[0]) return null;
  const r = rows[0];
  return {
    tenantId: r.tenant_id,
    evolutionInstance: r.evolution_instance,
    number: r.number,
    mode: r.mode,
    connected: r.connected,
  };
}

export async function getConfig(tenantId: string): Promise<TenantWaConfig | null> {
  const { rows } = await tquery<any>(
    tenantId,
    `SELECT tenant_id, evolution_instance, number, mode, connected
       FROM wa_tenant_config WHERE tenant_id = $1`,
    [tenantId]
  );
  if (!rows[0]) return null;
  const r = rows[0];
  return {
    tenantId: r.tenant_id,
    evolutionInstance: r.evolution_instance,
    number: r.number,
    mode: r.mode,
    connected: r.connected,
  };
}

/** Alta/actualización de la instancia de un tenant (fase F / aprovisionamiento). */
export async function upsertConfig(input: {
  tenantId: string;
  evolutionInstance: string;
  number?: string | null;
  mode?: 'baileys' | 'cloud';
  connected?: boolean;
}): Promise<void> {
  await tquery(
    input.tenantId,
    `INSERT INTO wa_tenant_config (tenant_id, evolution_instance, number, mode, connected, updated_at)
       VALUES ($1,$2,$3,$4,$5, now())
     ON CONFLICT (tenant_id) DO UPDATE SET
       evolution_instance = EXCLUDED.evolution_instance,
       number = EXCLUDED.number,
       mode = EXCLUDED.mode,
       connected = EXCLUDED.connected,
       updated_at = now()`,
    [
      input.tenantId,
      input.evolutionInstance,
      input.number ?? null,
      input.mode ?? 'baileys',
      input.connected ?? false,
    ]
  );
}

export interface AdminWaRow {
  tenantId: string;
  evolutionInstance: string;
  number: string | null;
  connected: boolean;
  sentThisMonth: number;
}

/**
 * Vista CROSS-TENANT para el panel de plataforma (solo la invoca una acción que
 * ya verificó `requirePlatformPermission`). Une config + uso del mes. Usa el
 * contexto de plataforma (bypass RLS) porque agrega datos de todos los tenants.
 */
export async function listAllConfigsWithUsage(month: string): Promise<AdminWaRow[]> {
  const { rows } = await pquery<any>(
    `SELECT c.tenant_id, c.evolution_instance, c.number, c.connected,
            COALESCE(u.wa_sent, 0) AS sent
       FROM wa_tenant_config c
       LEFT JOIN wa_usage u ON u.tenant_id = c.tenant_id AND u.month = $1
      ORDER BY c.updated_at DESC`,
    [month]
  );
  return rows.map((r) => ({
    tenantId: r.tenant_id,
    evolutionInstance: r.evolution_instance,
    number: r.number,
    connected: r.connected,
    sentThisMonth: Number(r.sent) || 0,
  }));
}

// -------- Flujos --------

export async function listFlows(tenantId: string): Promise<StoredFlow[]> {
  const { rows } = await tquery<any>(
    tenantId,
    `SELECT id, name, graph, status, updated_at FROM wa_flow
       WHERE tenant_id = $1 ORDER BY updated_at DESC`,
    [tenantId]
  );
  return rows.map(mapFlow);
}

export async function getFlow(tenantId: string, id: string): Promise<StoredFlow | null> {
  const { rows } = await tquery<any>(
    tenantId,
    `SELECT id, name, graph, status, updated_at FROM wa_flow WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id]
  );
  return rows[0] ? mapFlow(rows[0]) : null;
}

/** Flujo PUBLICADO del tenant (el que ejecuta el intérprete). */
export async function getPublishedFlow(tenantId: string): Promise<StoredFlow | null> {
  const { rows } = await tquery<any>(
    tenantId,
    `SELECT id, name, graph, status, updated_at FROM wa_flow
       WHERE tenant_id = $1 AND status = 'published'
       ORDER BY updated_at DESC LIMIT 1`,
    [tenantId]
  );
  return rows[0] ? mapFlow(rows[0]) : null;
}

/** Crea o actualiza un flujo del tenant. Devuelve el id. */
export async function saveFlow(input: {
  tenantId: string;
  id?: string | null;
  name: string;
  graph: WaFlowGraph;
  status: 'draft' | 'published';
}): Promise<string> {
  if (input.id) {
    const { rows } = await tquery<{ id: string }>(
      input.tenantId,
      `UPDATE wa_flow SET name = $3, graph = $4, status = $5, updated_at = now()
         WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [input.tenantId, input.id, input.name, JSON.stringify(input.graph), input.status]
    );
    if (!rows[0]) throw new Error('Flujo no encontrado para este tenant.');
    return rows[0].id;
  }
  const { rows } = await tquery<{ id: string }>(
    input.tenantId,
    `INSERT INTO wa_flow (tenant_id, name, graph, status) VALUES ($1,$2,$3,$4) RETURNING id`,
    [input.tenantId, input.name, JSON.stringify(input.graph), input.status]
  );
  return rows[0].id;
}

function mapFlow(r: any): StoredFlow {
  return {
    id: r.id,
    name: r.name,
    graph: typeof r.graph === 'string' ? JSON.parse(r.graph) : r.graph,
    status: r.status,
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

// -------- Base de conocimiento (RAG) --------

export interface KbGroup {
  groupId: string;
  title: string;
  chunks: number;
  createdAt: string;
}

/**
 * Lista los documentos de la KB del tenant AGRUPADOS por carga (cada documento
 * se trocea en varias filas que comparten `source` = id de carga). No trae los
 * embeddings ni el contenido completo.
 */
export async function listKbGroups(tenantId: string): Promise<KbGroup[]> {
  const { rows } = await tquery<any>(
    tenantId,
    `SELECT source AS group_id, MAX(title) AS title, COUNT(*)::int AS chunks, MAX(created_at) AS created_at
       FROM wa_kb
      WHERE tenant_id = $1 AND source IS NOT NULL
      GROUP BY source
      ORDER BY MAX(created_at) DESC`,
    [tenantId]
  );
  return rows.map((r) => ({
    groupId: r.group_id,
    title: r.title || '(sin título)',
    chunks: Number(r.chunks) || 0,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

/** Borra todas las filas (fragmentos) de un documento de la KB del tenant. */
export async function deleteKbGroup(tenantId: string, groupId: string): Promise<number> {
  const { rowCount } = await tquery(
    tenantId,
    `DELETE FROM wa_kb WHERE tenant_id = $1 AND source = $2`,
    [tenantId, groupId]
  );
  return rowCount;
}

// -------- Sesiones (estado de cada conversación) --------

export interface LoadedSession {
  flowId: string | null;
  state: SessionState;
}

export async function loadSession(tenantId: string, remoteJid: string): Promise<LoadedSession | null> {
  const { rows } = await tquery<any>(
    tenantId,
    `SELECT flow_id, current_node, vars FROM wa_session
       WHERE tenant_id = $1 AND remote_jid = $2`,
    [tenantId, remoteJid]
  );
  if (!rows[0]) return null;
  const r = rows[0];
  return {
    flowId: r.flow_id,
    state: { currentNode: r.current_node, vars: (r.vars ?? {}) as Record<string, string> },
  };
}

export async function saveSession(
  tenantId: string,
  remoteJid: string,
  flowId: string | null,
  state: SessionState
): Promise<void> {
  await tquery(
    tenantId,
    `INSERT INTO wa_session (tenant_id, remote_jid, flow_id, current_node, vars, updated_at)
       VALUES ($1,$2,$3,$4,$5, now())
     ON CONFLICT (tenant_id, remote_jid) DO UPDATE SET
       flow_id = EXCLUDED.flow_id,
       current_node = EXCLUDED.current_node,
       vars = EXCLUDED.vars,
       updated_at = now()`,
    [tenantId, remoteJid, flowId, state.currentNode, JSON.stringify(state.vars)]
  );
}

/** Borra la sesión cuando el flujo terminó (empieza limpia la próxima vez). */
export async function clearSession(tenantId: string, remoteJid: string): Promise<void> {
  await tquery(tenantId, `DELETE FROM wa_session WHERE tenant_id = $1 AND remote_jid = $2`, [
    tenantId,
    remoteJid,
  ]);
}

// -------- Mensajes (log + idempotencia) --------

/**
 * Registra un mensaje ENTRANTE de forma idempotente. Devuelve `true` si es nuevo
 * (hay que procesarlo) o `false` si ya se había procesado ese message_id.
 */
export async function recordInboundOnce(
  tenantId: string,
  messageId: string | null,
  payload: unknown
): Promise<boolean> {
  if (!messageId) {
    // Sin id no podemos deduplicar; lo registramos y procesamos.
    await tquery(
      tenantId,
      `INSERT INTO wa_messages (tenant_id, direction, type, message_id, payload)
         VALUES ($1,'in',NULL,NULL,$2)`,
      [tenantId, JSON.stringify(payload ?? {})]
    );
    return true;
  }
  const { rowCount } = await tquery(
    tenantId,
    `INSERT INTO wa_messages (tenant_id, direction, type, message_id, payload)
       VALUES ($1,'in',NULL,$2,$3)
     ON CONFLICT (tenant_id, message_id) WHERE message_id IS NOT NULL DO NOTHING`,
    [tenantId, messageId, JSON.stringify(payload ?? {})]
  );
  return rowCount > 0;
}

export async function recordOutbound(
  tenantId: string,
  type: 'ai' | 'auto',
  text: string
): Promise<void> {
  await tquery(
    tenantId,
    `INSERT INTO wa_messages (tenant_id, direction, type, message_id, payload)
       VALUES ($1,'out',$2,NULL,$3)`,
    [tenantId, type, JSON.stringify({ text })]
  );
}

// -------- Cupo mensual (espejo del patrón SMS) --------

export interface WaUsage {
  reserved: number;
  sent: number;
}

export async function getUsage(tenantId: string, month: string): Promise<WaUsage> {
  const { rows } = await tquery<any>(
    tenantId,
    `SELECT wa_reserved, wa_sent FROM wa_usage WHERE tenant_id = $1 AND month = $2`,
    [tenantId, month]
  );
  return { reserved: rows[0]?.wa_reserved ?? 0, sent: rows[0]?.wa_sent ?? 0 };
}

/**
 * Incrementa el contador de enviados de forma atómica, respetando el cupo.
 * Semántica igual que SMS: `limit = 0` ⇒ ILIMITADO (siempre permite). Con
 * `limit > 0`, devuelve `false` sin incrementar cuando ya se alcanzó el cupo.
 * Corre dentro de `withTenant` (una sola transacción con RLS + FOR UPDATE).
 */
export async function incrementSentWithinQuota(
  tenantId: string,
  month: string,
  limit: number
): Promise<boolean> {
  return withTenant(tenantId, async (client) => {
    await client.query(
      `INSERT INTO wa_usage (tenant_id, month) VALUES ($1,$2)
         ON CONFLICT (tenant_id, month) DO NOTHING`,
      [tenantId, month]
    );
    const { rows } = await client.query(
      `SELECT wa_sent FROM wa_usage WHERE tenant_id = $1 AND month = $2 FOR UPDATE`,
      [tenantId, month]
    );
    const sent: number = rows[0]?.wa_sent ?? 0;
    if (limit > 0 && sent >= limit) return false; // cupo alcanzado
    await client.query(
      `UPDATE wa_usage SET wa_sent = wa_sent + 1 WHERE tenant_id = $1 AND month = $2`,
      [tenantId, month]
    );
    return true;
  });
}
