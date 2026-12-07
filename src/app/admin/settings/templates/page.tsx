'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Save } from 'lucide-react';
import { useAuth } from '@/firebase';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import {
  NOTIFICATION_TEMPLATE_KEYS,
  TEMPLATE_META,
  type NotificationTemplateKey,
} from '@/lib/notification-templates';
import { getNotificationTemplates, saveNotificationTemplates, type NotificationTemplates } from './actions';

export default function TemplatesPage() {
  const auth = useAuth();
  const { toast } = useToast();

  const [templates, setTemplates] = React.useState<NotificationTemplates | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  React.useEffect(() => {
    (async () => {
      try {
        const res = await getNotificationTemplates({ idToken: await idToken() });
        if (res.templates) setTemplates(res.templates);
        else if (res.error) toast({ variant: 'destructive', title: 'Error', description: res.error });
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = (key: NotificationTemplateKey, field: 'enabled' | 'title' | 'body', value: string | boolean) => {
    setTemplates((prev) => (prev ? { ...prev, [key]: { ...prev[key], [field]: value } } : prev));
  };

  const save = async () => {
    if (!templates) return;
    setSaving(true);
    try {
      const res = await saveNotificationTemplates({ idToken: await idToken(), templates });
      if (res.success) toast({ variant: 'success', title: 'Plantillas guardadas' });
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!templates) return <p className="text-muted-foreground">No se pudieron cargar las plantillas.</p>;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/admin/settings" aria-label="Volver a Configuración"><ArrowLeft className="h-5 w-5" /></Link>
        </Button>
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Plantillas de notificación</h1>
          <p className="text-muted-foreground">
            Mensajes automáticos que recibe cada tenant. Se envían como texto a su bandeja de notificaciones.
          </p>
        </div>
      </div>

      {NOTIFICATION_TEMPLATE_KEYS.map((key) => {
        const meta = TEMPLATE_META[key];
        const tpl = templates[key];
        return (
          <Card key={key}>
            <CardHeader>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <CardTitle>{meta.label}</CardTitle>
                  <CardDescription>{meta.trigger}</CardDescription>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Label htmlFor={`enabled-${key}`} className="text-sm text-muted-foreground">
                    {tpl.enabled ? 'Activa' : 'Inactiva'}
                  </Label>
                  <Switch
                    id={`enabled-${key}`}
                    checked={tpl.enabled}
                    onCheckedChange={(v) => patch(key, 'enabled', v)}
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <Label>Título</Label>
                <Input value={tpl.title} onChange={(e) => patch(key, 'title', e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Mensaje</Label>
                <Textarea rows={4} value={tpl.body} onChange={(e) => patch(key, 'body', e.target.value)} />
              </div>
              <p className="text-xs text-muted-foreground">
                Variables disponibles:{' '}
                {meta.vars.map((v) => (
                  <code key={v} className="mr-1 rounded bg-muted px-1 py-0.5">{`{${v}}`}</code>
                ))}
              </p>
            </CardContent>
          </Card>
        );
      })}

      <div className="flex justify-end">
        <Button onClick={save} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Guardar plantillas
        </Button>
      </div>
    </div>
  );
}
