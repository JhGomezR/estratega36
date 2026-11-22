'use server';

/**
 * RAG del módulo WhatsApp: resuelve el nodo `ai` del intérprete. SOLO servidor.
 *
 * Flujo: embebe la pregunta (Gemini gemini-embedding-001 a 768 dims, para cuadrar
 * con la columna vector(768)) → recupera los fragmentos más similares de la KB
 * del tenant en pgvector → genera la respuesta
 * con Gemini citando SOLO ese contexto. Si no hay KB o falla la recuperación,
 * degrada a una generación directa (el nodo `ai` sigue respondiendo).
 *
 * Multi-tenant: TODA consulta a la KB filtra por `tenantId`.
 */

import { ai } from '@/ai/genkit';
import { googleAI } from '@genkit-ai/google-genai';
import { tquery } from '@/lib/pg';

const EMBEDDER = googleAI.embedder('gemini-embedding-001');
const EMBED_DIMS = 768; // DEBE cuadrar con la columna wa_kb.embedding vector(768).
const TOP_K = 5;

type TaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

/** Embebe un texto a un vector de 768 dims. Lanza si Gemini no responde. */
async function embed(text: string, taskType: TaskType): Promise<number[]> {
  const res = await ai.embed({
    embedder: EMBEDDER,
    content: text,
    options: { outputDimensionality: EMBED_DIMS, taskType },
  });
  const vector = Array.isArray(res) ? res[0]?.embedding : (res as any)?.embedding;
  if (!vector || !Array.isArray(vector)) throw new Error('No se pudo generar el embedding.');
  return vector as number[];
}

/** Serializa un vector al literal que pgvector espera: '[0.1,0.2,...]'. */
function toVectorLiteral(v: number[]): string {
  return `[${v.join(',')}]`;
}

/** Recupera fragmentos de la KB del tenant por similitud coseno. */
async function retrieve(tenantId: string, questionEmbedding: number[]): Promise<string[]> {
  const { rows } = await tquery<{ content: string }>(
    tenantId,
    `SELECT content FROM wa_kb
       WHERE tenant_id = $1 AND embedding IS NOT NULL
       ORDER BY embedding <=> $2::vector
       LIMIT $3`,
    [tenantId, toVectorLiteral(questionEmbedding), TOP_K]
  );
  return rows.map((r) => r.content);
}

/**
 * Genera la respuesta del nodo `ai` para un tenant. `vars` son las variables
 * recogidas en la conversación (disponibles para el prompt del tenant).
 */
export async function answerWithRag(input: {
  tenantId: string;
  prompt: string;
  vars: Record<string, string>;
}): Promise<string> {
  const question = input.prompt?.trim() || input.vars?.lastMessage?.trim() || '';
  if (!question) return 'No recibí una pregunta para responder.';

  let context = '';
  try {
    const emb = await embed(question, 'RETRIEVAL_QUERY');
    const docs = await retrieve(input.tenantId, emb);
    context = docs.join('\n---\n');
  } catch (e) {
    // Degrada a generación directa: dejamos el contexto vacío y seguimos.
    console.warn('[wa-rag] recuperación no disponible, generando sin KB:', (e as Error).message);
  }

  const system = context
    ? `Eres el asistente de WhatsApp de una campaña. Responde en español, breve y claro.
Usa ÚNICAMENTE la siguiente base de conocimiento. Si la respuesta no está ahí, dilo y ofrece contactar a un humano.

BASE DE CONOCIMIENTO:
${context}`
    : `Eres el asistente de WhatsApp de una campaña. Responde en español, breve y claro.
No inventes datos específicos (fechas, cifras, direcciones). Si no tienes la información, dilo y ofrece contactar a un humano.`;

  const { text } = await ai.generate({
    model: googleAI.model('gemini-2.5-flash'),
    system,
    prompt: question,
    config: { temperature: 0.3 },
  });
  return text?.trim() || 'No pude generar una respuesta en este momento.';
}

/** Ingesta un documento a la KB del tenant (embebe + guarda). Fase E (UI). */
export async function ingestKbDocument(input: {
  tenantId: string;
  title: string | null;
  content: string;
  source?: string | null;
}): Promise<string> {
  const emb = await embed(input.content, 'RETRIEVAL_DOCUMENT');
  const { rows } = await tquery<{ id: string }>(
    input.tenantId,
    `INSERT INTO wa_kb (tenant_id, title, content, embedding, source)
       VALUES ($1,$2,$3,$4::vector,$5) RETURNING id`,
    [input.tenantId, input.title, input.content, toVectorLiteral(emb), input.source ?? null]
  );
  return rows[0].id;
}
