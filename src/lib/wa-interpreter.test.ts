import { advanceFlow, MAX_STEPS, type SessionState } from './wa-interpreter';
import type { WaFlowGraph } from './wa-flow-schema';

const fresh: SessionState = { currentNode: null, vars: {} };

function g(nodes: WaFlowGraph['nodes'], edges: WaFlowGraph['edges']): WaFlowGraph {
  return { nodes, edges };
}
const pos = { x: 0, y: 0 };

describe('advanceFlow', () => {
  it('flujo lineal: start → send_text → end', async () => {
    const flow = g(
      [
        { id: 'start', type: 'start', position: pos, data: { triggerType: 'any' } },
        { id: 'm', type: 'send_text', position: pos, data: { text: 'Hola' } },
        { id: 'end', type: 'end', position: pos, data: {} },
      ],
      [
        { id: 'e1', source: 'start', target: 'm' },
        { id: 'e2', source: 'm', target: 'end' },
      ]
    );
    const r = await advanceFlow(flow, fresh, '');
    expect(r.outbound).toEqual(['Hola']);
    expect(r.ended).toBe(true);
    expect(r.waiting).toBe(false);
  });

  it('preguntar guarda la variable y la usa en una plantilla', async () => {
    const flow = g(
      [
        { id: 'start', type: 'start', position: pos, data: { triggerType: 'any' } },
        { id: 'q', type: 'ask', position: pos, data: { text: '¿Tu nombre?', variable: 'nombre' } },
        { id: 'saludo', type: 'send_text', position: pos, data: { text: 'Hola {{nombre}}' } },
        { id: 'end', type: 'end', position: pos, data: {} },
      ],
      [
        { id: 'e1', source: 'start', target: 'q' },
        { id: 'e2', source: 'q', target: 'saludo' },
        { id: 'e3', source: 'saludo', target: 'end' },
      ]
    );
    const first = await advanceFlow(flow, fresh, '');
    expect(first.outbound).toEqual(['¿Tu nombre?']);
    expect(first.waiting).toBe(true);
    expect(first.state.currentNode).toBe('q');

    const second = await advanceFlow(flow, first.state, 'Juan');
    expect(second.outbound).toEqual(['Hola Juan']);
    expect(second.ended).toBe(true);
    expect(second.state.vars.nombre).toBe('Juan');
  });

  it('condición: ramifica por true/false', async () => {
    const flow = g(
      [
        { id: 'start', type: 'start', position: pos, data: { triggerType: 'any' } },
        { id: 'q', type: 'ask', position: pos, data: { text: '¿Sí o no?', variable: 'r' } },
        { id: 'c', type: 'condition', position: pos, data: { variable: 'r', op: 'contains', value: 'si' } },
        { id: 'si', type: 'send_text', position: pos, data: { text: 'Dijiste sí' } },
        { id: 'no', type: 'send_text', position: pos, data: { text: 'Dijiste no' } },
        { id: 'end', type: 'end', position: pos, data: {} },
      ],
      [
        { id: 'e1', source: 'start', target: 'q' },
        { id: 'e2', source: 'q', target: 'c' },
        { id: 'et', source: 'c', target: 'si', sourceHandle: 'true' },
        { id: 'ef', source: 'c', target: 'no', sourceHandle: 'false' },
        { id: 'e5', source: 'si', target: 'end' },
        { id: 'e6', source: 'no', target: 'end' },
      ]
    );
    const start = await advanceFlow(flow, fresh, '');
    const yes = await advanceFlow(flow, start.state, 'si claro');
    expect(yes.outbound).toEqual(['Dijiste sí']);
    const no = await advanceFlow(flow, start.state, 'para nada');
    expect(no.outbound).toEqual(['Dijiste no']);
  });

  it('menú: la opción elegida sigue su rama', async () => {
    const flow = g(
      [
        { id: 'start', type: 'start', position: pos, data: { triggerType: 'any' } },
        { id: 'menu', type: 'menu', position: pos, data: { text: 'Elige:', options: [{ label: 'Ventas' }, { label: 'Soporte' }] } },
        { id: 'a', type: 'send_text', position: pos, data: { text: 'Ventas' } },
        { id: 'b', type: 'send_text', position: pos, data: { text: 'Soporte' } },
        { id: 'end', type: 'end', position: pos, data: {} },
      ],
      [
        { id: 'e1', source: 'start', target: 'menu' },
        { id: 'o0', source: 'menu', target: 'a', sourceHandle: 'opt-0' },
        { id: 'o1', source: 'menu', target: 'b', sourceHandle: 'opt-1' },
        { id: 'e4', source: 'a', target: 'end' },
        { id: 'e5', source: 'b', target: 'end' },
      ]
    );
    const shown = await advanceFlow(flow, fresh, '');
    expect(shown.waiting).toBe(true);
    expect(shown.outbound[0]).toContain('1) Ventas');
    const pick = await advanceFlow(flow, shown.state, '2');
    expect(pick.outbound).toEqual(['Soporte']);
  });

  it('nodo IA: usa la dependencia inyectada', async () => {
    const callAi = jest.fn().mockResolvedValue('Respuesta de la IA');
    const flow = g(
      [
        { id: 'start', type: 'start', position: pos, data: { triggerType: 'any' } },
        { id: 'bot', type: 'ai', position: pos, data: { useKb: true, prompt: 'Contexto {{x}}' } },
        { id: 'end', type: 'end', position: pos, data: {} },
      ],
      [
        { id: 'e1', source: 'start', target: 'bot' },
        { id: 'e2', source: 'bot', target: 'end' },
      ]
    );
    const r = await advanceFlow(flow, { currentNode: null, vars: { x: 'hola' } }, '', { callAi });
    expect(r.outbound).toEqual(['Respuesta de la IA']);
    expect(callAi).toHaveBeenCalledWith({ prompt: 'Contexto hola', vars: { x: 'hola' } });
  });

  it('corta ciclos con MAX_STEPS en vez de colgarse', async () => {
    const flow = g(
      [
        { id: 'start', type: 'start', position: pos, data: { triggerType: 'any' } },
        { id: 'loop', type: 'send_text', position: pos, data: { text: 'x' } },
      ],
      [
        { id: 'e1', source: 'start', target: 'loop' },
        { id: 'e2', source: 'loop', target: 'loop' }, // ciclo infinito
      ]
    );
    const r = await advanceFlow(flow, fresh, '');
    expect(r.error).toMatch(/ciclo/i);
    expect(r.outbound.length).toBeLessThanOrEqual(MAX_STEPS);
  });
});
