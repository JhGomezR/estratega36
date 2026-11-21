'use client';

/**
 * Gestor de la BASE DE CONOCIMIENTO (RAG) — Fase E. El tenant sube documentos
 * (texto) que el nodo `ai` usa para responder. Solo se muestra si el plan
 * incluye «WhatsApp IA». No maneja secretos: todo pasa por Server Actions.
 */

import * as React from 'react';
import { Loader2, BookOpen, Plus, Trash2, FileText } from 'lucide-react';
import { useAuth } from '@/firebase';
import { getImpersonatedTenantId } from '@/firebase/tenant-db';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { formatDateTime } from '@/lib/tz';
import { listKbAction, addKbAction, deleteKbAction } from '@/app/messaging/whatsapp/kb-actions';
import type { KbGroup } from '@/lib/wa-store';

export function KbManager({ canEdit }: { canEdit: boolean }) {
  const auth = useAuth();
  const { toast } = useToast();
  const [docs, setDocs] = React.useState<KbGroup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [title, setTitle] = React.useState('');
  const [content, setContent] = React.useState('');
  const [deleting, setDeleting] = React.useState<string | null>(null);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  const load = React.useCallback(async () => {
    try {
      const res = await listKbAction({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId() });
      if (res.error) toast({ variant: 'destructive', title: 'Base de conocimiento', description: res.error });
      else setDocs(res.docs || []);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => { load(); }, [load]);

  const add = async () => {
    if (!content.trim()) {
      toast({ variant: 'destructive', title: 'Falta contenido', description: 'Pega el texto del documento.' });
      return;
    }
    setSaving(true);
    try {
      const res = await addKbAction({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId(), title, content });
      if (res.error) {
        toast({ variant: 'destructive', title: 'No se pudo indexar', description: res.error });
        return;
      }
      toast({ variant: 'success', title: 'Documento indexado', description: `${res.chunks} fragmento(s) listos para el RAG.` });
      setTitle('');
      setContent('');
      setOpen(false);
      await load();
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (groupId: string) => {
    setDeleting(groupId);
    try {
      const res = await deleteKbAction({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId(), groupId });
      if (res.error) toast({ variant: 'destructive', title: 'No se pudo borrar', description: res.error });
      else {
        toast({ title: 'Documento eliminado' });
        await load();
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setDeleting(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><BookOpen className="h-5 w-5" /> Base de conocimiento (IA)</CardTitle>
          <CardDescription>El nodo de IA responde usando estos documentos (RAG). Sube preguntas frecuentes, propuestas, guiones.</CardDescription>
        </div>
        {canEdit && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm"><Plus className="mr-2 h-4 w-4" /> Agregar</Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Agregar documento a la base de conocimiento</DialogTitle>
                <DialogDescription>El texto se trocea y se indexa (embeddings) para que la IA lo use al responder.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="kb-title">Título</Label>
                  <Input id="kb-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej. Preguntas frecuentes" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="kb-content">Contenido</Label>
                  <Textarea id="kb-content" value={content} onChange={(e) => setContent(e.target.value)} placeholder="Pega aquí el texto…" className="min-h-[200px]" />
                  <p className="text-xs text-muted-foreground">{content.length.toLocaleString('es-CO')} caracteres</p>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
                <Button onClick={add} disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />} Indexar
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : docs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Aún no hay documentos. {canEdit ? 'Agrega el primero con «Agregar».' : ''}</p>
        ) : (
          <ul className="divide-y">
            {docs.map((d) => (
              <li key={d.groupId} className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{d.title}</p>
                    <p className="text-xs text-muted-foreground">{formatDateTime(d.createdAt)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{d.chunks} fragmento{d.chunks === 1 ? '' : 's'}</Badge>
                  {canEdit && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="icon" disabled={deleting === d.groupId} title="Eliminar">
                          {deleting === d.groupId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4 text-destructive" />}
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>¿Eliminar «{d.title}»?</AlertDialogTitle>
                          <AlertDialogDescription>Se borrarán sus {d.chunks} fragmento(s) de la base de conocimiento. No se puede deshacer.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancelar</AlertDialogCancel>
                          <AlertDialogAction onClick={() => remove(d.groupId)}>Eliminar</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
