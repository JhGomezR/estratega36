"use client";

import React from "react";
import { APIProvider, Map, AdvancedMarker, useMap } from "@vis.gl/react-google-maps";
import type { Caseo, CaseoHistory, Voter } from "@/lib/types";

interface CaseoMapProps {
  apiKey: string;
  caseo: Caseo;
  allVoters: Voter[];
  /** Historial GPS del recorrido (opcional; aún sin reproducción en v1). */
  history?: CaseoHistory[];
}

const BOGOTA = { lat: 4.60971, lng: -74.08175 };

const PointMarker = () => (
  <div
    style={{
      width: "12px",
      height: "12px",
      backgroundColor: "#2563eb",
      borderRadius: "50%",
      border: "2px solid white",
      boxShadow: "0 0 0 1px rgba(0,0,0,0.25)",
    }}
  />
);

/**
 * Dibuja el área de un caseo de barrido como un círculo nativo de Google Maps
 * (el wrapper no expone un componente <Circle/>, así que lo creamos vía la API
 * imperativa y lo limpiamos al desmontar o cambiar el área).
 */
function AreaCircle({ center, radiusMeters }: { center: { lat: number; lng: number }; radiusMeters: number }) {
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
    map.fitBounds(circle.getBounds()!);
    return () => circle.setMap(null);
  }, [map, center.lat, center.lng, radiusMeters]);
  return null;
}

export function CaseoMap({ apiKey, caseo, allVoters }: CaseoMapProps) {
  const points = React.useMemo(() => {
    if (caseo.type !== "puntos") return [];
    const ids = new Set(caseo.voterIds || []);
    return allVoters.filter(
      (v) => ids.has(v.id) && typeof v.latitude === "number" && typeof v.longitude === "number"
    );
  }, [caseo, allVoters]);

  const center =
    caseo.type === "barrido" && caseo.area
      ? caseo.area.center
      : points[0]
      ? { lat: points[0].latitude!, lng: points[0].longitude! }
      : BOGOTA;

  const hasFocus = caseo.type === "barrido" ? !!caseo.area : points.length > 0;

  return (
    <APIProvider apiKey={apiKey}>
      <Map
        defaultCenter={center}
        defaultZoom={hasFocus ? 13 : 6}
        mapId="caseo-map"
        gestureHandling="greedy"
        disableDefaultUI={false}
        className="h-full w-full rounded-lg"
      >
        {caseo.type === "puntos" &&
          points.map((v) => (
            <AdvancedMarker
              key={v.id}
              position={{ lat: v.latitude!, lng: v.longitude! }}
              title={`${v.firstName} ${v.lastName}`}
            >
              <PointMarker />
            </AdvancedMarker>
          ))}

        {caseo.type === "barrido" && caseo.area && (
          <>
            <AdvancedMarker position={caseo.area.center} title={caseo.name} />
            <AreaCircle center={caseo.area.center} radiusMeters={caseo.area.radiusMeters} />
          </>
        )}
      </Map>
    </APIProvider>
  );
}
