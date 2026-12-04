import type { LatLngPoint } from "@/lib/types";

/**
 * ¿El punto está dentro del polígono? Algoritmo ray-casting (even-odd).
 * Trabaja en grados lat/lng planos: suficiente para áreas de barrido a escala
 * de barrio/manzana. `polygon` es la lista ordenada de vértices (no requiere
 * cerrar el anillo; se asume cerrado entre el último y el primero).
 */
export function isPointInPolygon(point: LatLngPoint, polygon: LatLngPoint[]): boolean {
  if (!polygon || polygon.length < 3) return false;
  const { lat: y, lng: x } = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const yi = polygon[i].lat, xi = polygon[i].lng;
    const yj = polygon[j].lat, xj = polygon[j].lng;
    const intersect =
      (yi > y) !== (yj > y) &&
      x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
