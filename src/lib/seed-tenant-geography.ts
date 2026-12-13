/**
 * Siembra la GEOGRAFÍA de un tenant desde el catálogo global del Control Plane.
 *
 * Al crear un tenant se copia SOLO el país elegido (CO/MX/AR/SV/GT): se arma el
 * árbol `countries/{c}/departments/{d}/cities/{city}` agrupando por departamento,
 * con `latitude`/`longitude` heredadas del catálogo. Todo nace activo; el admin
 * del tenant solo podrá activar/desactivar departamentos y ciudades (no crear ni
 * borrar), y el país queda fijo.
 *
 * Idempotente: si el país ya existe en la base del tenant, no vuelve a sembrar.
 */

import type { Firestore } from 'firebase-admin/firestore';
import { adminDb } from '@/firebase/admin';
import { slugify } from '@/lib/slug';
import { COUNTRY_CODE_TO_CATALOG_ID } from '@/lib/country-seeds';
import type { LocationCity } from '@/lib/types';

type CountryCode = keyof typeof COUNTRY_CODE_TO_CATALOG_ID;

/** Metadatos por país para el documento `countries/{id}` del tenant. */
const COUNTRY_META: Record<string, { currency: string; language: string }> = {
  colombia: { currency: 'COP', language: 'es' },
  mexico: { currency: 'MXN', language: 'es' },
  argentina: { currency: 'ARS', language: 'es' },
  'el-salvador': { currency: 'USD', language: 'es' },
  guatemala: { currency: 'GTQ', language: 'es' },
};

export async function seedTenantGeographyFromCatalog(
  db: Firestore,
  countryCode: CountryCode
): Promise<{ seeded: number; skipped?: boolean }> {
  const catalogId = COUNTRY_CODE_TO_CATALOG_ID[countryCode];
  if (!catalogId) return { seeded: 0 };

  // 1) Leer el país del catálogo global.
  const snap = await adminDb.collection('locations').doc(catalogId).get();
  if (!snap.exists) return { seeded: 0 };
  const data = snap.data() as { name?: string; cities?: LocationCity[] };
  // Solo ciudades activas y con coordenadas válidas (defensa en profundidad).
  const activeCities = (data.cities || []).filter(
    (c) => c.active && Number.isFinite(c.lat) && Number.isFinite(c.lng) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180
  );
  if (activeCities.length === 0) return { seeded: 0 };

  // 2) Idempotencia: el documento país se escribe AL FINAL, así su existencia
  // significa "sembrado completo". Si una provisión previa se interrumpió a
  // mitad, el país no existe y aquí se vuelve a sembrar (ids deterministas →
  // sobrescriben cualquier residuo).
  const countryRef = db.collection('countries').doc(catalogId);
  if ((await countryRef.get()).exists) return { seeded: 0, skipped: true };

  const meta = COUNTRY_META[catalogId] || { currency: '', language: 'es' };

  // 3) Escritura en lotes (límite de 500 por batch de Firestore).
  const MAX = 450;
  let batch = db.batch();
  let ops = 0;
  let seeded = 0;
  const flush = async () => { if (ops > 0) { await batch.commit(); batch = db.batch(); ops = 0; } };

  // Departamentos únicos (solo los que tienen al menos una ciudad activa).
  const deptIds = new Map<string, string>(); // nombre depto -> deptId
  for (const c of activeCities) {
    const deptName = (c.dept || 'Sin departamento').trim();
    if (!deptIds.has(deptName)) {
      const deptId = slugify(deptName) || `dept-${deptIds.size + 1}`;
      deptIds.set(deptName, deptId);
      batch.set(countryRef.collection('departments').doc(deptId), {
        name: deptName, status: 'activo', parentCountryId: catalogId,
      });
      ops++;
      if (ops >= MAX) await flush();
    }
  }

  // Ciudades bajo su departamento.
  const usedCityIds = new Set<string>();
  for (const c of activeCities) {
    const deptName = (c.dept || 'Sin departamento').trim();
    const deptId = deptIds.get(deptName)!;
    let cityId = slugify(c.label) || slugify(c.name) || `city-${seeded + 1}`;
    while (usedCityIds.has(`${deptId}/${cityId}`)) cityId = `${cityId}-x`;
    usedCityIds.add(`${deptId}/${cityId}`);
    batch.set(countryRef.collection('departments').doc(deptId).collection('cities').doc(cityId), {
      name: c.name, latitude: c.lat, longitude: c.lng, status: 'activo', parentDepartmentId: deptId,
    });
    ops++;
    seeded++;
    if (ops >= MAX) await flush();
  }

  await flush();

  // País AL FINAL (sella el sembrado como completo). Fijo: el tenant no lo modifica.
  await countryRef.set({ name: data.name || catalogId, currency: meta.currency, language: meta.language, status: 'activo' });
  return { seeded };
}
