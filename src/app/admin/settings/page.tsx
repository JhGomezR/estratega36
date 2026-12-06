'use client';

import * as React from 'react';
import { Loader2, Save } from 'lucide-react';
import { useAuth } from '@/firebase';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { getBillingConfig, saveBillingConfig, type BillingConfig } from './actions';

const FREQ_LABEL: Record<BillingConfig['frequency'], string> = {
  daily: 'Diaria (3:00)',
  weekly: 'Semanal (lunes 3:00)',
  monthly: 'Mensual (día 1, 3:00)',
};

export default function SettingsPage() {
  const auth = useAuth();
  const { toast } = useToast();

  const [config, setConfig] = React.useState<BillingConfig | null>(null);
  const [daysText, setDaysText] = React.useState('');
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
        const res = await getBillingConfig({ idToken: await idToken() });
        if (res.config) {
          setConfig(res.config);
          setDaysText(res.config.notifyDaysBefore.join(', '));
        }
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const notifyDaysBefore = daysText.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n >= 0);
      const next = { ...config, notifyDaysBefore };
      const res = await saveBillingConfig({ idToken: await idToken(), config: next });
      if (res.success) { toast({ variant: 'success', title: 'Configuración guardada' }); setConfig(next); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!config) return <p className="text-muted-foreground">No se pudo cargar la configuración.</p>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Configuración</h1>
        <p className="text-muted-foreground">Automatización de cobros y tareas programadas de la plataforma.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Facturación automática</CardTitle>
          <CardDescription>Suspensión de morosos y periodos de aviso antes del vencimiento.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <Label>Suspensión automática por impago</Label>
              <p className="text-xs text-muted-foreground">El barrido pasa a inactivo los tenants vencidos.</p>
            </div>
            <Switch checked={config.sweepEnabled} onCheckedChange={(v) => setConfig({ ...config, sweepEnabled: v })} />
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <Label>Recordatorios de pago a los tenants</Label>
              <p className="text-xs text-muted-foreground">Avisa automáticamente a cada tenant cuando se acerca su fecha de pago.</p>
            </div>
            <Switch checked={config.remindersEnabled} onCheckedChange={(v) => setConfig({ ...config, remindersEnabled: v })} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label>Frecuencia del cron</Label>
              <Select value={config.frequency} onValueChange={(v) => setConfig({ ...config, frequency: v as BillingConfig['frequency'] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">{FREQ_LABEL.daily}</SelectItem>
                  <SelectItem value="weekly">{FREQ_LABEL.weekly}</SelectItem>
                  <SelectItem value="monthly">{FREQ_LABEL.monthly}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Para el "1 día antes" el cron debe correr a diario.</p>
            </div>
            <div className="space-y-1">
              <Label>Avisar días antes del vencimiento</Label>
              <Input value={daysText} onChange={(e) => setDaysText(e.target.value)} placeholder="10, 5, 3, 1" />
              <p className="text-xs text-muted-foreground">Umbrales de aviso, separados por coma.</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Plantilla del recordatorio</CardTitle>
          <CardDescription>
            Mensaje que recibe el tenant. Variables disponibles:{' '}
            <code className="text-xs">{'{dias}'}</code> <code className="text-xs">{'{fecha}'}</code>{' '}
            <code className="text-xs">{'{monto}'}</code> <code className="text-xs">{'{moneda}'}</code>{' '}
            <code className="text-xs">{'{plan}'}</code> <code className="text-xs">{'{tenant}'}</code>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label>Título</Label>
            <Input
              value={config.reminderTitle}
              onChange={(e) => setConfig({ ...config, reminderTitle: e.target.value })}
              placeholder="Recordatorio de pago: faltan {dias} día(s)"
            />
          </div>
          <div className="space-y-1">
            <Label>Mensaje</Label>
            <Textarea
              rows={4}
              value={config.reminderBody}
              onChange={(e) => setConfig({ ...config, reminderBody: e.target.value })}
              placeholder="Tu plan {plan} vence el {fecha}. Realiza el pago de {monto} {moneda}..."
            />
          </div>
        </CardContent>
        <CardFooter>
          <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Guardar</Button>
        </CardFooter>
      </Card>
    </div>
  );
}
