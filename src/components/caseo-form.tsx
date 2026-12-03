"use client";

import * as React from "react";
import { APIProvider, Map, AdvancedMarker } from "@vis.gl/react-google-maps";
import type { Caseo, CaseoArea, CaseoStatusValue, CaseoType, User, Voter } from "@/lib/types";
import { CaseoStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Search, MapPin, ChevronsUpDown, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export interface CaseoFormValues {
  name: string;
  type: CaseoType;
  assignedToIds: string[];
  status: CaseoStatusValue;
  voterIds: string[];
  area: CaseoArea | null;
}

interface CaseoFormProps {
  caseo?: Caseo | null;
  users: User[];
  voters: Voter[];
  onSubmit: (data: CaseoFormValues) => void;
  onCancel: () => void;
  apiKey?: string;
}

const BOGOTA = { lat: 4.60971, lng: -74.08175 };

const statusLabels: Record<CaseoStatusValue, string> = {
  pendiente: "Pendiente",
  en_curso: "En Curso",
  completada: "Completada",
  desviada: "Desviada",
  en_pausa: "En Pausa",
};

export function CaseoForm({ caseo, users, voters, onSubmit, onCancel, apiKey }: CaseoFormProps) {
  const isEdit = !!caseo;
  const [name, setName] = React.useState(caseo?.name ?? "");
  const [type, setType] = React.useState<CaseoType>(caseo?.type ?? "puntos");
  const [assignedToIds, setAssignedToIds] = React.useState<string[]>(
    caseo?.assignedToId ? [caseo.assignedToId] : []
  );
  const [status, setStatus] = React.useState<CaseoStatusValue>(caseo?.status ?? "pendiente");
  const [voterIds, setVoterIds] = React.useState<string[]>(caseo?.voterIds ?? []);
  const [center, setCenter] = React.useState<{ lat: number; lng: number } | null>(
    caseo?.area?.center ?? null
  );
  const [radius, setRadius] = React.useState<number>(caseo?.area?.radiusMeters ?? 500);
  const [voterSearch, setVoterSearch] = React.useState("");
  const [userSearch, setUserSearch] = React.useState("");
  const [assignOpen, setAssignOpen] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const activeUsers = React.useMemo(() => users.filter((u) => u.status === "activo"), [users]);

  const filteredUsers = React.useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return activeUsers;
    return activeUsers.filter((u) =>
      `${u.firstName} ${u.lastName}`.toLowerCase().includes(q)
    );
  }, [activeUsers, userSearch]);

  const selectedUsers = React.useMemo(
    () => activeUsers.filter((u) => assignedToIds.includes(u.id)),
    [activeUsers, assignedToIds]
  );
  const activeVoters = React.useMemo(() => voters.filter((v) => v.status === "activo"), [voters]);

  const filteredVoters = React.useMemo(() => {
    const q = voterSearch.trim().toLowerCase();
    if (!q) return activeVoters;
    return activeVoters.filter((v) =>
      `${v.firstName} ${v.lastName}`.toLowerCase().includes(q)
    );
  }, [activeVoters, voterSearch]);

  const toggleVoter = (id: string) => {
    setVoterIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const toggleUser = (id: string) => {
    setAssignedToIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (name.trim().length < 3) e.name = "El nombre debe tener al menos 3 caracteres.";
    if (assignedToIds.length === 0) e.assigned = "Asigna el caseo a al menos un usuario.";
    if (type === "puntos" && voterIds.length === 0)
      e.voters = "Selecciona al menos un votante para la ruta por puntos.";
    if (type === "barrido") {
      if (!center) e.area = "Marca el centro del área en el mapa.";
      else if (!radius || radius <= 0) e.area = "El radio debe ser mayor a 0 metros.";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = () => {
    if (!validate()) return;
    onSubmit({
      name: name.trim(),
      type,
      assignedToIds,
      status,
      voterIds: type === "puntos" ? voterIds : [],
      area: type === "barrido" && center ? { center, radiusMeters: radius } : null,
    });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        {/* Nombre */}
        <div className="space-y-2">
          <Label htmlFor="caseo-name">Nombre de la ruta</Label>
          <Input
            id="caseo-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej: Barrio Centro — Manzana 4"
          />
          {errors.name && <p className="text-sm text-destructive">{errors.name}</p>}
        </div>

        {/* Tipo */}
        <div className="space-y-2">
          <Label>Tipo de ruta</Label>
          <Select value={type} onValueChange={(v) => setType(v as CaseoType)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="puntos">Por Puntos (votantes)</SelectItem>
              <SelectItem value="barrido">De Barrido (área)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Estado */}
        <div className="space-y-2">
          <Label>Estado</Label>
          <Select value={status} onValueChange={(v) => setStatus(v as CaseoStatusValue)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CaseoStatus.map((s) => (
                <SelectItem key={s} value={s}>
                  {statusLabels[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Asignación */}
        <div className="space-y-2">
          <Label>Asignar a {isEdit ? "" : "(uno o varios)"}</Label>
          {isEdit ? (
            <Select
              value={assignedToIds[0] ?? ""}
              onValueChange={(v) => setAssignedToIds([v])}
            >
              <SelectTrigger>
                <SelectValue placeholder="Selecciona un usuario" />
              </SelectTrigger>
              <SelectContent>
                {activeUsers.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.firstName} {u.lastName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Popover open={assignOpen} onOpenChange={setAssignOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={assignOpen}
                  className="w-full justify-between font-normal"
                >
                  <span className="truncate text-left">
                    {assignedToIds.length === 0
                      ? "Selecciona usuarios..."
                      : `${assignedToIds.length} usuario(s) seleccionado(s)`}
                  </span>
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                <div className="border-b p-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="h-9 pl-8"
                      placeholder="Buscar usuario..."
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                    />
                  </div>
                </div>
                <ScrollArea className="max-h-56">
                  <div className="p-1">
                    {filteredUsers.length === 0 && (
                      <p className="px-2 py-3 text-center text-sm text-muted-foreground">
                        No se encontraron usuarios.
                      </p>
                    )}
                    {filteredUsers.map((u) => (
                      <label
                        key={u.id}
                        className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                      >
                        <Checkbox
                          checked={assignedToIds.includes(u.id)}
                          onCheckedChange={() => toggleUser(u.id)}
                        />
                        {u.firstName} {u.lastName}
                      </label>
                    ))}
                  </div>
                </ScrollArea>
              </PopoverContent>
            </Popover>
          )}
          {!isEdit && selectedUsers.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {selectedUsers.map((u) => (
                <Badge key={u.id} variant="secondary" className="gap-1 pr-1">
                  {u.firstName} {u.lastName}
                  <button
                    type="button"
                    onClick={() => toggleUser(u.id)}
                    className="rounded-full p-0.5 hover:bg-background/60"
                    aria-label={`Quitar ${u.firstName} ${u.lastName}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
          {errors.assigned && <p className="text-sm text-destructive">{errors.assigned}</p>}
        </div>

        {/* Puntos: selección de votantes */}
        {type === "puntos" && (
          <div className="space-y-2">
            <Label>Votantes a visitar ({voterIds.length} seleccionados)</Label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-10"
                placeholder="Buscar votante..."
                value={voterSearch}
                onChange={(e) => setVoterSearch(e.target.value)}
              />
            </div>
            <ScrollArea className="h-48 rounded-md border p-2">
              <div className="space-y-2">
                {filteredVoters.length === 0 && (
                  <p className="text-sm text-muted-foreground">No se encontraron votantes.</p>
                )}
                {filteredVoters.map((v) => {
                  const noCoords =
                    typeof v.latitude !== "number" || typeof v.longitude !== "number";
                  return (
                    <label key={v.id} className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={voterIds.includes(v.id)}
                        onCheckedChange={() => toggleVoter(v.id)}
                      />
                      <span>
                        {v.firstName} {v.lastName}
                      </span>
                      {noCoords && (
                        <span className="text-xs text-muted-foreground">(sin ubicación)</span>
                      )}
                    </label>
                  );
                })}
              </div>
            </ScrollArea>
            {errors.voters && <p className="text-sm text-destructive">{errors.voters}</p>}
          </div>
        )}

        {/* Barrido: centro + radio */}
        {type === "barrido" && (
          <div className="space-y-2">
            <Label>Área de barrido</Label>
            <p className="flex items-center gap-1 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4" /> Haz clic en el mapa para marcar el centro del área.
            </p>
            {apiKey ? (
              <APIProvider apiKey={apiKey}>
                <Map
                  defaultCenter={center ?? BOGOTA}
                  defaultZoom={center ? 13 : 6}
                  mapId="caseo-area-picker"
                  gestureHandling="greedy"
                  disableDefaultUI
                  className="h-64 w-full rounded-lg"
                  onClick={(e: any) => {
                    const ll = e?.detail?.latLng;
                    if (ll && typeof ll.lat === "number" && typeof ll.lng === "number") {
                      setCenter({ lat: ll.lat, lng: ll.lng });
                    }
                  }}
                >
                  {center && <AdvancedMarker position={center} />}
                </Map>
              </APIProvider>
            ) : (
              <div className="flex h-64 items-center justify-center rounded-lg border text-sm text-muted-foreground">
                Falta la API Key de Google Maps.
              </div>
            )}
            <div className="flex items-center gap-2">
              <Label htmlFor="caseo-radius" className="whitespace-nowrap">
                Radio (metros)
              </Label>
              <Input
                id="caseo-radius"
                type="number"
                min={1}
                value={radius}
                onChange={(e) => setRadius(Number(e.target.value))}
                className="w-32"
              />
            </div>
            {errors.area && <p className="text-sm text-destructive">{errors.area}</p>}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t px-6 py-4">
        <Button variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button onClick={handleSubmit}>
          {caseo ? "Guardar Cambios" : "Crear Caseo"}
        </Button>
      </div>
    </div>
  );
}
