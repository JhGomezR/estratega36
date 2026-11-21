'use client';

/**
 * Página del módulo WhatsApp (lado tenant): el usuario arma su flujo en el
 * editor React Flow y lo GUARDA/PUBLICA en Postgres (fase D). El webhook ejecuta
 * el flujo PUBLICADO. El nodo de IA (`ai`) solo aparece si el plan incluye
 * `whatsapp_ai`.
 */

import * as React from 'react';
import dynamic from 'next/dynamic';
import { Workflow, ShieldAlert, Save, Loader2, Rocket } from 'lucide-react';
import { useAuth } from '@/firebase';
import { getImpersonatedTenantId } from '@/firebase/tenant-db';
import { usePermissions } from '@/hooks/usePermissions';
import { useAllowedModules } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { emptyFlow, validateFlow, type WaFlowGraph } from '@/lib/wa-flow-schema';
import { ConnectionPanel } from '@/components/whatsapp/connection-panel';
import { KbManager } from '@/components/whatsapp/kb-manager';
import { saveFlowAction, loadFlowAction } from './actions';

// React Flow depende del DOM → sin SSR.
const FlowEditor = dynamic(
  () => import('@/components/whatsapp/flow-editor').then((m) => m.FlowEditor),
  { ssr: false, loading: () => <div className="flex h-[70vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div> }
);

export default function WhatsappFlowPage() {
  const auth = useAuth();
  const { hasPermission } = usePermissions();
  const allowed = useAllowedModules();
  const { toast } = useToast();

  const canView = hasPermission('whatsapp:read');
  const canEdit = hasPermission('whatsapp:create');
  const aiEnabled = allowed === null || allowed.has('whatsapp_ai');

  const [graph, setGraph] = React.useState<WaFlowGraph>(emptyFlow());
  const [flowId, setFlowId] = React.useState<string | null>(null);
  const [name, setName] = React.useState('Flujo principal');
  const [status, setStatus] = React.useState<'draft' | 'published' | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState<null | 'draft' | 'published'>(null);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  // Cargar el flujo guardado del tenant al entrar.
  React.useEffect(() => {
    if (!canView) { setLoading(false); return; }
    let active = true;
    (async () => {
      try {
        const res = await loadFlowAction({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId() });
        if (!active) return;
        if (res.error) {
          toast({ variant: 'destructive', title: 'No se pudo cargar', description: res.error });
        } else if (res.flow) {
          setGraph(res.flow.graph);
          setFlowId(res.flow.id);
          setName(res.flow.name);
          setStatus(res.flow.status);
        }
      } catch (e: any) {
        if (active) toast({ variant: 'destructive', title: 'Error', description: e.message });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView]);

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-10 w-10" />
        <p className="text-lg font-medium">No tienes acceso a WhatsApp</p>
        <p className="text-sm">Falta el permiso <code>whatsapp:read</code> o el módulo en tu plan.</p>
      </div>
    );
  }

  const persist = async (target: 'draft' | 'published') => {
    const r = validateFlow(graph, { aiEnabled });
    if (!r.ok) {
      toast({ variant: 'destructive', title: 'El flujo tiene errores', description: r.errors[0] });
      return;
    }
    setSaving(target);
    try {
      const res = await saveFlowAction({
        idToken: await idToken(),
        impersonatedTenantId: getImpersonatedTenantId(),
        flowId,
        name,
        graph,
        status: target,
      });
      if (res.error) {
        toast({ variant: 'destructive', title: 'No se pudo guardar', description: res.error });
        return;
      }
      if (res.id) setFlowId(res.id);
      setStatus(target);
      toast({
        variant: 'success',
        title: target === 'published' ? 'Flujo publicado' : 'Borrador guardado',
        description: target === 'published'
          ? 'El bot de WhatsApp ya responde con este flujo.'
          : 'Guardado. Publícalo cuando quieras activarlo en WhatsApp.',
      });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight">
            <Workflow className="h-7 w-7" /> Flujo de WhatsApp
            {status && (
              <Badge variant={status === 'published' ? 'default' : 'secondary'}>
                {status === 'published' ? 'Publicado' : 'Borrador'}
              </Badge>
            )}
          </h1>
          <p className="text-muted-foreground">Arma tu automatización arrastrando nodos.{aiEnabled ? ' Incluye nodo de IA (RAG).' : ' (El nodo de IA requiere el plan WhatsApp IA.)'}</p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => persist('draft')} disabled={!!saving || loading}>
              {saving === 'draft' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Guardar borrador
            </Button>
            <Button onClick={() => persist('published')} disabled={!!saving || loading}>
              {saving === 'published' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Rocket className="mr-2 h-4 w-4" />}
              Publicar
            </Button>
          </div>
        )}
      </div>

      <ConnectionPanel canConnect={canEdit} />

      {aiEnabled && <KbManager canEdit={canEdit} />}

      {canEdit && (
        <div className="max-w-sm space-y-1.5">
          <Label htmlFor="flow-name">Nombre del flujo</Label>
          <Input id="flow-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Flujo principal" />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Editor de flujo</CardTitle>
          <CardDescription>Conecta los nodos de arriba (paleta) para definir la conversación. Usa «Validar flujo» antes de publicar.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex h-[70vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : (
            <FlowEditor value={graph} onChange={setGraph} aiEnabled={aiEnabled} readOnly={!canEdit} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
