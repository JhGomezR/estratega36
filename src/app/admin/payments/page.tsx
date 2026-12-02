'use client';

import * as React from 'react';
import { collection } from 'firebase/firestore';
import { Loader2, ShieldAlert, CreditCard, Banknote, CheckCircle2, PlugZap, KeyRound, Link2, Copy, ExternalLink } from 'lucide-react';
import { useAuth, useCollection, useDefaultDb, useMemoFirebase } from '@/firebase';
import { usePlatformPermissions } from '@/hooks/usePlatformPermissions';
import { usePagedSearch } from '@/hooks/use-paged-search';
import { TableSearch, TablePagination } from '@/components/table-tools';
import { formatDate } from '@/lib/tz';
import type { Tenant } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { getWompiAdmin, saveWompiConfig, testWompiConnection, setTenantPaymentMethod, createTenantPaymentLink, type WompiAdminView } from './actions';

type WompiEnvironment = 'sandbox' | 'production';

export default function PaymentsPage() {
  const auth = useAuth();
  const defaultDb = useDefaultDb();
  const { toast } = useToast();
  const { hasPlatformPermission } = usePlatformPermissions();
  const canView = hasPlatformPermission('payments:read');
  const canEdit = hasPlatformPermission('payments:update');

  const tenantsRef = useMemoFirebase(() => collection(defaultDb, 'tenants'), [defaultDb]);
  const { data: tenants, isLoading: tenantsLoading } = useCollection<Tenant>(tenantsRef);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  // --- Configuración global WOMPI -------------------------------------------
  const [view, setView] = React.useState<WompiAdminView | null>(null);
  const [loadingCfg, setLoadingCfg] = React.useState(true);
  const [environment, setEnvironment] = React.useState<WompiEnvironment>('sandbox');
  const [publicKey, setPublicKey] = React.useState('');
  const [privateKey, setPrivateKey] = React.useState('');
  const [eventsSecret, setEventsSecret] = React.useState('');
  const [integritySecret, setIntegritySecret] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);

  const loadCfg = React.useCallback(async () => {
    if (!canView) { setLoadingCfg(false); return; }
    setLoadingCfg(true);
    try {
      const res = await getWompiAdmin({ idToken: await idToken() });
      if (res.view) {
        setView(res.view);
        setEnvironment(res.view.environment);
        setPublicKey(res.view.publicKey || '');
      }
    } catch { /* noop */ }
    finally { setLoadingCfg(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView]);

  React.useEffect(() => { loadCfg(); }, [loadCfg]);

  const saveCfg = async () => {
    setSaving(true);
    try {
      const res = await saveWompiConfig({
        idToken: await idToken(),
        environment,
        publicKey: publicKey.trim(),
        privateKey: privateKey.trim() || undefined,
        eventsSecret: eventsSecret.trim() || undefined,
        integritySecret: integritySecret.trim() || undefined,
      });
      if (res.success) {
        toast({ variant: 'success', title: 'Pasarela guardada' });
        setPrivateKey(''); setEventsSecret(''); setIntegritySecret('');
        loadCfg();
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    finally { setSaving(false); }
  };

  const testCfg = async () => {
    setTesting(true);
    try {
      const res = await testWompiConnection({ idToken: await idToken() });
      if (res.ok) {
        toast({ variant: 'success', title: 'Conexión correcta', description: res.merchant?.name ? `Comercio: ${res.merchant.name}` : undefined });
        loadCfg();
      } else {
        toast({ variant: 'destructive', title: 'No se pudo conectar', description: res.error });
      }
    } catch (e: any) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    finally { setTesting(false); }
  };

  // --- Método de cobro por tenant -------------------------------------------
  const rows = React.useMemo(
    () => [...(tenants || [])].sort((a, b) => (a.displayName || '').localeCompare(b.displayName || '')),
    [tenants]
  );
  const paged = usePagedSearch(rows, (t) => `${t.displayName} ${t.id} ${t.paymentMethod || 'efectivo'}`, 10);
  const [switching, setSwitching] = React.useState<string | null>(null);

  const toggleMethod = async (t: Tenant, toWompi: boolean) => {
    setSwitching(t.id);
    try {
      const res = await setTenantPaymentMethod({ idToken: await idToken(), tenantId: t.id, method: toWompi ? 'wompi' : 'efectivo' });
      if (res.success) {
        toast({ variant: 'success', title: 'Método actualizado', description: `${t.displayName}: ${toWompi ? 'Pasarela WOMPI' : 'Efectivo'}.` });
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    finally { setSwitching(null); }
  };

  const [linking, setLinking] = React.useState<string | null>(null);
  const generateLink = async (t: Tenant) => {
    setLinking(t.id);
    try {
      const res = await createTenantPaymentLink({ idToken: await idToken(), tenantId: t.id });
      if (res.success && res.url) {
        toast({ variant: 'success', title: 'Link generado', description: 'El cobro ya tiene su link de pago WOMPI.' });
        copy(res.url);
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    finally { setLinking(null); }
  };

  const copy = (url: string) => {
    try {
      navigator.clipboard?.writeText(url);
      toast({ variant: 'success', title: 'Link copiado', description: 'Pégalo donde lo vayas a enviar.' });
    } catch { /* clipboard no disponible */ }
  };

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-10 w-10" />
        <p className="text-lg font-medium">No tienes acceso a la pasarela de pago</p>
        <p className="text-sm">Tu rol de plataforma no incluye el permiso <code>payments:read</code>.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Pasarela de pago</h1>
        <p className="text-muted-foreground">Configura WOMPI y elige cómo cobra cada tenant: efectivo o pago digital.</p>
      </div>

      {/* Configuración global de WOMPI */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2"><CreditCard className="h-5 w-5" /> Credenciales WOMPI</CardTitle>
              <CardDescription>Cuenta única de la plataforma. Los secretos se guardan cifrados y no se vuelven a mostrar.</CardDescription>
            </div>
            {view?.configured ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600"><CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Configurada</Badge>
            ) : (
              <Badge variant="outline">Sin configurar</Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {loadingCfg ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Entorno</Label>
                  <Select value={environment} onValueChange={(v) => setEnvironment(v as WompiEnvironment)} disabled={!canEdit}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sandbox">Pruebas (sandbox)</SelectItem>
                      <SelectItem value="production">Producción</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Llave pública</Label>
                  <Input value={publicKey} onChange={(e) => setPublicKey(e.target.value)} placeholder="pub_test_… / pub_prod_…" disabled={!canEdit} />
                  <p className="text-xs text-muted-foreground">No es secreta: se usa en el checkout.</p>
                </div>
                <div className="space-y-1">
                  <Label>Llave privada</Label>
                  <Input type="password" value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} placeholder={view?.privateKeyLast4 ? `•••• ${view.privateKeyLast4}` : 'prv_test_… / prv_prod_…'} disabled={!canEdit} autoComplete="off" />
                  <p className="text-xs text-muted-foreground">{view?.privateKeyLast4 ? 'Guardada. Déjala vacía para conservarla.' : 'Secreta: se cifra en reposo.'}</p>
                </div>
                <div className="space-y-1">
                  <Label>Secreto de integridad</Label>
                  <Input type="password" value={integritySecret} onChange={(e) => setIntegritySecret(e.target.value)} placeholder={view?.integritySecretLast4 ? `•••• ${view.integritySecretLast4}` : 'Firma del checkout'} disabled={!canEdit} autoComplete="off" />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label>Secreto de eventos</Label>
                  <Input type="password" value={eventsSecret} onChange={(e) => setEventsSecret(e.target.value)} placeholder={view?.eventsSecretLast4 ? `•••• ${view.eventsSecretLast4}` : 'Firma de webhooks (para confirmación automática)'} disabled={!canEdit} autoComplete="off" />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <KeyRound className="h-3.5 w-3.5" />
                <span>Entorno actual: <strong className="capitalize">{view?.environment || environment}</strong>.</span>
                {view?.verifiedAt && <span>· Última verificación: {formatDate(view.verifiedAt)}.</span>}
              </div>
            </>
          )}
        </CardContent>
        {canEdit && !loadingCfg && (
          <CardFooter className="gap-2">
            <Button onClick={saveCfg} disabled={saving || !publicKey.trim()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Guardar</Button>
            <Button variant="outline" onClick={testCfg} disabled={testing || !view?.publicKey}><PlugZap className="mr-2 h-4 w-4" />{testing ? 'Probando…' : 'Probar conexión'}</Button>
          </CardFooter>
        )}
      </Card>

      {/* Método de cobro por tenant */}
      <Card>
        <CardHeader className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle>Método de cobro por tenant</CardTitle>
            <CardDescription>Por defecto efectivo. Actívalo en WOMPI para cobrar por pasarela digital.</CardDescription>
          </div>
          <TableSearch value={paged.query} onChange={paged.setQuery} placeholder="Buscar tenant…" />
        </CardHeader>
        <CardContent>
          {tenantsLoading ? (
            <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[180px]">Tenant</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>Método actual</TableHead>
                    <TableHead>Cobrar por WOMPI</TableHead>
                    <TableHead className="text-right">Link de pago</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.total === 0 && (
                    <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                      {paged.query ? 'No se encontraron tenants.' : 'Sin tenants.'}
                    </TableCell></TableRow>
                  )}
                  {paged.pageItems.map((t) => {
                    const isWompi = t.paymentMethod === 'wompi';
                    return (
                      <TableRow key={t.id}>
                        <TableCell className="font-medium">{t.displayName || t.id}<div className="font-mono text-xs text-muted-foreground">{t.id}</div></TableCell>
                        <TableCell className="text-sm capitalize">{t.plan || '—'}</TableCell>
                        <TableCell>
                          {isWompi ? (
                            <Badge className="bg-indigo-600 text-white hover:bg-indigo-600"><CreditCard className="mr-1 h-3.5 w-3.5" /> Pasarela WOMPI</Badge>
                          ) : (
                            <Badge variant="secondary"><Banknote className="mr-1 h-3.5 w-3.5" /> Efectivo</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="inline-flex items-center gap-2">
                            {switching === t.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                            <Switch
                              checked={isWompi}
                              onCheckedChange={(v) => toggleMethod(t, v === true)}
                              disabled={!canEdit || switching === t.id}
                              aria-label={`Cobrar a ${t.displayName} por WOMPI`}
                            />
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          {!isWompi ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              {t.wompiPaymentLink && (
                                <>
                                  <Button variant="ghost" size="icon" title="Copiar link" onClick={() => copy(t.wompiPaymentLink!.url)}><Copy className="h-4 w-4" /></Button>
                                  <Button asChild variant="ghost" size="icon" title="Abrir link">
                                    <a href={t.wompiPaymentLink.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /></a>
                                  </Button>
                                </>
                              )}
                              <Button variant="outline" size="sm" onClick={() => generateLink(t)} disabled={!canEdit || linking === t.id}>
                                {linking === t.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />}
                                {t.wompiPaymentLink ? 'Regenerar' : 'Generar'}
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
        {!tenantsLoading && paged.total > 0 && (
          <CardFooter className="block"><TablePagination paged={paged} noun="tenants" /></CardFooter>
        )}
      </Card>
    </div>
  );
}
