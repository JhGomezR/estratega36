"use client";

import React from "react";
import { APIProvider, Map, AdvancedMarker, useMap } from "@vis.gl/react-google-maps";
import type { Caseo, CaseoHistory, Voter } from "@/lib/types";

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

/**
 * Área de barrido como círculo nativo de Google Maps (el wrapper no expone
 * <Circle/>, se crea vía API imperativa y se limpia al desmontar).
 */
function AreaCircle({ center, radiusMeters }: { center: LatLng; radiusMeters: number }) {
  const map = useMap();
  React.useEffect(() => {
    if (!map || typeof google === "undefined") return;
    const circle = new google.maps.Circle({
      map,
      center,
      radius: radiusMeters,
      strokeColor: "#7c3aed",
      strokeOpacity: 0.8,
      strokeWeight: 2,
      fillColor: "#7c3aed",
      fillOpacity: 0.15,
    });
    return () => circle.setMap(null);
  }, [map, center.lat, center.lng, radiusMeters]);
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

/** Ajusta el encuadre para abarcar puntos planificados, área e historial GPS. */
function FitBounds({ coords, area }: { coords: LatLng[]; area?: { center: LatLng; radiusMeters: number } | null }) {
  const map = useMap();
  React.useEffect(() => {
    if (!map || typeof google === "undefined") return;
    const bounds = new google.maps.LatLngBounds();
    let has = false;
    coords.forEach((c) => {
      bounds.extend(c);
      has = true;
    });
    if (area) {
      const tmp = new google.maps.Circle({ center: area.center, radius: area.radiusMeters });
      const b = tmp.getBounds();
      if (b) {
        bounds.union(b);
        has = true;
      }
    }
    if (!has) return;
    if (coords.length === 1 && !area) {
      map.setCenter(coords[0]);
      map.setZoom(15);
      return;
    }
    map.fitBounds(bounds, 60);
  }, [map, coords, area]);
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

  const fitCoords = React.useMemo<LatLng[]>(() => {
    const planned = points.map((v) => ({ lat: v.latitude!, lng: v.longitude! }));
    return [...planned, ...track];
  }, [points, track]);

  const defaultCenter =
    caseo.type === "barrido" && caseo.area
      ? caseo.area.center
      : track[0] ?? (points[0] ? { lat: points[0].latitude!, lng: points[0].longitude! } : BOGOTA);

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

          {/* Área de barrido */}
          {caseo.type === "barrido" && caseo.area && (
            <>
              <AdvancedMarker position={caseo.area.center} title={caseo.name} />
              <AreaCircle center={caseo.area.center} radiusMeters={caseo.area.radiusMeters} />
            </>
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
                  <GpsEndpoint color="#dc2626" label="B" />
                </AdvancedMarker>
              )}
            </>
          )}

          <FitBounds coords={fitCoords} area={caseo.type === "barrido" ? caseo.area : null} />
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
            <span className="inline-block h-3 w-3 rounded-sm bg-[#7c3aed]/40 ring-1 ring-[#7c3aed]" />
            Área de barrido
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
      </div>
    </div>
  );
}
