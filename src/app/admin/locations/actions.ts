'use server';

/**
 * Control Plane — catálogo de UBICACIONES multi-país. Cada país es UN documento
 * `(default)/locations/{id}` con su arreglo de municipios/ciudades. Estado
 * activo/inactivo en país y ciudad: disponibilidad efectiva =
 * `país.active && ciudad.active`. Acceso por Admin SDK; permiso `location:*`.
 */

import { adminDb } from '@/firebase/admin';
import { requirePlatformPermission } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import { slugify } from '@/lib/slug';
import { CO_CITIES } from '@/lib/co-cities';
import { COUNTRY_SEEDS } from '@/lib/country-seeds';
import type { LocationCity } from '@/lib/types';

export type CityInput = { name: string; lat: number; lng: number; dept?: string };
export type CountrySummary = { id: string; name: string; active: boolean; count: number; activeCount: number };

/** Agrega ciudades a un arreglo existente, evitando duplicados y con etiqueta única. */
function addCities(existing: LocationCity[], incoming: CityInput[]): { cities: LocationCity[]; added: number } {
  const result = [...existing];
  const keys = new Set(existing.map((c) => `${c.name.toLowerCase()}|${(c.dept || '').toLowerCase()}`));
  const labels = new Set(existing.map((c) => c.label));
  const nameCounts: Record<string, number> = {};
  [...existing.map((c) => c.name), ...incoming.map((c) => c.name)].forEach((n) => { nameCounts[n] = (nameCounts[n] || 0) + 1; });

  let added = 0;
  for (const c of incoming) {
    const name = (c.name || '').trim();
    if (!name || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;
    if (Math.abs(c.lat) > 90 || Math.abs(c.lng) > 180) continue;
    const key = `${name.toLowerCase()}|${(c.dept || '').toLowerCase()}`;
    if (keys.has(key)) continue;
    keys.add(key);
    let label = nameCounts[name] > 1 && c.dept ? `${name} (${c.dept})` : name;
    while (labels.has(label)) label = c.dept ? `${name} (${c.dept}) ·` : `${label} ·`;
    labels.add(label);
    result.push({ label, name, dept: c.dept || '', lat: c.lat, lng: c.lng, active: true });
    added++;
  }
  return { cities: result, added };
}

/** Resumen de todos los países (sin el arreglo completo de ciudades). */
export async function listCountries(input: { idToken: string }): Promise<{ countries: CountrySummary[]; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'location:read');
    const snap = await adminDb.collection('locations').get();
    const countries = snap.docs.map((d) => {
      const data = d.data() as { name?: string; active?: boolean; cities?: LocationCity[] };
      const cities = data.cities || [];
      return {
        id: d.id,
        name: data.name || d.id,
        active: !!data.active,
        count: cities.length,
        activeCount: cities.filter((c) => c.active).length,
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    return { countries };
  } catch (e: any) {
    return { countries: [], error: e?.message || 'No se pudieron cargar los países.' };
  }
}

/** País completo (con ciudades) para gestionarlo. */
export async function getCountry(input: { idToken: string; countryId: string }): Promise<{ country?: { id: string; name: string; active: boolean; cities: LocationCity[] }; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'location:read');
    const snap = await adminDb.collection('locations').doc(input.countryId).get();
    if (!snap.exists) return { country: undefined };
    const d = snap.data() as { name: string; active: boolean; cities: LocationCity[] };
    return { country: { id: snap.id, name: d.name, active: d.active, cities: d.cities || [] } };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo cargar el país.' };
  }
}

/** Crea un país nuevo (vacío, activo). */
export async function createCountry(input: { idToken: string; name: string }): Promise<{ success: boolean; id?: string; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'location:update');
    const name = (input.name || '').trim();
    if (name.length < 2) return { success: false, error: 'Nombre de país inválido.' };
    const id = slugify(name);
    if (!id) return { success: false, error: 'Nombre de país inválido.' };
    const ref = adminDb.collection('locations').doc(id);
    if ((await ref.get()).exists) return { success: false, error: `El país "${name}" ya existe.` };
    await ref.set({ name, active: true, cities: [] });
    await logPlatformAudit(caller, 'location:country_create', { id, name });
    return { success: true, id };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo crear el país.' };
  }
}

/** Elimina un país por completo. */
export async function deleteCountry(input: { idToken: string; countryId: string }): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'location:update');
    await adminDb.collection('locations').doc(input.countryId).delete();
    await logPlatformAudit(caller, 'location:country_delete', { id: input.countryId });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo eliminar el país.' };
  }
}

/** Importa/agrega ciudades a un país (desde archivo o manual). */
export async function importCities(input: { idToken: string; countryId: string; cities: CityInput[] }): Promise<{ success: boolean; added?: number; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'location:update');
    const ref = adminDb.collection('locations').doc(input.countryId);
    const snap = await ref.get();
    if (!snap.exists) return { success: false, error: 'El país no existe.' };
    const existing = (snap.data()?.cities || []) as LocationCity[];
    const { cities, added } = addCities(existing, input.cities || []);
    if (added === 0) return { success: true, added: 0 };
    await ref.update({ cities });
    await logPlatformAudit(caller, 'location:import', { country: input.countryId, added });
    return { success: true, added };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudieron importar las ciudades.' };
  }
}

export async function setCountryActive(input: { idToken: string; countryId: string; active: boolean }): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'location:update');
    const ref = adminDb.collection('locations').doc(input.countryId);
    const snap = await ref.get();
    if (!snap.exists) return { success: false, error: 'El país no existe.' };
    const cities = ((snap.data()?.cities || []) as LocationCity[]).map((c) => ({ ...c, active: input.active }));
    await ref.update({ active: input.active, cities });
    await logPlatformAudit(caller, 'location:country_active', { country: input.countryId, active: input.active });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar el país.' };
  }
}

export async function setCityActive(input: { idToken: string; countryId: string; label: string; active: boolean }): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'location:update');
    const ref = adminDb.collection('locations').doc(input.countryId);
    const snap = await ref.get();
    if (!snap.exists) return { success: false, error: 'El país no existe.' };
    const cities = ((snap.data()?.cities || []) as LocationCity[]).map((c) => (c.label === input.label ? { ...c, active: input.active } : c));
    await ref.update({ cities });
    await logPlatformAudit(caller, 'location:city_active', { country: input.countryId, label: input.label, active: input.active });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar la ciudad.' };
  }
}

/** Siembra un país del catálogo base (Colombia, México, Argentina, El Salvador, Guatemala). */
export async function seedCountry(input: { idToken: string; countryId: string }): Promise<{ success: boolean; error?: string; count?: number }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'location:update');
    const seed = COUNTRY_SEEDS[input.countryId];
    if (!seed) return { success: false, error: 'No hay datos base para ese país.' };
    const ref = adminDb.collection('locations').doc(input.countryId);
    if ((await ref.get()).exists) return { success: false, error: `${seed.name} ya está cargado.` };
    const cities: LocationCity[] = seed.data.map((m) => ({ label: m.label, name: m.name, dept: m.dept, lat: m.lat, lng: m.lng, active: true }));
    await ref.set({ name: seed.name, active: true, cities });
    await logPlatformAudit(caller, 'location:seed', { country: input.countryId, count: cities.length });
    return { success: true, count: cities.length };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo cargar el país.' };
  }
}

/** Atajo retrocompatible: siembra Colombia con todos sus municipios. */
export async function seedColombia(input: { idToken: string }): Promise<{ success: boolean; error?: string; count?: number }> {
  return seedCountry({ idToken: input.idToken, countryId: 'colombia' });
}

/**
 * Municipios/ciudades DISPONIBLES de TODOS los países (país activo ∧ ciudad
 * activa) para el selector de tenant y el mapa. Si no hay países cargados, cae
 * en el diccionario estático `CO_CITIES`.
 */
export async function getActiveCities(input: { idToken: string }): Promise<{ cities: { label: string; lat: number; lng: number }[]; seeded: boolean }> {
  try {
    await requirePlatformPermission(input.idToken, 'location:read');
    const snap = await adminDb.collection('locations').get();
    if (snap.empty) {
      const fallback = Object.entries(CO_CITIES).map(([label, [lng, lat]]) => ({ label, lat, lng }));
      return { cities: fallback, seeded: false };
    }
    const cities: { label: string; lat: number; lng: number }[] = [];
    snap.docs.forEach((d) => {
      const data = d.data() as { active: boolean; cities: LocationCity[] };
      if (!data.active) return;
      (data.cities || []).forEach((c) => { if (c.active) cities.push({ label: c.label, lat: c.lat, lng: c.lng }); });
    });
    return { cities, seeded: true };
  } catch {
    return { cities: [], seeded: false };
  }
}
