import { validateFlow, emptyFlow, type WaFlowGraph } from './wa-flow-schema';

describe('validateFlow', () => {
  it('acepta el flujo semilla', () => {
    const r = validateFlow(emptyFlow(), { aiEnabled: false });
    expect(r.ok).toBe(true);
    expect(r.errors).toHaveLength(0);
  });

  it('rechaza un flujo vacío', () => {
    const r = validateFlow({ nodes: [], edges: [] }, { aiEnabled: true });
    expect(r.ok).toBe(false);
  });

  it('exige exactamente un start', () => {
    const g: WaFlowGraph = {
      nodes: [
        { id: 's1', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
        { id: 's2', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
        { id: 'e', type: 'end', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'a', source: 's1', target: 'e' },
        { id: 'b', source: 's2', target: 'e' },
      ],
    };
    const r = validateFlow(g, { aiEnabled: true });
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/un nodo «start»/i);
  });

  it('detecta un nodo sin salida (se colgaría)', () => {
    const g: WaFlowGraph = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
        { id: 'msg', type: 'send_text', position: { x: 0, y: 0 }, data: { text: 'hola' } },
        { id: 'end', type: 'end', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'msg' }], // msg no lleva a end
    };
    const r = validateFlow(g, { aiEnabled: true });
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/sin salida/i);
  });

  it('detecta nodos inalcanzables', () => {
    const g: WaFlowGraph = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
        { id: 'end', type: 'end', position: { x: 0, y: 0 }, data: {} },
        { id: 'huerfano', type: 'send_text', position: { x: 0, y: 0 }, data: { text: 'x' } },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    };
    const r = validateFlow(g, { aiEnabled: true });
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/no es alcanzable/i);
  });

  it('prohíbe el nodo ai si el plan no lo habilita', () => {
    const g: WaFlowGraph = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
        { id: 'bot', type: 'ai', position: { x: 0, y: 0 }, data: { useKb: true } },
        { id: 'end', type: 'end', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'bot' },
        { id: 'e2', source: 'bot', target: 'end' },
      ],
    };
    expect(validateFlow(g, { aiEnabled: false }).ok).toBe(false);
    expect(validateFlow(g, { aiEnabled: true }).ok).toBe(true);
  });

  it('valida los datos por tipo (ask necesita variable válida)', () => {
    const g: WaFlowGraph = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
        { id: 'q', type: 'ask', position: { x: 0, y: 0 }, data: { text: '¿nombre?', variable: '1mal' } },
        { id: 'end', type: 'end', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'q' },
        { id: 'e2', source: 'q', target: 'end' },
      ],
    };
    const r = validateFlow(g, { aiEnabled: true });
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/variable/i);
  });

  it('marca el nodo http con una advertencia (SSRF)', () => {
    const g: WaFlowGraph = {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { triggerType: 'any' } },
        { id: 'call', type: 'http', position: { x: 0, y: 0 }, data: { method: 'GET', url: 'https://api.example.com/x' } },
        { id: 'end', type: 'end', position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'call' },
        { id: 'e2', source: 'call', target: 'end' },
      ],
    };
    const r = validateFlow(g, { aiEnabled: true });
    expect(r.ok).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/SSRF/i);
  });
});
