'use client';

import * as React from 'react';
import { Loader2, RefreshCw, Save, PlugZap, ShieldAlert, MessageSquare } from 'lucide-react';
import { useAuth } from '@/firebase';
import { usePlatformPermissions } from '@/hooks/usePlatformPermissions';
import { formatDateTime } from '@/lib/tz';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import {
  getMessagingAdmin, saveMessagingConfig, testMessagingConnection, getUsageByTenant,
  type MessagingAdminView, type TenantUsageRow,
} from './actions';

export default function AdminMessagingPage() {
  const auth = useAuth();
  const { toast } = useToast();
  const { hasPlatformPermission } = usePlatformPermissions();
  const canView = hasPlatformPermission('messaging:read');
  const canEdit = hasPlatformPermission('messaging:update');

  const [view, setView] = React.useState<MessagingAdminView | null>(null);
  const [usage, setUsage] = React.useState<TenantUsageRow[]>([]);
  const [month, setMonth] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);

  const [apiKey, setApiKey] = React.useState('');
  const [sender, setSender] = React.useState('');
  const [country, setCountry] = React.useState('CO');
  const [radius, setRadius] = React.useState('5');

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const t = await idToken();
      const [cfg, use] = await Promise.all([getMessagingAdmin({ idToken: t }), getUsageByTenant({ idToken: t })]);
      if (cfg.error) toast({ variant: 'destructive', title: 'Error', description: cfg.error });
      else if (cfg.view) {
        setView(cfg.view);
        setSender(cfg.view.sender || '');
        setCountry(cfg.view.defaultCountry || 'CO');
        setRadius(cfg.view.geofenceRadiusKm != null ? String(cfg.view.geofenceRadiusKm) : '5');
      }
      if (use.rows) { setUsage(use.rows); setMonth(use.month || ''); }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally { setLoading(false); }
  }, [toast]);

  React.useEffect(() => { if (canView) load(); }, [canView, load]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await saveMessagingConfig({
        idToken: await idToken(),
        apiKey: apiKey.trim() || undefined,
        sender,
        defaultCountry: country,
        geofenceRadiusKm: Math.max(0, parseFloat(radius) || 0),
      });
      if (res.success) { toast({ variant: 'success', title: 'Configuración guardada' }); setApiKey(''); await load(); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally { setSaving(false); }
  };

  const test = async () => {
    setTesting(true);
    try {
      const res = await testMessagingConnection({ idToken: await idToken() });
      if (res.ok) { toast({ variant: 'success', title: 'Conexión correcta', description: `Saldo: ${res.balance?.balance} ${res.balance?.currency}` }); await load(); }
      else toast({ variant: 'destructive', title: 'Sin conexión', description: res.error });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally { setTesting(false); }
  };

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-10 w-10" />
        <p className="text-lg font-medium">No tienes acceso a Mensajería</p>
        <p className="text-sm">Falta el permiso <code>messaging:read</code>.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight"><MessageSquare className="h-7 w-7" /> Mensajería</h1>
          <p className="text-muted-foreground">Integración SMS (Inalambria) y consumo por tenant.</p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Actualizar
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Configuración */}
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Integración Inalambria</CardTitle><CardDescription>La API key se guarda cifrada. Cuenta única de plataforma.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">Estado:</span>
              {view?.configured
                ? <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Configurada ····{view.apiKeyLast4}</Badge>
                : <Badge variant="destructive">Sin configurar</Badge>}
              {view?.verifiedAt && <span className="text-xs text-muted-foreground">Verificada: {formatDateTime(view.verifiedAt)}</span>}
            </div>

            <div className="space-y-1">
              <Label>API key de Inalambria {view?.configured && <span className="text-xs text-muted-foreground">(deja vacío para conservar la actual)</span>}</Label>
              <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={view?.configured ? '····' + (view.apiKeyLast4 || '') : 'sk_live_…'} disabled={!canEdit} autoComplete="off" />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Remitente</Label>
                <Input value={sender} onChange={(e) => setSender(e.target.value)} placeholder="Opcional" disabled={!canEdit} />
              </div>
              <div className="space-y-1">
                <Label>País</Label>
                <Input value={country} onChange={(e) => setCountry(e.target.value.toUpperCase())} maxLength={2} disabled={!canEdit} />
              </div>
              <div className="space-y-1">
                <Label>Radio geocerca (km)</Label>
                <Input type="number" min={0} step="0.5" value={radius} onChange={(e) => setRadius(e.target.value)} disabled={!canEdit} />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={save} disabled={!canEdit || saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Guardar
              </Button>
              <Button variant="outline" onClick={test} disabled={!canEdit || testing || !view?.configured}>
                {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlugZap className="mr-2 h-4 w-4" />} Probar conexión
              </Button>
            </div>
            {!canEdit && <p className="text-xs text-muted-foreground">Tu rol permite ver pero no editar (<code>messaging:update</code>).</p>}
          </CardContent>
        </Card>

        {/* Saldo global */}
        <Card>
          <CardHeader><CardTitle>Saldo (global)</CardTitle><CardDescription>Cuenta de plataforma en Inalambria.</CardDescription></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {!view?.configured ? (
              <p className="text-muted-foreground">Configura la integración para ver el saldo.</p>
            ) : view.balanceError ? (
              <p className="text-destructive">{view.balanceError}</p>
            ) : view.balance ? (
              <>
                <div className="text-3xl font-bold">{view.balance.balance.toLocaleString('es-CO')} <span className="text-base font-normal text-muted-foreground">{view.balance.currency}</span></div>
                <p className="text-muted-foreground">≈ {view.balance.estimatedMessages.toLocaleString('es-CO')} mensajes</p>
              </>
            ) : (
              <p className="text-muted-foreground">Sin datos de saldo.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Uso por tenant */}
      <Card>
        <CardHeader><CardTitle>Uso por tenant {month && <span className="text-sm font-normal text-muted-foreground">· {month}</span>}</CardTitle><CardDescription>Mensajes reservados y confirmados del mes, contados por nosotros.</CardDescription></CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tenant</TableHead>
                  <TableHead className="text-center">Cupo/mes</TableHead>
                  <TableHead className="text-center">Reservados</TableHead>
                  <TableHead className="text-center">Enviados</TableHead>
                  <TableHead className="text-center">Disponible</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.length === 0 && (
                  <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">Sin tenants con mensajería.</TableCell></TableRow>
                )}
                {usage.map((r) => (
                  <TableRow key={r.tenantId}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell className="text-center">{r.limit > 0 ? r.limit.toLocaleString('es-CO') : '∞'}</TableCell>
                    <TableCell className="text-center">{r.reserved.toLocaleString('es-CO')}</TableCell>
                    <TableCell className="text-center">{r.sent.toLocaleString('es-CO')}</TableCell>
                    <TableCell className="text-center">{r.limit > 0 ? Math.max(r.limit - r.reserved, 0).toLocaleString('es-CO') : '∞'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
