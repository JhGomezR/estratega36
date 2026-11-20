/**
 * Intérprete de flujos de WhatsApp: la máquina de estados que, dado un flujo +
 * el estado de la sesión + el mensaje entrante, decide QUÉ responder y cuál es
 * el siguiente estado. Es el corazón de la fase D.
 *
 * DISEÑO: núcleo puro con EFECTOS INYECTADOS. No hace IO: no toca Postgres, no
 * llama a Evolution. El llamador (webhook route) persiste el estado y envía los
 * mensajes de `outbound` por Evolution. La IA/HTTP se inyectan por `deps`, así
 * que se testea sin red ni BD.
 */

import type { WaFlowGraph, WaNode, WaNodeKind } from '@/lib/wa-flow-schema';

export interface SessionState {
  /** Nodo donde la conversación está pausada (ask/menu), o null si no ha empezado. */
  currentNode: string | null;
  vars: Record<string, string>;
}

export interface AdvanceResult {
  state: SessionState;
  /** Mensajes a enviar por Evolution, en orden. */
  outbound: string[];
  /** La sesión quedó esperando respuesta del usuario. */
  waiting: boolean;
  /** El flujo terminó. */
  ended: boolean;
  error?: string;
}

export interface InterpreterDeps {
  /** Resuelve un nodo `ai` (RAG). Lo inyecta el llamador (Genkit, fase E). */
  callAi?: (a: { prompt: string; vars: Record<string, string> }) => Promise<string>;
  /** Resuelve un nodo `http`. */
  callHttp?: (a: { method: string; url: string; vars: Record<string, string> }) => Promise<string>;
}

/** Tope de nodos ejecutados por mensaje: corta ciclos (R4). */
export const MAX_STEPS = 50;
/** Límites defensivos anti-ReDoS en el op `regex`. */
const REGEX_MAX_PATTERN = 200;
const REGEX_MAX_INPUT = 1000;

const data = (n: WaNode) => (n.data ?? {}) as Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Sustituye {{variable}} por su valor. */
function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g, (_, k) => vars[k] ?? '');
}

function renderMenu(d: Record<string, unknown>): string {
  const options = Array.isArray(d.options) ? (d.options as { label: string }[]) : [];
  const lines = options.map((o, i) => `${i + 1}) ${o.label}`);
  return [str(d.text), ...lines].join('\n');
}

/** Devuelve el índice (0-based) de la opción elegida, o -1 si no coincide. */
function matchMenu(d: Record<string, unknown>, input: string): number {
  const options = Array.isArray(d.options) ? (d.options as { label: string }[]) : [];
  const trimmed = input.trim();
  const num = parseInt(trimmed, 10);
  if (!Number.isNaN(num) && num >= 1 && num <= options.length) return num - 1;
  const byLabel = options.findIndex((o) => o.label.trim().toLowerCase() === trimmed.toLowerCase());
  return byLabel;
}

function evalCondition(d: Record<string, unknown>, vars: Record<string, string>): boolean {
  const left = vars[str(d.variable)] ?? '';
  const value = str(d.value);
  switch (str(d.op)) {
    case 'equals':
      return left === value;
    case 'contains':
      return left.toLowerCase().includes(value.toLowerCase());
    case 'regex': {
      // Guardas anti-ReDoS: limita tamaños y atrapa patrones inválidos. Una
      // protección por TIMEOUT real necesita un worker (fase posterior).
      if (value.length > REGEX_MAX_PATTERN || left.length > REGEX_MAX_INPUT) return false;
      try {
        return new RegExp(value).test(left);
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

/** Avanza el flujo un "turno" (un mensaje entrante). */
export async function advanceFlow(
  graph: WaFlowGraph,
  state: SessionState,
  input: string,
  deps: InterpreterDeps = {}
): Promise<AdvanceResult> {
  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const vars: Record<string, string> = { ...state.vars };
  const outbound: string[] = [];

  const next = (nodeId: string, handle?: string): string | null => {
    const candidates = edges.filter((e) => e.source === nodeId);
    if (handle) {
      const exact = candidates.find((e) => e.sourceHandle === handle);
      return exact ? exact.target : null;
    }
    return candidates.length ? candidates[0].target : null;
  };

  // 1) Resolver el cursor inicial según el estado + el input.
  let cursor: string | null;
  if (state.currentNode == null) {
    const start = nodes.find((n) => n.type === 'start');
    if (!start) return { state, outbound, waiting: false, ended: false, error: 'Flujo sin nodo start.' };
    cursor = start.id;
  } else {
    const node = byId.get(state.currentNode);
    if (!node) {
      const start = nodes.find((n) => n.type === 'start');
      cursor = start ? start.id : null;
    } else if (node.type === 'ask') {
      vars[str(data(node).variable)] = input;
      cursor = next(node.id);
    } else if (node.type === 'menu') {
      const sel = matchMenu(data(node), input);
      if (sel < 0) {
        // No coincide: re-preguntar, seguir esperando.
        return { state: { currentNode: node.id, vars }, outbound: [renderMenu(data(node))], waiting: true, ended: false };
      }
      cursor = next(node.id, `opt-${sel}`);
    } else {
      cursor = next(node.id);
    }
  }

  // 2) Ejecutar nodos hasta esperar input, terminar, o quedar sin salida.
  let steps = 0;
  while (cursor) {
    if (++steps > MAX_STEPS) {
      return { state: { currentNode: null, vars }, outbound, waiting: false, ended: true, error: 'Flujo demasiado largo (posible ciclo).' };
    }
    const node = byId.get(cursor);
    if (!node) break;
    const d = data(node);
    const kind = node.type as WaNodeKind;

    if (kind === 'start') {
      cursor = next(node.id);
    } else if (kind === 'send_text') {
      outbound.push(render(str(d.text), vars));
      cursor = next(node.id);
    } else if (kind === 'set_var') {
      vars[str(d.variable)] = render(str(d.value), vars);
      cursor = next(node.id);
    } else if (kind === 'condition') {
      cursor = next(node.id, evalCondition(d, vars) ? 'true' : 'false');
    } else if (kind === 'ai') {
      const text = deps.callAi
        ? await deps.callAi({ prompt: render(str(d.prompt), vars), vars })
        : '[IA no disponible]';
      outbound.push(text);
      cursor = next(node.id);
    } else if (kind === 'http') {
      const res = deps.callHttp ? await deps.callHttp({ method: str(d.method) || 'GET', url: render(str(d.url), vars), vars }) : '';
      if (d.saveTo) vars[str(d.saveTo)] = res;
      cursor = next(node.id);
    } else if (kind === 'ask') {
      outbound.push(render(str(d.text), vars));
      return { state: { currentNode: node.id, vars }, outbound, waiting: true, ended: false };
    } else if (kind === 'menu') {
      outbound.push(renderMenu(d));
      return { state: { currentNode: node.id, vars }, outbound, waiting: true, ended: false };
    } else if (kind === 'end') {
      return { state: { currentNode: null, vars }, outbound, waiting: false, ended: true };
    } else {
      cursor = next(node.id);
    }
  }

  // Sin salida (dead-end): la sesión termina.
  return { state: { currentNode: null, vars }, outbound, waiting: false, ended: true };
}
