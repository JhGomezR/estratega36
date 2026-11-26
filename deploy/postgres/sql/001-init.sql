-- Esquema del módulo WhatsApp (datastore propio, NO Firestore).
-- Corre sobre la BD del módulo (POSTGRES_DB = estratega_wa) en el primer arranque.
-- Multi-tenant: TODA tabla lleva tenant_id y TODA query debe filtrar por él
-- (el aislamiento lo garantizan los Server Actions de la app, no reglas de BD).

CREATE EXTENSION IF NOT EXISTS vector;      -- pgvector (RAG) -> se instala en `public`
CREATE SCHEMA IF NOT EXISTS whatsapp;
-- IMPORTANTE: incluir `public` en el search_path. El tipo `vector` vive en public;
-- sin él, crear wa_kb (embedding vector(768)) falla con "type vector does not exist"
-- y, por ON_ERROR_STOP, aborta el resto del init (wa_messages, wa_usage).
SET search_path TO whatsapp, public;

-- Flujo que arma el tenant en el editor React Flow (grafo serializado).
CREATE TABLE IF NOT EXISTS wa_flow (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   TEXT NOT NULL,
  name        TEXT NOT NULL,
  graph       JSONB NOT NULL,                       -- nodos + aristas (React Flow)
  status      TEXT NOT NULL DEFAULT 'draft',        -- 'draft' | 'published'
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_flow_tenant_idx ON wa_flow (tenant_id);

-- Configuración de WhatsApp por tenant (instancia Evolution, número, modo).
CREATE TABLE IF NOT EXISTS wa_tenant_config (
  tenant_id          TEXT PRIMARY KEY,
  evolution_instance TEXT NOT NULL,
  number             TEXT,
  mode               TEXT NOT NULL DEFAULT 'baileys', -- 'baileys' | 'cloud'
  connected          BOOLEAN NOT NULL DEFAULT false,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_cfg_instance_idx ON wa_tenant_config (evolution_instance);

-- Estado de cada conversación (dónde va + variables recogidas).
CREATE TABLE IF NOT EXISTS wa_session (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    TEXT NOT NULL,
  remote_jid   TEXT NOT NULL,                        -- interlocutor (número@...)
  flow_id      UUID REFERENCES wa_flow(id) ON DELETE SET NULL,
  current_node TEXT,
  vars         JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_session_tenant_jid_idx ON wa_session (tenant_id, remote_jid);

-- Base de conocimiento por tenant (RAG). Gemini gemini-embedding-001 a 768 dims
-- (outputDimensionality=768, para cuadrar con esta columna).
CREATE TABLE IF NOT EXISTS wa_kb (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  TEXT NOT NULL,
  title      TEXT,
  content    TEXT NOT NULL,
  embedding  vector(768),
  source     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_kb_tenant_idx ON wa_kb (tenant_id);
-- Índice vectorial (coseno) para búsqueda por similitud.
CREATE INDEX IF NOT EXISTS wa_kb_embedding_idx ON wa_kb
  USING hnsw (embedding vector_cosine_ops);

-- Log de mensajes + idempotencia (no procesar dos veces el mismo message_id).
CREATE TABLE IF NOT EXISTS wa_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  TEXT NOT NULL,
  direction  TEXT NOT NULL,                          -- 'in' | 'out'
  type       TEXT,                                   -- 'ai' | 'auto'
  message_id TEXT,
  payload    JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_messages_dedupe_idx
  ON wa_messages (tenant_id, message_id) WHERE message_id IS NOT NULL;

-- Cupo mensual por tenant (espejo del patrón de SMS).
CREATE TABLE IF NOT EXISTS wa_usage (
  tenant_id    TEXT NOT NULL,
  month        TEXT NOT NULL,                        -- 'YYYY-MM'
  wa_reserved  INTEGER NOT NULL DEFAULT 0,
  wa_sent      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, month)
);
