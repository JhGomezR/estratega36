/**
 * Pool de conexiones a Postgres (módulo WhatsApp). SOLO servidor.
 *
 * El datastore del módulo (schema `whatsapp` + pgvector) vive en el stack
 * aislado `deploy/postgres`, compartido por la red `estratega_data`. La app se
 * conecta por `DATABASE_URL`. NO es Firestore: aquí van flujos, sesiones, KB
 * (RAG) y cupos, porque se leen/escriben en cada mensaje entrante.
 *
 * Singleton guardado en `globalThis` para sobrevivir al HMR de Next en dev y no
 * abrir un pool por recarga. En producción (standalone) es un único proceso.
 */

import { Pool, type PoolClient, type QueryResultRow } from 'pg';

// `search_path` por defecto: el schema del módulo + public (gen_random_uuid()).
const SEARCH_PATH = 'whatsapp, public';

function buildPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL no está configurada: la app no puede conectarse al Postgres del módulo WhatsApp.'
    );
  }
  const pool = new Pool({
    connectionString,
    // Red interna de Docker (estratega_data): sin SSL. Nunca exponer a internet.
    // CN-008: si se habilita TLS (`DATABASE_SSL=true`), VALIDAR el certificado del
    // servidor (nunca `rejectUnauthorized:false`, que anula el propósito y permite
    // MITM). Para un CA propio/privado, proveer `DATABASE_CA_CERT` (PEM).
    ssl:
      process.env.DATABASE_SSL === 'true'
        ? {
            rejectUnauthorized: true,
            ...(process.env.DATABASE_CA_CERT ? { ca: process.env.DATABASE_CA_CERT } : {}),
          }
        : undefined,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // Fija el search_path en cada conexión nueva del pool.
  pool.on('connect', (client) => {
    client.query(`SET search_path TO ${SEARCH_PATH}`).catch(() => {});
  });
  // Un error del backend no debe tumbar el proceso.
  pool.on('error', (err) => {
    console.error('[pg] error inesperado en cliente idle:', err.message);
  });
  return pool;
}

type GlobalWithPool = typeof globalThis & { __estrategaPgPool?: Pool };
const g = globalThis as GlobalWithPool;

/** Pool compartido (lazy). Lanza si falta DATABASE_URL. */
export function pool(): Pool {
  if (!g.__estrategaPgPool) g.__estrategaPgPool = buildPool();
  return g.__estrategaPgPool;
}

/** True si hay DATABASE_URL configurada (para degradar con elegancia en UI). */
export function isPgConfigured(): boolean {
  return !!process.env.DATABASE_URL;
}

/**
 * Ejecuta una consulta parametrizada. SIEMPRE usa `$1,$2,...` (nunca interpoles
 * valores en el SQL) para evitar inyección.
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<{ rows: T[]; rowCount: number }> {
  const res = await pool().query<T>(text, params as unknown[]);
  return { rows: res.rows, rowCount: res.rowCount ?? 0 };
}

/** Ejecuta una función dentro de una TRANSACCIÓN (BEGIN/COMMIT/ROLLBACK). */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Contexto multi-tenant para Row-Level Security (defensa en profundidad).
//
// Las políticas RLS del schema `whatsapp` limitan cada fila al tenant fijado en
// el GUC `app.tenant_id`. Lo ponemos con `set_config(..., is_local=true)` DENTRO
// de una transacción: así vive SOLO en esa transacción y nunca se filtra a otra
// consulta del mismo cliente del pool. Conectada como `wa_app` (no superusuario)
// la BD impide el cruce de tenants aunque una query olvide el `WHERE tenant_id`.
// ---------------------------------------------------------------------------

/**
 * Ejecuta `fn` en una transacción con el tenant actual fijado (RLS activo).
 * Úsalo para TODA operación scoped a un tenant.
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (!tenantId) throw new Error('withTenant: tenantId vacío (requerido para RLS).');
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    // is_local=true → el GUC solo vive en esta transacción (seguro con pool).
    await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenantId]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Ejecuta `fn` en una transacción marcada como PLATAFORMA (app.bypass_rls='on'),
 * que habilita operaciones cross-tenant legítimas (resolver tenant por instancia
 * en el webhook, vistas de admin de plataforma). Usar SOLO desde rutas que ya
 * verificaron permiso de plataforma o desde el bootstrap de confianza del server.
 */
export async function withPlatform<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.bypass_rls', 'on']);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Consulta de una sola sentencia con contexto de TENANT (RLS activo). */
export async function tquery<T extends QueryResultRow = QueryResultRow>(
  tenantId: string,
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<{ rows: T[]; rowCount: number }> {
  return withTenant(tenantId, async (client) => {
    const res = await client.query<T>(text, params as unknown[]);
    return { rows: res.rows, rowCount: res.rowCount ?? 0 };
  });
}

/** Consulta de una sola sentencia con contexto de PLATAFORMA (cross-tenant). */
export async function pquery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<{ rows: T[]; rowCount: number }> {
  return withPlatform(async (client) => {
    const res = await client.query<T>(text, params as unknown[]);
    return { rows: res.rows, rowCount: res.rowCount ?? 0 };
  });
}
