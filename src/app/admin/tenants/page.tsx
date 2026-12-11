'use client';

import * as React from 'react';
import { collection } from 'firebase/firestore';
import { Loader2, PlusCircle, LogIn, Power, PowerOff, Palette, Trash2, Package, Pencil, Sprout, ShieldCheck, FileCog, Scale } from 'lucide-react';
import { useAuth, useCollection, useDefaultDb, useMemoFirebase } from '@/firebase';
import { setImpersonation } from '@/firebase/tenant-db';
import type { Tenant, Plan, PlatformUser } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { useToast } from '@/hooks/use-toast';
import { useActiveCities } from '@/hooks/use-active-cities';
import { provisionTenant, setTenantStatus, updateTenantBranding, deleteTenant, changeTenantPlan, updateTenant, seedDemoTenant, syncAdminRolePermissions, redeployTenantRules, activateTenantLegal } from './actions';

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  active: 'default',
  provisioning: 'secondary',
  inactive: 'outline',
  failed: 'destructive',
};

// `us-central1` es la región de la base de producción: los tenants nuevos deben
// nacer ahí para no quedar en otra región (la ubicación es INMUTABLE una vez
// creada la base).
const DEFAULT_LOCATION_ID = 'us-central1';

const EMPTY_CREATE = {
  displayName: '', companyName: '', city: '', country: 'CO', plan: '', billingCycle: 'monthly',
  paymentMethod: 'efectivo', locationId: DEFAULT_LOCATION_ID,
  supportLevel: 'primario', resellerUid: '',
  representativeFullName: '', representativeIdType: 'CC', representativeIdNumber: '',
  representativePhone: '', representativeEmail: '',
  adminEmail: '', adminPassword: '', adminFullName: '',
};

export default function TenantsPage() {
  const auth = useAuth();
  const defaultDb = useDefaultDb();
  const { toast } = useToast();

  const tenantsRef = useMemoFirebase(() => collection(defaultDb, 'tenants'), [defaultDb]);
  const { data: tenants, isLoading } = useCollection<Tenant>(tenantsRef);

  const plansRef = useMemoFirebase(() => collection(defaultDb, 'plans'), [defaultDb]);
  const { data: plans } = useCollection<Plan>(plansRef);

  // Operadores reseller (para el soporte terciario): se eligen de los usuarios
  // de plataforma cuyo tipo es 'reseller' y están activos.
  const platformUsersRef = useMemoFirebase(() => collection(defaultDb, 'platformUsers'), [defaultDb]);
  const { data: platformUsers } = useCollection<PlatformUser>(platformUsersRef);
  const resellers = (platformUsers || []).filter((u) => u.userType === 'reseller' && u.status !== 'inactivo');

  // Municipios disponibles (activos) para el selector de ciudad.
  const { names: cityNames } = useActiveCities();

  const [createOpen, setCreateOpen] = React.useState(false);
  const [form, setForm] = React.useState({ ...EMPTY_CREATE });
  const [submitting, setSubmitting] = React.useState(false);

  const [brandingTenant, setBrandingTenant] = React.useState<Tenant | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Tenant | null>(null);
  const [confirmText, setConfirmText] = React.useState('');
  const [deleting, setDeleting] = React.useState(false);
  const [planTarget, setPlanTarget] = React.useState<Tenant | null>(null);
  const [selectedPlan, setSelectedPlan] = React.useState('');
  const [changingPlan, setChangingPlan] = React.useState(false);
  const [editTarget, setEditTarget] = React.useState<Tenant | null>(null);
  const [editForm, setEditForm] = React.useState({ displayName: '', companyName: '', city: '' });
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [seedTarget, setSeedTarget] = React.useState<Tenant | null>(null);
  const [seedVoters, setSeedVoters] = React.useState('200');
  const [seedWipe, setSeedWipe] = React.useState(false);
  const [seeding, setSeeding] = React.useState(false);
  const [legalTarget, setLegalTarget] = React.useState<Tenant | null>(null);
  const [legalCountry, setLegalCountry] = React.useState('CO');
  const [activatingLegal, setActivatingLegal] = React.useState(false);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  const handleCreate = async () => {
    setSubmitting(true);
    try {
      const res = await provisionTenant({ idToken: await idToken(), ...form, country: form.country as any, plan: form.plan as any, billingCycle: form.billingCycle as any, paymentMethod: form.paymentMethod as any, supportLevel: form.supportLevel as any });
      if (res.success) {
        toast({ title: 'Tenant creado', description: `Aprovisionado "${res.tenantId}".` });
        setCreateOpen(false);
        setForm({ ...EMPTY_CREATE });
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSubmitting(false);
    }
  };

  const toggleStatus = async (t: Tenant) => {
    const next = t.status === 'active' ? 'inactive' : 'active';
    const res = await setTenantStatus({ idToken: await idToken(), tenantId: t.id, status: next });
    if (res.success) toast({ title: `Tenant ${next === 'active' ? 'activado' : 'desactivado'}` });
    else toast({ variant: 'destructive', title: 'Error', description: res.error });
  };

  const enterTenant = (t: Tenant) => {
    if (t.status !== 'active') {
      toast({ variant: 'destructive', title: 'Tenant no activo', description: 'Solo puedes entrar a tenants activos.' });
      return;
    }
    // Guardamos tenantId + databaseId: el primero viaja a los Server Actions
    // (que resuelven la base desde el registro), el segundo abre la conexión
    // cliente. El nombre es solo para el banner de impersonación.
    setImpersonation({
      tenantId: t.id,
      databaseId: t.databaseId,
      displayName: t.displayName || t.companyName || t.id,
    });
    // Recarga dura: el provider resuelve la conexión una vez por sesión.
    window.location.assign('/');
  };

  const confirmName = deleteTarget
    ? (deleteTarget.displayName || deleteTarget.companyName || deleteTarget.id)
    : '';

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await deleteTenant({ idToken: await idToken(), tenantId: deleteTarget.id });
      if (res.success) {
        toast({ title: 'Tenant eliminado', description: `Se borró "${deleteTarget.id}" y su base de datos.` });
        setDeleteTarget(null);
        setConfirmText('');
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setDeleting(false);
    }
  };

  const openPlan = (t: Tenant) => { setPlanTarget(t); setSelectedPlan(t.plan || ''); };

  const openEdit = (t: Tenant) => {
    setEditTarget(t);
    setEditForm({ displayName: t.displayName || '', companyName: t.companyName || '', city: t.city || '' });
  };
  const handleEdit = async () => {
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      const res = await updateTenant({ idToken: await idToken(), tenantId: editTarget.id, ...editForm });
      if (res.success) { toast({ variant: 'success', title: 'Tenant actualizado' }); setEditTarget(null); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleChangePlan = async () => {
    if (!planTarget || !selectedPlan) return;
    setChangingPlan(true);
    try {
      const res = await changeTenantPlan({ idToken: await idToken(), tenantId: planTarget.id, plan: selectedPlan });
      if (res.success) {
        toast({ title: 'Plan actualizado', description: 'Los módulos del tenant se ajustaron al plan.' });
        setPlanTarget(null);
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setChangingPlan(false);
    }
  };

  const [syncing, setSyncing] = React.useState(false);
  const handleSyncPermissions = async () => {
    setSyncing(true);
    try {
      const res = await syncAdminRolePermissions({ idToken: await idToken() });
      if (res.success) {
        toast({
          title: 'Permisos sincronizados',
          description: `Tenants con roles ajustados a su plan: ${res.updated ?? 0} de ${res.scanned ?? 0}.`,
        });
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSyncing(false);
    }
  };

  const [redeploying, setRedeploying] = React.useState(false);
  const handleRedeployRules = async () => {
    setRedeploying(true);
    try {
      const res = await redeployTenantRules({ idToken: await idToken() });
      if (res.success) {
        toast({
          title: 'Reglas redesplegadas',
          description: `Tenants con reglas actualizadas: ${res.updated ?? 0} de ${res.scanned ?? 0}.`,
        });
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setRedeploying(false);
    }
  };

  const openSeed = (t: Tenant) => { setSeedTarget(t); setSeedVoters('200'); setSeedWipe(false); };
  const handleSeed = async () => {
    if (!seedTarget) return;
    setSeeding(true);
    try {
      const res = await seedDemoTenant({
        idToken: await idToken(),
        tenantId: seedTarget.id,
        voters: Math.max(1, parseInt(seedVoters, 10) || 200),
        wipe: seedWipe,
      });
      if (res.success) {
        toast({ variant: 'success', title: 'Datos demo sembrados', description: res.summary });
        setSeedTarget(null);
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSeeding(false);
    }
  };

  const openLegal = (t: Tenant) => {
    setLegalTarget(t);
    setLegalCountry(t.legal?.country || t.country || 'CO');
  };
  const handleActivateLegal = async () => {
    if (!legalTarget) return;
    setActivatingLegal(true);
    try {
      const res = await activateTenantLegal({ idToken: await idToken(), tenantId: legalTarget.id, country: legalCountry as any });
      if (res.success) {
        toast({ variant: 'success', title: 'Legal activado', description: 'El tenant ya muestra sus documentos; el admin debe aceptarlos en su primer ingreso.' });
        setLegalTarget(null);
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setActivatingLegal(false);
    }
  };

  const isDemoTenant = (t: Tenant | null) => !!t && t.id.toLowerCase().includes('demo');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Tenants</h1>
          <p className="text-muted-foreground">Gestiona las organizaciones de la plataforma.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleSyncPermissions} disabled={syncing}
            title="Re-alinea los roles de cada tenant con los módulos de su plan: el Admin recibe todos los permisos del plan (incl. Comunicación) y los demás roles se podan a los módulos vigentes. Idempotente.">
            {syncing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
            Sincronizar permisos
          </Button>
          <Button variant="outline" onClick={handleRedeployRules} disabled={redeploying}
            title="Re-despliega la plantilla de reglas Firestore a cada tenant. Necesario al añadir colecciones nuevas (p. ej. el módulo Caseo) para que Firestore deje de denegarlas en tenants ya creados. Idempotente.">
            {redeploying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCog className="mr-2 h-4 w-4" />}
            Redesplegar reglas
          </Button>
          <Button onClick={() => setCreateOpen(true)}>
            <PlusCircle className="mr-2 h-4 w-4" /> Crear tenant
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Organizaciones</CardTitle>
          <CardDescription>Cada tenant tiene su propia base de datos aislada.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nombre</TableHead>
                  <TableHead>Ciudad</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Base de datos</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Legal</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(tenants || []).map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.displayName || t.companyName || t.id}</TableCell>
                    <TableCell className="text-sm">{t.city || <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="capitalize">{t.plan}</TableCell>
                    <TableCell className="font-mono text-xs">{t.databaseId}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[t.status] || 'outline'} className="capitalize">{t.status}</Badge>
                    </TableCell>
                    <TableCell>
                      {t.legal?.acceptedVersion && t.legal.acceptedVersion === t.legal.requiredVersion ? (
                        <Badge variant="default" title={`Aceptado por ${t.legal.acceptedByName || '—'}${t.legal.acceptedAt ? ' · ' + t.legal.acceptedAt.slice(0, 10) : ''}`}>Aceptado</Badge>
                      ) : t.legal?.requiredVersion ? (
                        <Badge variant="outline" className="text-amber-600 border-amber-300">Pendiente</Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right space-x-1">
                      <Button variant="ghost" size="icon" title="Editar tenant" onClick={() => openEdit(t)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" title="Cambiar plan" onClick={() => openPlan(t)}>
                        <Package className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" title="Activar / configurar legal" onClick={() => openLegal(t)}>
                        <Scale className="h-4 w-4" />
                      </Button>
                      {isDemoTenant(t) && (
                        <Button variant="ghost" size="icon" title="Sembrar datos demo" onClick={() => openSeed(t)} disabled={t.status !== 'active'}>
                          <Sprout className="h-4 w-4" />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" title="Branding" onClick={() => setBrandingTenant(t)}>
                        <Palette className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" title={t.status === 'active' ? 'Desactivar' : 'Activar'} onClick={() => toggleStatus(t)} disabled={t.status === 'provisioning'}>
                        {t.status === 'active' ? <PowerOff className="h-4 w-4" /> : <Power className="h-4 w-4" />}
                      </Button>
                      <Button variant="ghost" size="icon" title="Entrar al tenant" onClick={() => enterTenant(t)} disabled={t.status !== 'active'}>
                        <LogIn className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Eliminar tenant"
                        className="text-destructive hover:text-destructive"
                        onClick={() => { setDeleteTarget(t); setConfirmText(''); }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {(!tenants || tenants.length === 0) && (
                  <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8">Aún no hay tenants.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Activar / configurar legal (tenants existentes) */}
      <Dialog open={!!legalTarget} onOpenChange={(o) => !o && setLegalTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Activar configuración legal</DialogTitle>
            <DialogDescription>
              Siembra los documentos legales de <strong>{legalTarget?.displayName || legalTarget?.companyName || legalTarget?.id}</strong> según su país. El administrador del tenant deberá aceptarlos en su primer ingreso.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>País</Label>
              <Select value={legalCountry} onValueChange={setLegalCountry}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="CO">Colombia</SelectItem>
                  <SelectItem value="MX">México</SelectItem>
                  <SelectItem value="AR">Argentina</SelectItem>
                  <SelectItem value="SV">El Salvador</SelectItem>
                  <SelectItem value="GT">Guatemala</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <p className="rounded-md border border-dashed bg-muted/20 p-3 text-xs text-muted-foreground">
              Si cambias el país de un tenant que ya había aceptado, la aceptación se invalida (los documentos aplicables cambian) y deberá aceptarse de nuevo.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLegalTarget(null)} disabled={activatingLegal}>Cancelar</Button>
            <Button onClick={handleActivateLegal} disabled={activatingLegal}>
              {activatingLegal && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Activar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create tenant */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Crear tenant</DialogTitle>
            <DialogDescription>Se creará una base de datos dedicada y un usuario administrador. Puede tardar unos minutos.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label>Nombre visible</Label>
              <Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Empresa</Label>
              <Input value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Ciudad</Label>
              <Select value={form.city} onValueChange={(v) => setForm({ ...form, city: v })}>
                <SelectTrigger><SelectValue placeholder="Selecciona la ciudad" /></SelectTrigger>
                <SelectContent>
                  {cityNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>País</Label>
              <Select value={form.country} onValueChange={(v) => setForm({ ...form, country: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="CO">Colombia</SelectItem>
                  <SelectItem value="MX">México</SelectItem>
                  <SelectItem value="AR">Argentina</SelectItem>
                  <SelectItem value="SV">El Salvador</SelectItem>
                  <SelectItem value="GT">Guatemala</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Define los documentos legales que el admin deberá aceptar.</p>
            </div>
            <div className="space-y-1">
              <Label>Plan</Label>
              <Select value={form.plan} onValueChange={(v) => setForm({ ...form, plan: v })}>
                <SelectTrigger><SelectValue placeholder="Selecciona un plan" /></SelectTrigger>
                <SelectContent>
                  {(plans || []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {(!plans || plans.length === 0) && (
                <p className="text-xs text-muted-foreground">No hay planes. Créalos primero en «Planes».</p>
              )}
            </div>
            <div className="space-y-1">
              <Label>Ciclo de facturación</Label>
              <Select value={form.billingCycle} onValueChange={(v) => setForm({ ...form, billingCycle: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">Mensual</SelectItem>
                  <SelectItem value="semiannual">Semestral</SelectItem>
                  <SelectItem value="annual">Anual</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2 rounded-lg border bg-muted/30 p-3">
              <label className="flex items-start gap-3 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={form.paymentMethod === 'wompi'}
                  onCheckedChange={(v) => setForm({ ...form, paymentMethod: v === true ? 'wompi' : 'efectivo' })}
                />
                <span>
                  <span className="font-medium">Cobrar por pasarela digital (WOMPI)</span>
                  <span className="block text-xs text-muted-foreground">
                    Por defecto el cobro es en <strong>efectivo</strong> (registro manual). Actívalo para cobrar por la pasarela WOMPI. Podrás cambiarlo luego en «Pasarela de pago».
                  </span>
                </span>
              </label>
            </div>
            <div className="col-span-2 grid grid-cols-2 gap-4 rounded-lg border bg-muted/30 p-3">
              <div className="space-y-1">
                <Label>Soporte</Label>
                <Select value={form.supportLevel} onValueChange={(v) => setForm({ ...form, supportLevel: v, resellerUid: v === 'primario' ? '' : form.resellerUid })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="primario">Atención directa de AXCYS (primer nivel)</SelectItem>
                    <SelectItem value="terciario">Comercializador autorizado (primer nivel)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.supportLevel === 'terciario' && (
                <div className="space-y-1">
                  <Label>Comercializador autorizado</Label>
                  <Select value={form.resellerUid || undefined} onValueChange={(v) => setForm({ ...form, resellerUid: v })}>
                    <SelectTrigger><SelectValue placeholder="Selecciona el comercializador" /></SelectTrigger>
                    <SelectContent>
                      {resellers.map((r) => <SelectItem key={r.id} value={r.id}>{r.firstName} {r.lastName}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {resellers.length === 0 && (
                    <p className="text-xs text-amber-600 dark:text-amber-400">No hay operadores tipo «comercializador». Créalos en «Usuarios de plataforma».</p>
                  )}
                </div>
              )}
              <p className="col-span-2 text-xs text-muted-foreground">
                El contacto de soporte sale de los usuarios de plataforma: AXCYS (atención directa) o el comercializador autorizado elegido.
              </p>
            </div>
            <div className="space-y-1">
              <Label>Región de datos (nube)</Label>
              <Input value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} placeholder={DEFAULT_LOCATION_ID} />
            </div>

            <div className="col-span-2 mt-2 border-t pt-3">
              <p className="text-sm font-semibold">Representante legal del cliente</p>
              <p className="text-xs text-muted-foreground">Acepta los documentos legales en nombre de la organización.</p>
            </div>
            <div className="space-y-1 col-span-2">
              <Label>Nombre completo</Label>
              <Input value={form.representativeFullName} onChange={(e) => setForm({ ...form, representativeFullName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Tipo de documento</Label>
              <Select value={form.representativeIdType} onValueChange={(v) => setForm({ ...form, representativeIdType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="CC">Cédula de ciudadanía</SelectItem>
                  <SelectItem value="CE">Cédula de extranjería</SelectItem>
                  <SelectItem value="DNI">DNI</SelectItem>
                  <SelectItem value="PAS">Pasaporte</SelectItem>
                  <SelectItem value="OTRO">Otro</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Número de documento</Label>
              <Input value={form.representativeIdNumber} onChange={(e) => setForm({ ...form, representativeIdNumber: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Teléfono de contacto</Label>
              <Input value={form.representativePhone} onChange={(e) => setForm({ ...form, representativePhone: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Correo electrónico</Label>
              <Input type="email" value={form.representativeEmail} onChange={(e) => setForm({ ...form, representativeEmail: e.target.value })} />
            </div>

            <div className="col-span-2 mt-2 border-t pt-3">
              <p className="text-sm font-semibold">Usuario administrador del tenant</p>
            </div>
            <div className="space-y-1">
              <Label>Admin: nombre completo</Label>
              <Input value={form.adminFullName} onChange={(e) => setForm({ ...form, adminFullName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Admin: email</Label>
              <Input type="email" value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} />
            </div>
            <div className="space-y-1 col-span-2">
              <Label>Admin: contraseña inicial</Label>
              <Input type="password" value={form.adminPassword} onChange={(e) => setForm({ ...form, adminPassword: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={submitting}>Cancelar</Button>
            <Button onClick={handleCreate} disabled={submitting || !form.plan || form.displayName.trim().length < 2 || (form.supportLevel === 'terciario' && !form.resellerUid)}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Crear
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Branding */}
      <BrandingDialog
        tenant={brandingTenant}
        onClose={() => setBrandingTenant(null)}
        getIdToken={idToken}
      />

      {/* Editar tenant */}
      <Dialog open={!!editTarget} onOpenChange={(o) => { if (!o) setEditTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar tenant</DialogTitle>
            <DialogDescription>
              {editTarget?.displayName} <span className="font-mono text-xs">({editTarget?.id})</span> · plan/base no editables.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Nombre visible</Label>
              <Input value={editForm.displayName} onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Empresa</Label>
              <Input value={editForm.companyName} onChange={(e) => setEditForm({ ...editForm, companyName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Ciudad</Label>
              <Select value={editForm.city || undefined} onValueChange={(v) => setEditForm({ ...editForm, city: v })}>
                <SelectTrigger><SelectValue placeholder="Selecciona la ciudad" /></SelectTrigger>
                <SelectContent>
                  {cityNames.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">La ciudad ubica al tenant en el mapa de Estadísticas.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)} disabled={savingEdit}>Cancelar</Button>
            <Button onClick={handleEdit} disabled={savingEdit}>{savingEdit && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Guardar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cambiar plan */}
      <Dialog open={!!planTarget} onOpenChange={(o) => { if (!o) setPlanTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cambiar plan — {planTarget?.displayName}</DialogTitle>
            <DialogDescription>Los módulos habilitados del tenant se ajustarán al plan seleccionado.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label>Plan</Label>
            <Select value={selectedPlan} onValueChange={setSelectedPlan}>
              <SelectTrigger><SelectValue placeholder="Selecciona un plan" /></SelectTrigger>
              <SelectContent>
                {(plans || []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {(!plans || plans.length === 0) && (
              <p className="text-xs text-muted-foreground">No hay planes. Créalos primero en «Planes».</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPlanTarget(null)} disabled={changingPlan}>Cancelar</Button>
            <Button onClick={handleChangePlan} disabled={changingPlan || !selectedPlan}>
              {changingPlan && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sembrar datos demo */}
      <Dialog open={!!seedTarget} onOpenChange={(o) => { if (!o) setSeedTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sembrar datos demo — {seedTarget?.displayName}</DialogTitle>
            <DialogDescription>
              Agrega datos ficticios (equipo, campañas, votantes con geo, tareas, llamadas, formularios, SMS, escucha social, estrategia IA) a la base del tenant. Aditivo e idempotente (IDs demo-*).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label>Votantes a generar</Label>
              <Input type="number" min={1} max={2000} value={seedVoters} onChange={(e) => setSeedVoters(e.target.value)} placeholder="200" />
              <p className="text-xs text-muted-foreground">Se dispersan en el mapa (Bogotá, Medellín, Cali, Barranquilla…). Máx. 2000.</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={seedWipe} onCheckedChange={(v) => setSeedWipe(v === true)} disabled={!isDemoTenant(seedTarget)} />
              <span>Borrar datos de negocio previos antes de sembrar</span>
            </label>
            {!isDemoTenant(seedTarget) && (
              <p className="text-xs text-amber-600 dark:text-amber-400">El borrado solo se permite en tenants cuyo id contenga «demo» (este no lo es), para no vaciar un cliente real.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSeedTarget(null)} disabled={seeding}>Cancelar</Button>
            <Button onClick={handleSeed} disabled={seeding}>
              {seeding && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Sembrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Eliminar tenant (DESTRUCTIVO) */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) { setDeleteTarget(null); setConfirmText(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Eliminar tenant</DialogTitle>
            <DialogDescription>
              Acción <strong>IRREVERSIBLE</strong>. Se borrará la base de datos{' '}
              <span className="font-mono">{deleteTarget?.databaseId}</span> con TODOS sus datos
              (votantes, campañas, usuarios…), el usuario administrador y el registro del tenant.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>
              Escribe <span className="font-semibold">{confirmName}</span> para confirmar
            </Label>
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={confirmName}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDeleteTarget(null); setConfirmText(''); }} disabled={deleting}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting || confirmText !== confirmName}>
              {deleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Eliminar definitivamente
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BrandingDialog({
  tenant, onClose, getIdToken,
}: { tenant: Tenant | null; onClose: () => void; getIdToken: () => Promise<string> }) {
  const { toast } = useToast();
  // La imagen de login NO es por tenant: es global (se edita en /admin/branding).
  // Aqui solo el logo interno del tenant y su color de marca.
  const [b, setB] = React.useState({ logoUrl: '', primaryColor: '' });
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (tenant) {
      setB({
        logoUrl: tenant.branding?.logoUrl || '',
        primaryColor: tenant.branding?.primaryColor || '',
      });
    }
  }, [tenant]);

  const save = async () => {
    if (!tenant) return;
    setSaving(true);
    try {
      const res = await updateTenantBranding({ idToken: await getIdToken(), tenantId: tenant.id, branding: b });
      if (res.success) { toast({ title: 'Branding actualizado' }); onClose(); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!tenant} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Branding — {tenant?.displayName}</DialogTitle>
          <DialogDescription>Logo interno y color de marca del tenant. La imagen del login es global y se edita en «Marca del login».</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1"><Label>Logo URL</Label><Input value={b.logoUrl} onChange={(e) => setB({ ...b, logoUrl: e.target.value })} /></div>
          <div className="space-y-1"><Label>Color primario</Label><Input value={b.primaryColor} onChange={(e) => setB({ ...b, primaryColor: e.target.value })} placeholder="#1d4ed8" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
