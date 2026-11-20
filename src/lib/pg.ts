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
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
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
