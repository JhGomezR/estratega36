/**
 * Contrato de los FLUJOS de WhatsApp: tipos de nodo, datos por nodo y validador
 * de grafo. Lo comparten el EDITOR (React Flow) y el INTÉRPRETE (fase D). Es
 * lógica pura (sin IO) para poder testearla y correrla en cliente y servidor.
 *
 * Un flujo es un grafo { nodes, edges } compatible con React Flow. El validador
 * garantiza que el intérprete no se quede colgado: un solo `start`, todo nodo
 * alcanzable, toda rama termina en `end`, y el nodo `ai` solo si el plan lo
 * habilita.
 */

import { z } from 'zod';

export const WA_NODE_KINDS = [
  'start',
  'send_text',
  'ask',
  'menu',
  'condition',
  'set_var',
  'ai',
  'http',
  'end',
] as const;
export type WaNodeKind = (typeof WA_NODE_KINDS)[number];

/** Nodos que NO pueden tener aristas salientes (son terminales). */
const TERMINAL_KINDS: WaNodeKind[] = ['end'];

const variableName = z
  .string()
  .trim()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, 'Nombre de variable inválido (letras, números y _).');

/** Esquema de `data` por tipo de nodo. */
export const NODE_DATA_SCHEMAS: Record<WaNodeKind, z.ZodTypeAny> = {
  start: z.object({
    triggerType: z.enum(['any', 'first_contact', 'keyword']).default('any'),
    keyword: z.string().optional(),
  }),
  send_text: z.object({ text: z.string().min(1, 'El texto no puede estar vacío.') }),
  ask: z.object({
    text: z.string().min(1, 'La pregunta no puede estar vacía.'),
    variable: variableName,
  }),
  menu: z.object({
    text: z.string().min(1, 'El texto del menú no puede estar vacío.'),
    options: z.array(z.object({ label: z.string().min(1) })).min(2, 'Un menú necesita ≥2 opciones.'),
  }),
  condition: z.object({
    variable: variableName,
    op: z.enum(['equals', 'contains', 'regex']),
    value: z.string().min(1, 'El valor a comparar no puede estar vacío.'),
  }),
  set_var: z.object({ variable: variableName, value: z.string() }),
  ai: z.object({
    prompt: z.string().optional(),
    useKb: z.boolean().default(true), // RAG sobre la KB del tenant
  }),
  http: z.object({
    method: z.enum(['GET', 'POST']).default('GET'),
    url: z.string().url('URL inválida.'),
    saveTo: variableName.optional(),
  }),
  end: z.object({}).optional().default({}),
};

export interface WaNode {
  id: string;
  type: WaNodeKind;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}
export interface WaEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  label?: string;
}
export interface WaFlowGraph {
  nodes: WaNode[];
  edges: WaEdge[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Valida un flujo. `aiEnabled` indica si el plan del tenant incluye `whatsapp_ai`
 * (si no, el nodo `ai` no se permite).
 */
export function validateFlow(
  graph: WaFlowGraph,
  opts: { aiEnabled: boolean }
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];

  if (nodes.length === 0) {
    return { ok: false, errors: ['El flujo está vacío: añade al menos un nodo «start» y un «end».'], warnings };
  }

  // IDs únicos.
  const ids = new Set<string>();
  for (const n of nodes) {
    if (ids.has(n.id)) errors.push(`Hay nodos con el mismo id: ${n.id}.`);
    ids.add(n.id);
  }

  // Tipos conocidos + validación de datos por tipo.
  for (const n of nodes) {
    if (!WA_NODE_KINDS.includes(n.type)) {
      errors.push(`Tipo de nodo desconocido: ${n.type}.`);
      continue;
    }
    const schema = NODE_DATA_SCHEMAS[n.type];
    const res = schema.safeParse(n.data ?? {});
    if (!res.success) {
      const msg = res.error.issues.map((i) => i.message).join('; ');
      errors.push(`Nodo «${n.type}» (${n.id}): ${msg}`);
    }
    if (n.type === 'ai' && !opts.aiEnabled) {
      errors.push('El nodo de IA requiere el módulo «WhatsApp IA» habilitado en el plan.');
    }
    if (n.type === 'http') {
      warnings.push(`El nodo HTTP (${n.id}) hace llamadas salientes: revísalo por seguridad (SSRF).`);
    }
  }

  // Exactamente un `start`; al menos un `end`.
  const starts = nodes.filter((n) => n.type === 'start');
  if (starts.length === 0) errors.push('Falta el nodo «start» (inicio del flujo).');
  if (starts.length > 1) errors.push('Solo puede haber un nodo «start».');
  if (!nodes.some((n) => n.type === 'end')) errors.push('Falta al menos un nodo «end».');

  // Aristas: referencian nodos existentes; los terminales no tienen salida.
  const outgoing = new Map<string, number>();
  for (const e of edges) {
    if (!ids.has(e.source)) errors.push(`Arista con origen inexistente: ${e.source}.`);
    if (!ids.has(e.target)) errors.push(`Arista con destino inexistente: ${e.target}.`);
    outgoing.set(e.source, (outgoing.get(e.source) ?? 0) + 1);
  }

  // Todo nodo no terminal necesita ≥1 salida (si no, el flujo se cuelga ahí).
  for (const n of nodes) {
    if (TERMINAL_KINDS.includes(n.type)) {
      if ((outgoing.get(n.id) ?? 0) > 0) errors.push(`El nodo «end» (${n.id}) no puede tener salidas.`);
      continue;
    }
    if ((outgoing.get(n.id) ?? 0) === 0) {
      errors.push(`El nodo «${n.type}» (${n.id}) no lleva a ningún lado (sin salida).`);
    }
  }

  // Alcanzabilidad desde el start (BFS).
  if (starts.length === 1) {
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      if (!adj.has(e.source)) adj.set(e.source, []);
      adj.get(e.source)!.push(e.target);
    }
    const seen = new Set<string>([starts[0].id]);
    const queue = [starts[0].id];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const next of adj.get(cur) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    for (const n of nodes) {
      if (!seen.has(n.id)) errors.push(`El nodo «${n.type}» (${n.id}) no es alcanzable desde el inicio.`);
    }
    if (!nodes.some((n) => n.type === 'end' && seen.has(n.id))) {
      errors.push('Ningún nodo «end» es alcanzable desde el inicio.');
    }
  }

  // Cobertura de ramas (handles) + disparador por palabra clave.
  const handlesBySource = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!handlesBySource.has(e.source)) handlesBySource.set(e.source, new Set());
    handlesBySource.get(e.source)!.add(e.sourceHandle ?? '');
  }
  for (const n of nodes) {
    const d = (n.data ?? {}) as Record<string, unknown>;
    if (n.type === 'condition') {
      const hs = handlesBySource.get(n.id) ?? new Set<string>();
      if (!hs.has('true')) warnings.push(`La condición «${n.id}» no tiene conectada la rama «Sí».`);
      if (!hs.has('false')) warnings.push(`La condición «${n.id}» no tiene conectada la rama «No».`);
    }
    if (n.type === 'menu') {
      const opts = Array.isArray(d.options) ? (d.options as unknown[]).length : 0;
      const hs = handlesBySource.get(n.id) ?? new Set<string>();
      for (let i = 0; i < opts; i++) {
        if (!hs.has(`opt-${i}`)) warnings.push(`El menú «${n.id}»: la opción ${i + 1} no lleva a ningún nodo.`);
      }
    }
    if (n.type === 'start' && d.triggerType === 'keyword' && !String(d.keyword ?? '').trim()) {
      errors.push(`El disparador «palabra clave» (${n.id}) requiere escribir una palabra.`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** Flujo mínimo válido (semilla para un tenant nuevo). */
export function emptyFlow(): WaFlowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
      { id: 'saludo', type: 'send_text', position: { x: 0, y: 120 }, data: { text: '¡Hola! ¿En qué te ayudo?' } },
      { id: 'fin', type: 'end', position: { x: 0, y: 240 }, data: {} },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'saludo' },
      { id: 'e2', source: 'saludo', target: 'fin' },
    ],
  };
}
