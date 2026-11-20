'use client';

/**
 * Panel de WhatsApp de PLATAFORMA (Fase F): visión global de las instancias por
 * tenant, su estado de conexión y el consumo del mes. Solo lectura; la conexión
 * del número la hace cada tenant desde su propio panel.
 */

import * as React from 'react';
import { Loader2, RefreshCw, ShieldAlert, MessageCircle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@/firebase';
import { usePlatformPermissions } from '@/hooks/usePlatformPermissions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { adminWhatsappOverview, type AdminWaOverviewRow } from './actions';

export default function AdminWhatsappPage() {
  const auth = useAuth();
  const { toast } = useToast();
  const { hasPlatformPermission } = usePlatformPermissions();
  const canView = hasPlatformPermission('whatsapp:read');

  const [rows, setRows] = React.useState<AdminWaOverviewRow[]>([]);
  const [configured, setConfigured] = React.useState(true);
  const [loading, setLoading] = React.useState(false);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminWhatsappOverview({ idToken: await idToken() });
      if (res.error) toast({ variant: 'destructive', title: 'Error', description: res.error });
      setConfigured(res.configured);
      setRows(res.rows || []);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => { if (canView) load(); }, [canView, load]);

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-10 w-10" />
        <p className="text-lg font-medium">Sin acceso</p>
        <p className="text-sm">Tu rol de plataforma no incluye <code>whatsapp:read</code>.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight"><MessageCircle className="h-7 w-7" /> WhatsApp — plataforma</h1>
          <p className="text-muted-foreground">Instancias por tenant, conexión y consumo del mes.</p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Actualizar
        </Button>
      </div>

      {!configured && (
        <Card className="border-amber-300">
          <CardHeader>
            <CardTitle className="text-base">WhatsApp no está configurado en el servidor</CardTitle>
            <CardDescription>Falta <code>DATABASE_URL</code> (Postgres del módulo). Cuando el stack esté arriba, aquí verás las instancias de los tenants.</CardDescription>
          </CardHeader>
        </Card>
      )}

      {configured && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Instancias ({rows.length})</CardTitle>
            <CardDescription>El emparejamiento del número lo hace cada tenant desde su panel de WhatsApp.</CardDescription>
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Aún no hay tenants con WhatsApp aprovisionado.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tenant</TableHead>
                    <TableHead>Instancia</TableHead>
                    <TableHead>Número</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Enviados (mes)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.tenantId}>
                      <TableCell className="font-medium">{r.tenantName}</TableCell>
                      <TableCell className="font-mono text-xs">{r.instance}</TableCell>
                      <TableCell>{r.number || '—'}</TableCell>
                      <TableCell>
                        {r.connected
                          ? <Badge className="bg-emerald-600 hover:bg-emerald-600"><CheckCircle2 className="mr-1 h-3 w-3" /> Conectado</Badge>
                          : <Badge variant="secondary">Desconectado</Badge>}
                      </TableCell>
                      <TableCell className="text-right">{r.sentThisMonth}{r.limit > 0 ? ` / ${r.limit}` : ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
