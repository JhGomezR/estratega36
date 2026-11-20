'use client';

/**
 * Editor visual de flujos de WhatsApp (React Flow). Cada tenant arma su flujo
 * arrastrando nodos. Mantiene el grafo en estado local y lo emite por `onChange`;
 * la persistencia (Postgres) vive fuera (Server Action, fase D). El nodo IA solo
 * se ofrece si `aiEnabled`.
 */

import * as React from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  addEdge,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  WA_NODE_KINDS,
  validateFlow,
  type WaNodeKind,
  type WaFlowGraph,
  type ValidationResult,
} from '@/lib/wa-flow-schema';

const KIND_LABEL: Record<WaNodeKind, string> = {
  start: 'Inicio',
  send_text: 'Enviar texto',
  ask: 'Preguntar',
  menu: 'Menú',
  condition: 'Condición',
  set_var: 'Variable',
  ai: 'IA (RAG)',
  http: 'HTTP',
  end: 'Fin',
};

const DEFAULT_DATA: Record<WaNodeKind, Record<string, unknown>> = {
  start: { triggerType: 'any' },
  send_text: { text: 'Escribe tu mensaje' },
  ask: { text: '¿Cuál es tu respuesta?', variable: 'respuesta' },
  menu: { text: 'Elige una opción:', options: [{ label: 'Opción 1' }, { label: 'Opción 2' }] },
  condition: { variable: 'respuesta', op: 'contains', value: '' },
  set_var: { variable: 'variable', value: '' },
  ai: { useKb: true, prompt: '' },
  http: { method: 'GET', url: 'https://' },
  end: {},
};

function nodeLabel(type: WaNodeKind, data: Record<string, unknown>): string {
  const base = KIND_LABEL[type];
  if (type === 'send_text' || type === 'ask' || type === 'menu') {
    const t = String(data.text ?? '');
    return `${base}: ${t.slice(0, 24)}${t.length > 24 ? '…' : ''}`;
  }
  if (type === 'condition') return `${base}: ${data.variable} ${data.op} ${data.value}`;
  if (type === 'set_var') return `${base}: ${data.variable}`;
  return base;
}

type RFNode = Node<{ kind: WaNodeKind; d: Record<string, unknown>; label: string }>;

function toRFNodes(g: WaFlowGraph): RFNode[] {
  return g.nodes.map((n) => ({
    id: n.id,
    position: n.position,
    data: { kind: n.type, d: n.data, label: nodeLabel(n.type, n.data) },
  }));
}
function toRFEdges(g: WaFlowGraph): Edge[] {
  return g.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? undefined, label: e.label }));
}
function toGraph(nodes: RFNode[], edges: Edge[]): WaFlowGraph {
  return {
    nodes: nodes.map((n) => ({ id: n.id, type: n.data.kind, position: n.position, data: n.data.d })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null, label: typeof e.label === 'string' ? e.label : undefined })),
  };
}

export interface FlowEditorProps {
  value: WaFlowGraph;
  onChange?: (g: WaFlowGraph) => void;
  aiEnabled: boolean;
  readOnly?: boolean;
}

export function FlowEditor({ value, onChange, aiEnabled, readOnly = false }: FlowEditorProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<RFNode>(toRFNodes(value));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(toRFEdges(value));
  const [selected, setSelected] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<ValidationResult | null>(null);
  const idRef = React.useRef(1);

  // Emitir cambios hacia arriba.
  React.useEffect(() => {
    onChange?.(toGraph(nodes, edges));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges]);

  const onConnect = React.useCallback(
    (c: Connection) => setEdges((eds) => addEdge({ ...c, id: `e${idRef.current++}` }, eds)),
    [setEdges]
  );

  const addNode = (kind: WaNodeKind) => {
    const id = `${kind}_${idRef.current++}`;
    const data = { ...DEFAULT_DATA[kind] };
    setNodes((ns) => [
      ...ns,
      { id, position: { x: 80 + Math.random() * 240, y: 80 + Math.random() * 240 }, data: { kind, d: data, label: nodeLabel(kind, data) } },
    ]);
  };

  const patchSelected = (patch: Record<string, unknown>) => {
    setNodes((ns) =>
      ns.map((n) => {
        if (n.id !== selected) return n;
        const d = { ...n.data.d, ...patch };
        return { ...n, data: { ...n.data, d, label: nodeLabel(n.data.kind, d) } };
      })
    );
  };

  const sel = nodes.find((n) => n.id === selected) ?? null;

  const validate = () => setReport(validateFlow(toGraph(nodes, edges), { aiEnabled }));

  return (
    <div className="flex h-[70vh] gap-3">
      <div className="relative flex-1 overflow-hidden rounded-lg border border-border">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={readOnly ? undefined : onConnect}
          onNodeClick={(_, n) => setSelected(n.id)}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          elementsSelectable={!readOnly}
          fitView
          proOptions={{ hideAttribution: true }}
        >
          <Background />
          <Controls />
          <MiniMap pannable zoomable />
          {!readOnly && (
            <Panel position="top-left" className="flex flex-wrap gap-1 rounded-md border border-border bg-background/95 p-2 shadow-sm">
              {WA_NODE_KINDS.filter((k) => k !== 'ai' || aiEnabled).map((k) => (
                <Button key={k} size="sm" variant="outline" onClick={() => addNode(k)}>
                  + {KIND_LABEL[k]}
                </Button>
              ))}
            </Panel>
          )}
        </ReactFlow>
      </div>

      {/* Panel de configuración / validación */}
      <div className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto">
        <Button onClick={validate} variant="secondary" className="w-full">Validar flujo</Button>
        {report && (
          <div className={`rounded-md border p-2 text-xs ${report.ok ? 'border-emerald-500 text-emerald-700 dark:text-emerald-400' : 'border-destructive text-destructive'}`}>
            {report.ok ? '✓ Flujo válido.' : (
              <ul className="list-disc space-y-1 pl-4">{report.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            )}
            {report.warnings.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-amber-600 dark:text-amber-400">{report.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            )}
          </div>
        )}

        {sel && !readOnly ? (
          <div className="space-y-3 rounded-md border border-border p-3">
            <p className="text-sm font-semibold">{KIND_LABEL[sel.data.kind]}</p>
            <NodeConfig kind={sel.data.kind} data={sel.data.d} onPatch={patchSelected} />
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => {
                setNodes((ns) => ns.filter((n) => n.id !== selected));
                setEdges((es) => es.filter((e) => e.source !== selected && e.target !== selected));
                setSelected(null);
              }}
            >
              Eliminar nodo
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Selecciona un nodo para editarlo, o añade nodos desde la paleta.</p>
        )}
      </div>
    </div>
  );
}

function NodeConfig({ kind, data, onPatch }: { kind: WaNodeKind; data: Record<string, unknown>; onPatch: (p: Record<string, unknown>) => void }) {
  const str = (k: string) => String(data[k] ?? '');
  if (kind === 'send_text' || kind === 'ask' || kind === 'menu') {
    return (
      <div className="space-y-2">
        <div className="space-y-1"><Label className="text-xs">Texto</Label>
          <textarea className="min-h-16 w-full rounded-md border border-input bg-background p-2 text-sm" value={str('text')} onChange={(e) => onPatch({ text: e.target.value })} />
        </div>
        {kind === 'ask' && (
          <div className="space-y-1"><Label className="text-xs">Guardar respuesta en</Label>
            <Input value={str('variable')} onChange={(e) => onPatch({ variable: e.target.value })} />
          </div>
        )}
      </div>
    );
  }
  if (kind === 'condition') {
    return (
      <div className="space-y-2">
        <div className="space-y-1"><Label className="text-xs">Variable</Label><Input value={str('variable')} onChange={(e) => onPatch({ variable: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs">Operador</Label>
          <select className="w-full rounded-md border border-input bg-background p-2 text-sm" value={str('op')} onChange={(e) => onPatch({ op: e.target.value })}>
            <option value="equals">igual a</option>
            <option value="contains">contiene</option>
            <option value="regex">regex</option>
          </select>
        </div>
        <div className="space-y-1"><Label className="text-xs">Valor</Label><Input value={str('value')} onChange={(e) => onPatch({ value: e.target.value })} /></div>
      </div>
    );
  }
  if (kind === 'set_var') {
    return (
      <div className="space-y-2">
        <div className="space-y-1"><Label className="text-xs">Variable</Label><Input value={str('variable')} onChange={(e) => onPatch({ variable: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs">Valor</Label><Input value={str('value')} onChange={(e) => onPatch({ value: e.target.value })} /></div>
      </div>
    );
  }
  if (kind === 'ai') {
    return (
      <div className="space-y-1"><Label className="text-xs">Instrucción (opcional)</Label>
        <textarea className="min-h-16 w-full rounded-md border border-input bg-background p-2 text-sm" value={str('prompt')} onChange={(e) => onPatch({ prompt: e.target.value })} placeholder="Responde usando la base de conocimiento del tenant" />
      </div>
    );
  }
  if (kind === 'http') {
    return (
      <div className="space-y-2">
        <div className="space-y-1"><Label className="text-xs">Método</Label>
          <select className="w-full rounded-md border border-input bg-background p-2 text-sm" value={str('method')} onChange={(e) => onPatch({ method: e.target.value })}>
            <option value="GET">GET</option><option value="POST">POST</option>
          </select>
        </div>
        <div className="space-y-1"><Label className="text-xs">URL</Label><Input value={str('url')} onChange={(e) => onPatch({ url: e.target.value })} /></div>
      </div>
    );
  }
  if (kind === 'start') {
    return (
      <div className="space-y-1"><Label className="text-xs">Disparador</Label>
        <select className="w-full rounded-md border border-input bg-background p-2 text-sm" value={str('triggerType') || 'any'} onChange={(e) => onPatch({ triggerType: e.target.value })}>
          <option value="any">Cualquier mensaje</option>
          <option value="first_contact">Primer contacto</option>
          <option value="keyword">Palabra clave</option>
        </select>
      </div>
    );
  }
  return <p className="text-xs text-muted-foreground">Este nodo no tiene opciones.</p>;
}
