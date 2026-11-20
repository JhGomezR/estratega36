'use client';

/**
 * Página del módulo WhatsApp (lado tenant): el usuario arma su flujo en el
 * editor React Flow. La IA (nodo `ai`) solo aparece si el plan incluye
 * `whatsapp_ai`. La PERSISTENCIA del flujo (Postgres) se habilita en la fase D,
 * cuando el stack esté en staging; aquí el editor funciona con estado local y el
 * botón «Guardar» valida el flujo.
 */

import * as React from 'react';
import dynamic from 'next/dynamic';
import { Workflow, ShieldAlert, Save, Loader2 } from 'lucide-react';
import { usePermissions } from '@/hooks/usePermissions';
import { useAllowedModules } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { emptyFlow, validateFlow, type WaFlowGraph } from '@/lib/wa-flow-schema';

// React Flow depende del DOM → sin SSR.
const FlowEditor = dynamic(
  () => import('@/components/whatsapp/flow-editor').then((m) => m.FlowEditor),
  { ssr: false, loading: () => <div className="flex h-[70vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div> }
);

export default function WhatsappFlowPage() {
  const { hasPermission } = usePermissions();
  const allowed = useAllowedModules();
  const { toast } = useToast();

  const canView = hasPermission('whatsapp:read');
  const canEdit = hasPermission('whatsapp:create');
  const aiEnabled = allowed === null || allowed.has('whatsapp_ai');

  const [graph, setGraph] = React.useState<WaFlowGraph>(emptyFlow());

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-10 w-10" />
        <p className="text-lg font-medium">No tienes acceso a WhatsApp</p>
        <p className="text-sm">Falta el permiso <code>whatsapp:read</code> o el módulo en tu plan.</p>
      </div>
    );
  }

  const save = () => {
    const r = validateFlow(graph, { aiEnabled });
    if (!r.ok) {
      toast({ variant: 'destructive', title: 'El flujo tiene errores', description: r.errors[0] });
      return;
    }
    // La persistencia real (Postgres) llega en la fase D.
    toast({
      variant: 'success',
      title: 'Flujo válido',
      description: 'El guardado en Postgres se habilita cuando el stack esté activo (fase D).',
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight"><Workflow className="h-7 w-7" /> Flujo de WhatsApp</h1>
          <p className="text-muted-foreground">Arma tu automatización arrastrando nodos.{aiEnabled ? ' Incluye nodo de IA (RAG).' : ' (El nodo de IA requiere el plan WhatsApp IA.)'}</p>
        </div>
        {canEdit && (
          <Button onClick={save}><Save className="mr-2 h-4 w-4" /> Guardar</Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Editor de flujo</CardTitle>
          <CardDescription>Conecta los nodos de arriba (paleta) para definir la conversación. Usa «Validar flujo» antes de guardar.</CardDescription>
        </CardHeader>
        <CardContent>
          <FlowEditor value={graph} onChange={setGraph} aiEnabled={aiEnabled} readOnly={!canEdit} />
        </CardContent>
      </Card>
    </div>
  );
}
