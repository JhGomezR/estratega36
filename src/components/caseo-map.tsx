"use client";

import React from "react";
import { APIProvider, Map, AdvancedMarker, useMap } from "@vis.gl/react-google-maps";
import type { Caseo, CaseoHistory, LatLngPoint, Voter } from "@/lib/types";
import { isPointInPolygon } from "@/lib/geofence";

interface CaseoMapProps {
  apiKey: string;
  caseo: Caseo;
  allVoters: Voter[];
  /** Historial GPS del recorrido del usuario asignado (app móvil externa). */
  history?: CaseoHistory[];
}

const BOGOTA = { lat: 4.60971, lng: -74.08175 };

type LatLng = { lat: number; lng: number };

/** Pin numerado para los puntos planificados (votantes a visitar). */
const PlannedPin = ({ n }: { n: number }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      width: "24px",
      height: "24px",
      backgroundColor: "#2563eb",
      color: "white",
      fontSize: "11px",
      fontWeight: 700,
      borderRadius: "50%",
      border: "2px solid white",
      boxShadow: "0 1px 3px rgba(0,0,0,0.35)",
    }}
  >
    {n}
  </div>
);

/** Punto de inicio / fin del recorrido GPS. */
const GpsEndpoint = ({ color, label }: { color: string; label: string }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      width: "16px",
      height: "16px",
      backgroundColor: color,
      color: "white",
      fontSize: "9px",
      fontWeight: 700,
      borderRadius: "50%",
      border: "2px solid white",
      boxShadow: "0 1px 3px rgba(0,0,0,0.35)",
    }}
  >
    {label}
  </div>
);

/** Área de barrido como polígono nativo de Google Maps. */
function AreaPolygon({ path, outside }: { path: LatLngPoint[]; outside: boolean }) {
  const map = useMap();
  React.useEffect(() => {
    if (!map || typeof google === "undefined" || path.length < 3) return;
    // Rojo si el agente salió del área (desviada), morado si todo en orden.
    const color = outside ? "#dc2626" : "#7c3aed";
    const polygon = new google.maps.Polygon({
      map,
      paths: path,
      strokeColor: color,
      strokeOpacity: 0.85,
      strokeWeight: 2,
      fillColor: color,
      fillOpacity: 0.15,
      clickable: false,
    });
    return () => polygon.setMap(null);
  }, [map, path, outside]);
  return null;
}

/** Recorrido GPS real (breadcrumb) como polilínea nativa. */
function HistoryPath({ points }: { points: LatLng[] }) {
  const map = useMap();
  React.useEffect(() => {
    if (!map || typeof google === "undefined" || points.length < 2) return;
    const line = new google.maps.Polyline({
      map,
      path: points,
      geodesic: true,
      strokeColor: "#16a34a",
      strokeOpacity: 0.9,
      strokeWeight: 4,
    });
    return () => line.setMap(null);
  }, [map, points]);
  return null;
}

/** Ajusta el encuadre para abarcar puntos planificados, área (polígono) e historial. */
function FitBounds({ coords }: { coords: LatLng[] }) {
  const map = useMap();
  React.useEffect(() => {
    if (!map || typeof google === "undefined" || coords.length === 0) return;
    if (coords.length === 1) {
      map.setCenter(coords[0]);
      map.setZoom(15);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    coords.forEach((c) => bounds.extend(c));
    map.fitBounds(bounds, 60);
  }, [map, coords]);
  return null;
}

export function CaseoMap({ apiKey, caseo, allVoters, history = [] }: CaseoMapProps) {
  // Puntos planificados (votantes de la ruta por puntos, con coordenadas).
  const points = React.useMemo(() => {
    if (caseo.type !== "puntos") return [];
    const ids = new Set(caseo.voterIds || []);
    return allVoters.filter(
      (v) => ids.has(v.id) && typeof v.latitude === "number" && typeof v.longitude === "number"
    );
  }, [caseo, allVoters]);

  // Recorrido GPS recibido, ordenado cronológicamente.
  const track = React.useMemo<LatLng[]>(() => {
    return [...history]
      .filter((h) => typeof h.lat === "number" && typeof h.lng === "number")
      .sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""))
      .map((h) => ({ lat: h.lat, lng: h.lng }));
  }, [history]);

  const polygon = caseo.type === "barrido" ? caseo.area?.polygon ?? [] : [];

  // ¿El agente salió del área? (última posición GPS fuera del polígono).
  const outside = React.useMemo(() => {
    if (polygon.length < 3 || track.length === 0) return false;
    return !isPointInPolygon(track[track.length - 1], polygon);
  }, [polygon, track]);

  const fitCoords = React.useMemo<LatLng[]>(() => {
    const planned = points.map((v) => ({ lat: v.latitude!, lng: v.longitude! }));
    return [...planned, ...polygon, ...track];
  }, [points, polygon, track]);

  const defaultCenter =
    polygon[0] ??
    track[0] ??
    (points[0] ? { lat: points[0].latitude!, lng: points[0].longitude! } : BOGOTA);

  return (
    <div className="relative h-full w-full">
      <APIProvider apiKey={apiKey}>
        <Map
          defaultCenter={defaultCenter}
          defaultZoom={13}
          mapId="caseo-map"
          gestureHandling="greedy"
          disableDefaultUI={false}
          className="h-full w-full rounded-lg"
        >
          {/* Puntos planificados */}
          {caseo.type === "puntos" &&
            points.map((v, i) => (
              <AdvancedMarker
                key={v.id}
                position={{ lat: v.latitude!, lng: v.longitude! }}
                title={`${i + 1}. ${v.firstName} ${v.lastName}`}
              >
                <PlannedPin n={i + 1} />
              </AdvancedMarker>
            ))}

          {/* Área de barrido (polígono) */}
          {caseo.type === "barrido" && polygon.length >= 3 && (
            <AreaPolygon path={polygon} outside={outside} />
          )}

          {/* Recorrido GPS */}
          {track.length > 0 && (
            <>
              <HistoryPath points={track} />
              <AdvancedMarker position={track[0]} title="Inicio del recorrido">
                <GpsEndpoint color="#16a34a" label="A" />
              </AdvancedMarker>
              {track.length > 1 && (
                <AdvancedMarker position={track[track.length - 1]} title="Última posición">
                  <GpsEndpoint color={outside ? "#dc2626" : "#16a34a"} label="B" />
                </AdvancedMarker>
              )}
            </>
          )}

          <FitBounds coords={fitCoords} />
        </Map>
      </APIProvider>

      {/* Leyenda / puntos recibidos */}
      <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border bg-background/90 p-3 text-xs shadow-sm backdrop-blur">
        <p className="mb-1 font-semibold">Seguimiento</p>
        {caseo.type === "puntos" ? (
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 rounded-full border border-white bg-[#2563eb]" />
            Puntos planificados: {points.length}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-3 w-3 rounded-sm"
              style={{
                backgroundColor: (outside ? "#dc2626" : "#7c3aed") + "40",
                boxShadow: `inset 0 0 0 1px ${outside ? "#dc2626" : "#7c3aed"}`,
              }}
            />
            Área de barrido ({polygon.length} vértices)
          </div>
        )}
        {track.length > 0 ? (
          <div className="mt-1 flex items-center gap-2">
            <span className="inline-block h-1 w-4 rounded bg-[#16a34a]" />
            Recorrido GPS: {track.length} posiciones recibidas
          </div>
        ) : (
          <div className="mt-1 text-muted-foreground">Sin recorrido registrado todavía</div>
        )}
        {caseo.type === "barrido" && outside && (
          <div className="mt-1 font-semibold text-[#dc2626]">⚠ Agente fuera del área</div>
        )}
      </div>
    </div>
  );
}
