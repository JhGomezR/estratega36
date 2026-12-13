'use client';

import * as React from 'react';
import { Loader2, ShieldAlert, MapPin, DownloadCloud, Plus, Upload, Trash2, ArrowLeft } from 'lucide-react';
import { useAuth } from '@/firebase';
import { usePlatformPermissions } from '@/hooks/usePlatformPermissions';
import { usePagedSearch } from '@/hooks/use-paged-search';
import { TableSearch, TablePagination } from '@/components/table-tools';
import type { LocationCity } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import {
  listCountries, getCountry, createCountry, deleteCountry, importCities, setCountryActive, setCityActive, seedCountry,
  type CountrySummary, type CityInput,
} from './actions';
import { SEEDABLE_COUNTRIES } from '@/lib/country-seeds';

const pick = (o: any, keys: string[]) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return undefined; };

/** Parser tolerante de JSON/CSV → [{name, lat, lng, dept}]. */
function parseCities(text: string, isJson: boolean): CityInput[] {
  const out: CityInput[] = [];
  const toNum = (v: any) => (typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.')));
  if (isJson) {
    const data = JSON.parse(text);
    const arr = Array.isArray(data) ? data : Array.isArray(data.cities) ? data.cities : [];
    for (const r of arr) {
      out.push({
        name: String(pick(r, ['name', 'nombre', 'municipio', 'ciudad', 'city']) ?? '').trim(),
        lat: toNum(pick(r, ['lat', 'latitude', 'latitud'])),
        lng: toNum(pick(r, ['lng', 'lon', 'long', 'longitude', 'longitud'])),
        dept: pick(r, ['dept', 'departamento', 'department', 'state', 'provincia']) as string | undefined,
      });
    }
  } else {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return out;
    const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idx = (names: string[]) => header.findIndex((h) => names.includes(h));
    const iName = idx(['name', 'nombre', 'municipio', 'ciudad', 'city']);
    const iLat = idx(['lat', 'latitude', 'latitud']);
    const iLng = idx(['lng', 'lon', 'long', 'longitude', 'longitud']);
    const iDept = idx(['dept', 'departamento', 'department', 'state', 'provincia']);
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',');
      out.push({
        name: (cols[iName] || '').trim(),
        lat: toNum(cols[iLat]),
        lng: toNum(cols[iLng]),
        dept: iDept >= 0 ? (cols[iDept] || '').trim() : undefined,
      });
    }
  }
  return out.filter((c) => c.name && Number.isFinite(c.lat) && Number.isFinite(c.lng));
}

export default function LocationsPage() {
  const auth = useAuth();
  const { toast } = useToast();
  const { hasPlatformPermission } = usePlatformPermissions();
  const canView = hasPlatformPermission('location:read');

  const [countries, setCountries] = React.useState<CountrySummary[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [selected, setSelected] = React.useState<{ id: string; name: string; active: boolean; cities: LocationCity[] } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [newName, setNewName] = React.useState('');
  const [toDelete, setToDelete] = React.useState<CountrySummary | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  const [addForm, setAddForm] = React.useState({ name: '', dept: '', lat: '', lng: '' });
  const fileRef = React.useRef<HTMLInputElement>(null);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  const loadList = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await listCountries({ idToken: await idToken() });
      setCountries(res.countries);
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => { if (canView) loadList(); }, [canView, loadList]);

  const openCountry = async (id: string) => {
    setBusy(true);
    try {
      const res = await getCountry({ idToken: await idToken(), countryId: id });
      if (res.country) setSelected(res.country);
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } finally { setBusy(false); }
  };

  const doSeed = async (countryId: string, label: string) => {
    setBusy(true);
    try {
      const res = await seedCountry({ idToken: await idToken(), countryId });
      if (res.success) { toast({ variant: 'success', title: `${label} cargado`, description: `${res.count} ubicaciones.` }); loadList(); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } finally { setBusy(false); }
  };

  const doCreate = async () => {
    setBusy(true);
    try {
      const res = await createCountry({ idToken: await idToken(), name: newName });
      if (res.success) { toast({ variant: 'success', title: 'País creado' }); setCreateOpen(false); setNewName(''); loadList(); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } finally { setBusy(false); }
  };

  const doDelete = async () => {
    if (!toDelete) return;
    const res = await deleteCountry({ idToken: await idToken(), countryId: toDelete.id });
    if (res.success) { toast({ title: 'País eliminado' }); loadList(); }
    else toast({ variant: 'destructive', title: 'Error', description: res.error });
    setToDelete(null);
  };

  const onImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selected) return;
    setBusy(true);
    try {
      const text = await file.text();
      const cities = parseCities(text, file.name.toLowerCase().endsWith('.json'));
      if (!cities.length) { toast({ variant: 'destructive', title: 'Archivo vacío o inválido', description: 'Se esperan columnas: name, lat, lng (dept opcional).' }); return; }
      const res = await importCities({ idToken: await idToken(), countryId: selected.id, cities });
      if (res.success) { toast({ variant: 'success', title: 'Importación', description: `${res.added} ciudad(es) agregadas.` }); openCountry(selected.id); loadList(); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } catch (err: any) {
      toast({ variant: 'destructive', title: 'No se pudo leer el archivo', description: err.message });
    } finally { setBusy(false); }
  };

  const doAddCity = async () => {
    if (!selected) return;
    const lat = parseFloat(addForm.lat.replace(',', '.'));
    const lng = parseFloat(addForm.lng.replace(',', '.'));
    if (!addForm.name.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      toast({ variant: 'destructive', title: 'Datos inválidos', description: 'Nombre, latitud y longitud son obligatorios.' });
      return;
    }
    setBusy(true);
    try {
      const res = await importCities({ idToken: await idToken(), countryId: selected.id, cities: [{ name: addForm.name.trim(), dept: addForm.dept.trim() || undefined, lat, lng }] });
      if (res.success) { toast({ variant: 'success', title: 'Ciudad agregada' }); setAddOpen(false); setAddForm({ name: '', dept: '', lat: '', lng: '' }); openCountry(selected.id); loadList(); }
      else toast({ variant: 'destructive', title: 'Error', description: res.error });
    } finally { setBusy(false); }
  };

  const toggleCountry = async (active: boolean) => {
    if (!selected) return;
    setSelected({ ...selected, active, cities: selected.cities.map((c) => ({ ...c, active })) });
    const res = await setCountryActive({ idToken: await idToken(), countryId: selected.id, active });
    if (!res.success) { toast({ variant: 'destructive', title: 'Error', description: res.error }); openCountry(selected.id); }
    loadList();
  };

  const toggleCity = async (label: string, active: boolean) => {
    if (!selected) return;
    setSelected({ ...selected, cities: selected.cities.map((c) => (c.label === label ? { ...c, active } : c)) });
    const res = await setCityActive({ idToken: await idToken(), countryId: selected.id, label, active });
    if (!res.success) { toast({ variant: 'destructive', title: 'Error', description: res.error }); openCountry(selected.id); }
  };

  const paged = usePagedSearch(selected?.cities || [], (c) => `${c.label} ${c.dept}`, 15);

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-10 w-10" />
        <p className="text-lg font-medium">No tienes acceso a ubicaciones</p>
        <p className="text-sm">Tu rol de plataforma no incluye <code>location:read</code>.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Ubicación</h1>
          <p className="text-muted-foreground">Países y ciudades disponibles para asignar a tenants y ver en el mapa.</p>
        </div>
        {!selected && (
          <div className="flex flex-wrap gap-2">
            {SEEDABLE_COUNTRIES.filter((s) => !countries.some((c) => c.id === s.id)).map((s) => (
              <Button key={s.id} variant="outline" onClick={() => doSeed(s.id, s.name)} disabled={busy}>
                <DownloadCloud className="mr-2 h-4 w-4" /> Cargar {s.name}
              </Button>
            ))}
            <Button onClick={() => { setNewName(''); setCreateOpen(true); }}><Plus className="mr-2 h-4 w-4" /> Crear país</Button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin" /></div>
      ) : selected ? (
        <>
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <Button variant="ghost" size="icon" onClick={() => setSelected(null)} title="Volver"><ArrowLeft className="h-4 w-4" /></Button>
                <MapPin className="h-5 w-5 text-primary" />
                <div>
                  <CardTitle>{selected.name}</CardTitle>
                  <CardDescription>{selected.cities.filter((c) => c.active).length} de {selected.cities.length} ciudades activas.</CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input ref={fileRef} type="file" accept=".json,.csv" className="hidden" onChange={onImportFile} />
                <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}><Upload className="mr-2 h-4 w-4" /> Importar</Button>
                <Button variant="outline" onClick={() => { setAddForm({ name: '', dept: '', lat: '', lng: '' }); setAddOpen(true); }}><Plus className="mr-2 h-4 w-4" /> Agregar ciudad</Button>
                <Badge variant={selected.active ? 'secondary' : 'outline'}>{selected.active ? 'Activo' : 'Inactivo'}</Badge>
                <Switch checked={selected.active} onCheckedChange={toggleCountry} disabled={busy} />
              </div>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Importar acepta <code>.json</code> o <code>.csv</code> con columnas <code>name, lat, lng</code> (y <code>dept</code> opcional). Solo las ciudades activas (de países activos) aparecen en el selector de tenant y el mapa.
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div><CardTitle>Ciudades</CardTitle><CardDescription>Activa o desactiva ciudades individuales.</CardDescription></div>
              <TableSearch value={paged.query} onChange={paged.setQuery} placeholder="Buscar ciudad o departamento…" />
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow><TableHead>Ciudad</TableHead><TableHead>Departamento / Región</TableHead><TableHead className="text-right">Activo</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {paged.total === 0 && <TableRow><TableCell colSpan={3} className="py-10 text-center text-muted-foreground">Sin ciudades. Usa «Importar» o «Agregar ciudad».</TableCell></TableRow>}
                  {paged.pageItems.map((c) => (
                    <TableRow key={c.label}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{c.dept || '—'}</TableCell>
                      <TableCell className="text-right"><Switch checked={c.active} onCheckedChange={(v) => toggleCity(c.label, v)} disabled={!selected.active} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
            {paged.total > 0 && <CardFooter className="block"><TablePagination paged={paged} noun="ciudades" /></CardFooter>}
          </Card>
        </>
      ) : (
        <Card>
          <CardHeader><CardTitle>Países</CardTitle><CardDescription>Gestiona los países y sus ciudades.</CardDescription></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow><TableHead>País</TableHead><TableHead>Ciudades</TableHead><TableHead>Estado</TableHead><TableHead className="text-right">Acciones</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {countries.length === 0 && <TableRow><TableCell colSpan={4} className="py-10 text-center text-muted-foreground">Sin países. Crea uno o carga Colombia.</TableCell></TableRow>}
                {countries.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{c.activeCount} / {c.count} activas</TableCell>
                    <TableCell><Badge variant={c.active ? 'secondary' : 'outline'}>{c.active ? 'Activo' : 'Inactivo'}</Badge></TableCell>
                    <TableCell className="text-right space-x-1">
                      <Button variant="outline" size="sm" onClick={() => openCountry(c.id)} disabled={busy}>Gestionar</Button>
                      <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" onClick={() => setToDelete(c)}><Trash2 className="h-4 w-4" /></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Crear país */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Crear país</DialogTitle><DialogDescription>Se crea vacío; luego importa o agrega ciudades.</DialogDescription></DialogHeader>
          <div className="space-y-1">
            <Label>Nombre del país</Label>
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ej: Ecuador" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={busy}>Cancelar</Button>
            <Button onClick={doCreate} disabled={busy || newName.trim().length < 2}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Crear</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Agregar ciudad */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Agregar ciudad</DialogTitle><DialogDescription>{selected?.name}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label>Nombre</Label><Input value={addForm.name} onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} /></div>
            <div className="space-y-1"><Label>Departamento / región (opcional)</Label><Input value={addForm.dept} onChange={(e) => setAddForm({ ...addForm, dept: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>Latitud</Label><Input value={addForm.lat} onChange={(e) => setAddForm({ ...addForm, lat: e.target.value })} placeholder="4.71" /></div>
              <div className="space-y-1"><Label>Longitud</Label><Input value={addForm.lng} onChange={(e) => setAddForm({ ...addForm, lng: e.target.value })} placeholder="-74.07" /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)} disabled={busy}>Cancelar</Button>
            <Button onClick={doAddCity} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Agregar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Eliminar país */}
      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar {toDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Se borrará el país y todas sus ciudades. Los tenants asignados a esas ciudades dejarán de ubicarse en el mapa.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={doDelete}>Eliminar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
