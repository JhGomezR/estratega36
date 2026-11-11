'use client';

import React from 'react';
import { APIProvider, Map, AdvancedMarker } from '@vis.gl/react-google-maps';

export interface LatLng {
  lat: number;
  lng: number;
}

interface GeoPickerProps {
  apiKey: string;
  value: LatLng | null;
  onChange: (c: LatLng) => void;
}

/**
 * Mapa para marcar el PUNTO central de la geocerca (toma lat/lng al hacer clic).
 * El RADIO lo define administración; aquí solo se elige el centro.
 */
export function GeoPicker({ apiKey, value, onChange }: GeoPickerProps) {
  const center = value || { lat: 4.60971, lng: -74.08175 }; // Bogotá por defecto
  return (
    <APIProvider apiKey={apiKey}>
      <Map
        defaultCenter={center}
        defaultZoom={value ? 12 : 6}
        mapId="geo-picker"
        gestureHandling="greedy"
        disableDefaultUI={true}
        className="h-[320px] w-full rounded-lg"
        onClick={(e: any) => {
          const ll = e?.detail?.latLng;
          if (ll && typeof ll.lat === 'number' && typeof ll.lng === 'number') {
            onChange({ lat: ll.lat, lng: ll.lng });
          }
        }}
      >
        {value && <AdvancedMarker position={value} />}
      </Map>
    </APIProvider>
  );
}
