"use client"
import * as React from "react"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription
} from "@/components/ui/card"
import { ChevronRight, Building, Globe, MapPin, Lock } from "lucide-react"
import type { City, Department, Country } from "@/lib/types"
import { useCollection, useFirestore, useMemoFirebase, useUser } from "@/firebase"
import { setDocumentNonBlocking } from "@/firebase/non-blocking-updates"
import { collection, doc } from "firebase/firestore"
import { cn } from "@/lib/utils"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { logAuditEvent } from "@/lib/audit-log-client"
import { usePermissions } from "@/hooks/usePermissions"
import { useToast } from "@/hooks/use-toast"

export default function CitiesPage() {
  const firestore = useFirestore();
  const { user: currentUser } = useUser();
  const { toast } = useToast();
  const { hasPermission } = usePermissions();
  const canUpdate = hasPermission('city:update');

  const [selectedCountryId, setSelectedCountryId] = React.useState<string | null>(null);
  const [selectedDepartmentId, setSelectedDepartmentId] = React.useState<string | null>(null);

  const countriesRef = useMemoFirebase(() => firestore ? collection(firestore, `countries`) : null, [firestore]);
  const { data: countries, isLoading: countriesLoading } = useCollection<Country>(countriesRef);

  const departmentsRef = useMemoFirebase(() => firestore && selectedCountryId ? collection(firestore, `countries/${selectedCountryId}/departments`) : null, [firestore, selectedCountryId]);
  const { data: departments, isLoading: departmentsLoading } = useCollection<Department>(departmentsRef);

  const citiesRef = useMemoFirebase(() => firestore && selectedCountryId && selectedDepartmentId ? collection(firestore, `countries/${selectedCountryId}/departments/${selectedDepartmentId}/cities`) : null, [firestore, selectedCountryId, selectedDepartmentId]);
  const { data: cities, isLoading: citiesLoading } = useCollection<City>(citiesRef);

  const sortedCountries = React.useMemo(() => {
    if (!countries) return [];
    return [...countries].sort((a, b) => a.name.localeCompare(b.name));
  }, [countries]);

  const sortedDepartments = React.useMemo(() => {
    if (!departments) return [];
    return [...departments].sort((a, b) => a.name.localeCompare(b.name));
  }, [departments]);

  const sortedCities = React.useMemo(() => {
    if (!cities) return [];
    return [...cities].sort((a, b) => a.name.localeCompare(b.name));
  }, [cities]);

  React.useEffect(() => {
    setSelectedDepartmentId(null);
  }, [selectedCountryId]);

  // Preselecciona el país si hay exactamente uno (caso normal: el país del tenant).
  React.useEffect(() => {
    if (!selectedCountryId && sortedCountries.length === 1) {
      setSelectedCountryId(sortedCountries[0].id);
    }
  }, [sortedCountries, selectedCountryId]);

  const toggleStatus = (
    type: 'department' | 'city',
    path: string,
    name: string,
    active: boolean
  ) => {
    if (!firestore || !currentUser) return;
    const status = active ? 'activo' : 'inactivo';
    setDocumentNonBlocking(doc(firestore, path), { status }, { merge: true });
    logAuditEvent(currentUser, 'geo:toggle', { type, name, status });
    toast({
      title: active ? 'Activado' : 'Desactivado',
      description: `"${name}" ahora está ${status}.`,
    });
  };

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Gestión Geográfica</h1>
        <p className="text-muted-foreground">
          Activa o desactiva los departamentos y ciudades de tu campaña. El país y el catálogo los administra la plataforma.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Países (fijo: solo selección) */}
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div className="space-y-1">
              <CardTitle>País ({sortedCountries.length})</CardTitle>
              <CardDescription>Definido por la plataforma.</CardDescription>
            </div>
            <Lock className="h-4 w-4 text-muted-foreground" aria-label="Fijo" />
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-96">
              {countriesLoading ? <p className="text-muted-foreground text-sm">Cargando...</p> :
                sortedCountries.length === 0 ? <p className="text-muted-foreground text-sm text-center pt-4">Aún no hay país asignado. La plataforma lo siembra al crear la campaña.</p> :
                sortedCountries.map(country => (
                  <div
                    key={country.id}
                    className={cn("flex items-center justify-between p-2 rounded-md cursor-pointer", selectedCountryId === country.id ? "bg-primary/10 text-primary" : "hover:bg-muted")}
                    onClick={() => setSelectedCountryId(country.id)}
                  >
                    <div className="flex items-center gap-3 flex-1 truncate">
                      <Globe className="h-5 w-5" />
                      <span className="font-medium">{country.name}</span>
                    </div>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                ))}
            </ScrollArea>
          </CardContent>
        </Card>

        {/* Departamentos (activar/desactivar) */}
        <Card>
          <CardHeader>
            <div className="space-y-1">
              <CardTitle>Departamentos ({sortedDepartments.length})</CardTitle>
              <CardDescription>Selecciona para ver sus ciudades; activa o desactiva.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-96">
              {departmentsLoading ? <p className="text-muted-foreground text-sm">Cargando...</p> : !selectedCountryId ? <p className="text-muted-foreground text-sm text-center pt-4">Selecciona un país.</p> :
                sortedDepartments.length === 0 ? <p className="text-muted-foreground text-sm text-center pt-4">Sin departamentos.</p> :
                sortedDepartments.map(dept => {
                  const active = dept.status !== 'inactivo';
                  return (
                    <div
                      key={dept.id}
                      className={cn("flex items-center justify-between p-2 rounded-md", selectedDepartmentId === dept.id ? "bg-primary/10 text-primary" : "hover:bg-muted")}
                    >
                      <div className="flex items-center gap-3 flex-1 cursor-pointer truncate" onClick={() => setSelectedDepartmentId(dept.id)}>
                        <MapPin className="h-5 w-5" />
                        <span className="font-medium truncate">{dept.name}</span>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="flex items-center gap-2 pl-2">
                        {!active && <Badge variant="outline" className="border-amber-500 text-amber-600">Inactivo</Badge>}
                        <Switch
                          checked={active}
                          disabled={!canUpdate}
                          onCheckedChange={(v) => toggleStatus('department', `countries/${selectedCountryId}/departments/${dept.id}`, dept.name, v)}
                        />
                      </div>
                    </div>
                  );
                })}
            </ScrollArea>
          </CardContent>
        </Card>

        {/* Ciudades (activar/desactivar) */}
        <Card>
          <CardHeader>
            <div className="space-y-1">
              <CardTitle>Ciudades ({sortedCities.length})</CardTitle>
              <CardDescription>Activa o desactiva municipios.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-96">
              {citiesLoading ? <p className="text-muted-foreground text-sm">Cargando...</p> : !selectedDepartmentId ? <p className="text-muted-foreground text-sm text-center pt-4">Selecciona un departamento.</p> :
                sortedCities.length === 0 ? <p className="text-muted-foreground text-sm text-center pt-4">Sin ciudades.</p> :
                sortedCities.map(city => {
                  const active = city.status !== 'inactivo';
                  return (
                    <div key={city.id} className="p-2 rounded-md hover:bg-muted flex items-center justify-between">
                      <div className="flex items-center gap-3 truncate">
                        <Building className="h-5 w-5" />
                        <span className="font-medium truncate">{city.name}</span>
                      </div>
                      <div className="flex items-center gap-2 pl-2">
                        {!active && <Badge variant="outline" className="border-amber-500 text-amber-600">Inactivo</Badge>}
                        <Switch
                          checked={active}
                          disabled={!canUpdate}
                          onCheckedChange={(v) => toggleStatus('city', `countries/${selectedCountryId}/departments/${selectedDepartmentId}/cities/${city.id}`, city.name, v)}
                        />
                      </div>
                    </div>
                  );
                })}
            </ScrollArea>
          </CardContent>
        </Card>
      </div>

      {!canUpdate && (
        <p className="text-xs text-muted-foreground">Tu rol permite ver pero no cambiar el estado (<code>city:update</code>).</p>
      )}
    </div>
  )
}
