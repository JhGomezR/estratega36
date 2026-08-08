'use client';

/**
 * Mapa de ubicaciones de tenants (Colombia) con react-simple-maps.
 * NO consume APIs de mapas: GeoJSON estático (`/geo/colombia.geo.json`) +
 * coordenadas de los municipios activos (`useActiveCities`). Un marcador por
 * ciudad (color/tamaño según cuántos tenants hay), con línea de llamado y una
 * leyenda lateral con scroll. Zoom con controles + rueda/arrastre. El encuadre
 * incluye el Archipiélago de San Andrés, Providencia y Santa Catalina.
 */

import * as React from 'react';
import { ComposableMap, Geographies, Geography, Marker, Annotation, ZoomableGroup } from 'react-simple-maps';
import { Plus, Minus, Locate } from 'lucide-react';
import { useActiveCities } from '@/hooks/use-active-cities';
import { Button } from '@/components/ui/button';
import type { Tenant } from '@/lib/types';

const GEO_URL = '/geo/colombia.geo.json';
const DEFAULT_CENTER: [number, number] = [-74.5, 5];

const PALETTE = [
  '#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#06b6d4', '#a855f7',
  '#ec4899', '#14b8a6', '#f97316', '#0ea5e9', '#84cc16', '#e11d48',
];

export function TenantsMap({ tenants }: { tenants: Tenant[] }) {
  const { coords } = useActiveCities();

  const data = React.useMemo(() => {
    const m = new Map<string, number>();
    tenants.forEach((t) => {
      if (t.city && coords[t.city]) m.set(t.city, (m.get(t.city) || 0) + 1);
    });
    return [...m.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([city, count], i) => ({ city, count, color: PALETTE[i % PALETTE.length], coords: coords[city] }));
  }, [tenants, coords]);

  const sinUbicacion = tenants.filter((t) => !t.city || !coords[t.city]).length;

  const [zoom, setZoom] = React.useState(1);
  const [center, setCenter] = React.useState<[number, number]>(DEFAULT_CENTER);
  const reset = () => { setZoom(1); setCenter(DEFAULT_CENTER); };

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <div className="relative h-[460px] w-full lg:flex-1">
        {/* Controles de zoom */}
        <div className="absolute right-2 top-2 z-10 flex flex-col gap-1">
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setZoom((z) => Math.min(z * 1.5, 8))} title="Acercar"><Plus className="h-4 w-4" /></Button>
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setZoom((z) => Math.max(z / 1.5, 0.8))} title="Alejar"><Minus className="h-4 w-4" /></Button>
          <Button variant="outline" size="icon" className="h-8 w-8" onClick={reset} title="Restablecer"><Locate className="h-4 w-4" /></Button>
        </div>

        <ComposableMap
          projection="geoMercator"
          projectionConfig={{ center: DEFAULT_CENTER, scale: 1150 }}
          width={520}
          height={520}
          style={{ width: '100%', height: '100%' }}
        >
          <ZoomableGroup
            zoom={zoom}
            center={center}
            minZoom={0.8}
            maxZoom={8}
            onMoveEnd={({ coordinates, zoom: z }) => { setCenter(coordinates as [number, number]); setZoom(z); }}
          >
            <Geographies geography={GEO_URL}>
              {({ geographies }) =>
                geographies.map((geo) => (
                  <Geography
                    key={geo.rsmKey}
                    geography={geo}
                    fill="hsl(var(--muted))"
                    stroke="hsl(var(--border))"
                    strokeWidth={0.5}
                    style={{
                      default: { outline: 'none' },
                      hover: { outline: 'none', fill: 'hsl(var(--muted))' },
                      pressed: { outline: 'none' },
                    }}
                  />
                ))
              }
            </Geographies>

            {data.map((d) => {
              const toLeft = d.coords[0] < -74.5;
              const dx = (toLeft ? -30 : 30) / zoom;
              const r = Math.min(6 + d.count * 2, 16) / zoom;
              return (
                <React.Fragment key={d.city}>
                  <Annotation
                    subject={d.coords}
                    dx={dx}
                    dy={-18 / zoom}
                    connectorProps={{ stroke: d.color, strokeWidth: 1.2 / zoom, strokeLinecap: 'round' }}
                  >
                    <text
                      x={toLeft ? -4 / zoom : 4 / zoom}
                      textAnchor={toLeft ? 'end' : 'start'}
                      alignmentBaseline="middle"
                      style={{ fontSize: 9 / zoom, fontWeight: 600, fill: 'hsl(var(--foreground))' }}
                    >
                      {d.city} ({d.count})
                    </text>
                  </Annotation>
                  <Marker coordinates={d.coords}>
                    <circle r={r} fill={d.color} fillOpacity={0.85} stroke="#fff" strokeWidth={1.4 / zoom} />
                  </Marker>
                </React.Fragment>
              );
            })}
          </ZoomableGroup>
        </ComposableMap>
      </div>

      <div className="w-full lg:w-56">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ciudades</p>
        <ul className="max-h-[380px] space-y-1.5 overflow-y-auto pr-1">
          {data.map((d) => (
            <li key={d.city} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: d.color }} />
                <span className="truncate">{d.city}</span>
              </span>
              <span className="shrink-0 font-semibold">{d.count}</span>
            </li>
          ))}
          {data.length === 0 && <li className="text-sm text-muted-foreground">Sin ciudades asignadas.</li>}
        </ul>
        {sinUbicacion > 0 && (
          <p className="mt-3 border-t pt-2 text-xs text-muted-foreground">{sinUbicacion} tenant(s) sin ciudad ubicable.</p>
        )}
      </div>
    </div>
  );
}
