'use server';

/**
 * @fileoverview Control Plane server actions for tenant lifecycle.
 * Every action verifies the caller is a platform operator (custom claim
 * `platformAdmin`) via the ID token — never trusting client-supplied identity.
 *
 * Provisioning a tenant is an asynchronous, multi-step process:
 *   provisioning → (create DB → deploy rules → seed → admin user) → active | failed
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { z } from 'zod';
import { adminAuth, adminDb, getTenantDb } from '@/firebase/admin';
import { requirePlatformAdmin, setTenantClaims, clearTenantClaims } from '@/firebase/claims';
import {
  createFirestoreDatabase,
  waitForOperation,
  deployFirestoreRules,
  deleteFirestoreDatabase,
} from '@/firebase/gcp-firestore-admin';
import { slugify } from '@/lib/slug';
import { logPlatformAudit } from '@/lib/platform-audit';
import { logSystem } from '@/lib/central-log';
import { addCycle, planPriceFor, isOverdue, type BillingCycle } from '@/lib/billing';
import type { TenantStatus, TenantBilling } from '@/lib/types';
import { adminPermissionsForModules, ALL_MODULE_KEYS } from '@/lib/role-permissions';
import { resyncTenantRoles } from '@/firebase/role-sync';
import { seedDemoData } from '@/lib/demo-seed';
import { seedTenantLegalFromCatalog } from '@/lib/legal/catalog-sync';
import { seedTenantGeographyFromCatalog } from '@/lib/seed-tenant-geography';
import { buildTenantSupportDoc } from '@/lib/support';

const ProvisionInput = z.object({
  idToken: z.string().min(1),
  displayName: z.string().min(2),
  companyName: z.string().min(2),
  city: z.string().optional(),
  /** País del tenant: define los documentos legales que debe aceptar. */
  country: z.enum(['CO', 'MX', 'AR', 'SV', 'GT']),
  /** Representante legal del cliente (acepta los documentos en su nombre). */
  representativeFullName: z.string().min(2),
  representativeIdType: z.string().min(1),
  representativeIdNumber: z.string().min(3),
  representativePhone: z.string().min(5),
  representativeEmail: z.string().email(),
  plan: z.string().min(1),
  /** Ciclo de facturación elegido al crear el tenant. */
  billingCycle: z.enum(['monthly', 'semiannual', 'annual']).default('monthly'),
  /** Método de cobro: efectivo (registro manual) o wompi (pasarela). Default efectivo. */
  paymentMethod: z.enum(['efectivo', 'wompi']).default('efectivo'),
  /** Nivel de soporte: primario (AXCYS) o terciario (reseller). Default primario. */
  supportLevel: z.enum(['primario', 'terciario']).default('primario'),
  /** UID del reseller (platformUsers) cuando supportLevel === 'terciario'. */
  resellerUid: z.string().optional(),
  /** Firestore location for the new database (must match project constraints). */
  locationId: z.string().min(2),
  adminEmail: z.string().email(),
  adminPassword: z.string().min(8),
  adminFullName: z.string().min(2),
});

export type ProvisionTenantInput = z.infer<typeof ProvisionInput>;

/** Default seed data for a brand-new tenant database. */
const DEFAULT_LISTS: Record<string, { name: string; items: string[] }> = {
  campaignStatuses: { name: 'Estados de Campaña', items: ['Futura', 'En Campaña', 'Finalizada', 'Archivada'] },
  taskPriorities: { name: 'Prioridades de Tareas', items: ['normal', 'alta', 'urgente'] },
  taskStatuses: { name: 'Estados de Tareas', items: ['pendiente', 'en_curso', 'finalizada', 'archivada'] },
  identificationTypes: { name: 'Tipos de Documento', items: ['cedula_ciudadania', 'cedula_extranjeria', 'pasaporte'] },
  campaignTypes: { name: 'Tipos de Campaña', items: ['presidencia', 'alcaldia', 'gobernacion'] },
};

/** Reads the tenant rules template and binds it to a concrete tenant id. */
function buildTenantRules(tenantId: string): string {
  const template = readFileSync(join(process.cwd(), 'firestore.tenant.rules'), 'utf8');
  return template.replace(/__TENANT_ID__/g, tenantId);
}

/**
 * Provisions a brand-new tenant: dedicated Firestore database, security rules,
 * seed data, and an initial admin user. Idempotency is guarded by the tenant
 * doc id (fails fast if it already exists).
 */
export async function provisionTenant(
  raw: z.input<typeof ProvisionInput>
): Promise<{ success: boolean; tenantId?: string; error?: string }> {
  let parsed: ProvisionTenantInput;
  let caller: { uid: string; email?: string } = { uid: '' };
  try {
    parsed = ProvisionInput.parse(raw);
    caller = await requirePlatformAdmin(parsed.idToken);
  } catch (e: any) {
    return { success: false, error: e?.message || 'Solicitud inválida.' };
  }

  const tenantId = slugify(parsed.displayName);
  if (tenantId.length < 4) {
    return { success: false, error: 'El nombre del tenant es demasiado corto.' };
  }
  const databaseId = `tenant-${tenantId}`;
  const tenantRef = adminDb.collection('tenants').doc(tenantId);

  // Guard against duplicates.
  if ((await tenantRef.get()).exists) {
    return { success: false, error: `Ya existe un tenant con id "${tenantId}".` };
  }

  // Módulos del plan (denormalizados para el gating sin lecturas ni reglas
  // extra). Si el plan aún no existe, se omite → backward-compat: el tenant
  // vería todos los módulos hasta que se le asigne un plan con módulos.
  const planSnap = await adminDb.collection('plans').doc(parsed.plan).get();
  const planData = planSnap.exists
    ? (planSnap.data() as {
        modules?: string[];
        maxUsers?: number;
        maxRoles?: number;
        maxCampaigns?: number;
        maxSmsPerMonth?: number;
        maxWhatsappPerMonth?: number;
        prices?: { monthly?: number; semiannual?: number; annual?: number };
        currency?: string;
      } | undefined)
    : undefined;
  const planModules = planData?.modules;
  const maxUsers = planData?.maxUsers;
  const maxRoles = planData?.maxRoles;
  const maxCampaigns = planData?.maxCampaigns;
  const maxSmsPerMonth = planData?.maxSmsPerMonth;
  const maxWhatsappPerMonth = planData?.maxWhatsappPerMonth;

  // Facturación: monto heredado del plan según el ciclo; el primer ciclo va
  // incluido desde createdAt (paidThrough = createdAt + ciclo → nace "al día").
  const createdAt = new Date().toISOString();
  const cycle = parsed.billingCycle as BillingCycle;
  const billing: TenantBilling = {
    cycle,
    amount: planPriceFor(planData?.prices, cycle),
    currency: (planData?.currency || 'COP').toUpperCase(),
    paidThrough: addCycle(createdAt, cycle),
    status: 'al_dia',
  };

  // Soporte: primario (AXCYS) o terciario (reseller). Si es terciario,
  // denormalizamos el nombre del reseller (usuario de plataforma) para poder
  // mostrarlo sin lecturas extra; validamos que exista y sea de tipo reseller.
  let support: { level: 'primario' | 'terciario'; resellerUid?: string; resellerName?: string } = {
    level: parsed.supportLevel,
  };
  // Contacto denormalizado del reseller para replicar en la base del tenant
  // (settings/support), que es lo que ve el app del tenant en /soporte.
  let resellerContact: { name?: string; email?: string; phone?: string } | undefined;
  if (parsed.supportLevel === 'terciario') {
    const resellerUid = (parsed.resellerUid || '').trim();
    // Endurecimiento: el UID viene del cliente y se usa como id de documento
    // (platformUsers/{uid}). Validamos contra el formato de UID de Firebase Auth
    // (alfanumérico, guion y guion bajo, 1–128) ANTES de construir la ruta, para
    // descartar traversal/segmentos de ruta ("/", ".."), cadenas vacías o valores
    // desproporcionados aunque Firestore ya rechace rutas inválidas.
    if (!resellerUid || !/^[A-Za-z0-9_-]{1,128}$/.test(resellerUid)) {
      return { success: false, error: 'Para la atención por comercializador debes elegir un comercializador válido.' };
    }
    const resellerSnap = await adminDb.collection('platformUsers').doc(resellerUid).get();
    const reseller = resellerSnap.exists
      ? (resellerSnap.data() as {
          firstName?: string;
          lastName?: string;
          userType?: string;
          email?: string;
          phone?: string;
          supportEmail?: string;
          website?: string;
        })
      : undefined;
    if (!reseller || reseller.userType !== 'reseller') {
      return { success: false, error: 'El comercializador seleccionado no es válido.' };
    }
    const resellerName = `${reseller.firstName || ''} ${reseller.lastName || ''}`.trim();
    support = {
      level: 'terciario',
      resellerUid,
      resellerName,
    };
    // Correo de soporte propio del reseller si lo tiene; si no, el de la cuenta.
    const contactEmail = (reseller.supportEmail || '').trim() || reseller.email;
    resellerContact = {
      name: resellerName,
      ...(contactEmail ? { email: contactEmail } : {}),
      ...(reseller.phone ? { phone: reseller.phone } : {}),
      ...(reseller.website ? { web: reseller.website } : {}),
    };
  }

  // 0) Register as provisioning so the UI can reflect progress.
  await tenantRef.set({
    displayName: parsed.displayName,
    companyName: parsed.companyName,
    ...(parsed.city ? { city: parsed.city } : {}),
    country: parsed.country,
    representative: {
      fullName: parsed.representativeFullName,
      idType: parsed.representativeIdType,
      idNumber: parsed.representativeIdNumber,
      phone: parsed.representativePhone,
      email: parsed.representativeEmail,
    },
    // Estado legal inicial (las versiones requeridas se fijan tras sembrar el
    // catálogo, más abajo). Aún sin aceptar (el admin acepta en su 1er ingreso).
    legal: { country: parsed.country },
    plan: parsed.plan,
    ...(Array.isArray(planModules) ? { planModules } : {}),
    ...(typeof maxUsers === 'number' ? { maxUsers } : {}),
    ...(typeof maxRoles === 'number' ? { maxRoles } : {}),
    ...(typeof maxCampaigns === 'number' ? { maxCampaigns } : {}),
    ...(typeof maxSmsPerMonth === 'number' ? { maxSmsPerMonth } : {}),
    ...(typeof maxWhatsappPerMonth === 'number' ? { maxWhatsappPerMonth } : {}),
    billing,
    paymentMethod: parsed.paymentMethod,
    support,
    databaseId,
    ownerUid: '',
    createdAt,
    status: 'provisioning' as TenantStatus,
  });

  try {
    // 1) Create the dedicated database and wait until it is usable.
    const opName = await createFirestoreDatabase(databaseId, parsed.locationId);
    await waitForOperation(opName);

    // 2) Deploy the tenant security rules bound to this tenant id.
    await deployFirestoreRules(databaseId, buildTenantRules(tenantId));

    // 3) Create the initial admin Auth user.
    const userRecord = await adminAuth.createUser({
      email: parsed.adminEmail,
      password: parsed.adminPassword,
      displayName: parsed.adminFullName,
      emailVerified: false,
      disabled: false,
    });

    // 4) Seed the tenant database (admin role, admin profile, default lists).
    const db = getTenantDb(databaseId);
    const batch = db.batch();

    // El rol fundador "Admin" lleva POR DEFECTO todos los permisos de los
    // MÓDULOS DEL PLAN (no todo el catálogo). Si el plan aún no denormalizó
    // módulos (backward-compat: ve todo), se usan todos los módulos conocidos.
    batch.set(db.collection('roles').doc('admin'), {
      name: 'Admin',
      permissions: adminPermissionsForModules(
        Array.isArray(planModules) ? planModules : ALL_MODULE_KEYS
      ),
      status: 'activo',
    });

    const [firstName, ...rest] = (parsed.adminFullName || 'Admin').split(' ');
    batch.set(db.collection('users').doc(userRecord.uid), {
      firstName,
      lastName: rest.join(' '),
      email: parsed.adminEmail,
      roleId: 'admin',
      idType: 'admin',
      idNumber: '00000000',
      phone: '0000000000',
      cityIds: [],
      campaignIds: [],
      avatar: `https://picsum.photos/seed/${userRecord.uid}/100/100`,
      status: 'activo',
    });

    for (const [key, value] of Object.entries(DEFAULT_LISTS)) {
      batch.set(db.collection('lists').doc(key), value);
    }

    // Config legal del tenant: la lee el gate del cliente (AppShell) para saber
    // qué documentos aplican y si ya fueron aceptados. Nace SIN aceptar.
    batch.set(db.collection('settings').doc('legal'), {
      country: parsed.country,
      companyName: parsed.companyName,
      representativeName: parsed.representativeFullName,
      dataRegion: parsed.locationId,
    });

    // Contacto de soporte replicado en la base del tenant: lo lee /soporte.
    // Primario → config de AXCYS (platformConfig/support); terciario → datos
    // denormalizados del reseller.
    const axcysSupportSnap = await adminDb.collection('platformConfig').doc('support').get();
    batch.set(
      db.collection('settings').doc('support'),
      buildTenantSupportDoc(parsed.supportLevel, {
        axcys: axcysSupportSnap.exists ? axcysSupportSnap.data() : undefined,
        reseller: resellerContact,
      })
    );

    await batch.commit();

    // Sembrar los documentos legales vigentes desde el catálogo (publica v1 del
    // país si aún no existe) y fijar las versiones requeridas + sello.
    // Best-effort: un fallo aquí NO revierte el tenant ya creado; el operador
    // puede activarlo luego con "Activar / configurar legal".
    try {
      const { requiredVersions, requiredVersion } = await seedTenantLegalFromCatalog(db, parsed.country);
      await db.collection('settings').doc('legal').set({ requiredVersions, requiredVersion }, { merge: true });
      await tenantRef.set(
        { legal: { country: parsed.country, requiredVersions, requiredVersion } },
        { merge: true }
      );
    } catch (e: any) {
      console.error(`provisionTenant: no se pudo sembrar legal de "${tenantId}":`, e?.message);
    }

    // Sembrar la GEOGRAFÍA del tenant desde el catálogo global del país elegido
    // (país → departamentos → ciudades con lat/lng). Best-effort: requiere que el
    // país esté cargado en el catálogo (admin → Ubicación). El tenant solo podrá
    // activar/desactivar; no crea ni borra.
    try {
      const geo = await seedTenantGeographyFromCatalog(db, parsed.country);
      if (geo.seeded === 0 && !geo.skipped) {
        console.warn(`provisionTenant: catálogo de "${parsed.country}" vacío o no cargado; geografía sin sembrar para "${tenantId}".`);
      }
    } catch (e: any) {
      console.error(`provisionTenant: no se pudo sembrar geografía de "${tenantId}":`, e?.message);
    }

    // 5) Bind the admin user to this tenant via custom claims.
    await setTenantClaims(userRecord.uid, tenantId, 'admin');

    // 6) Mark active.
    await tenantRef.update({ status: 'active' as TenantStatus, ownerUid: userRecord.uid });

    await logPlatformAudit(caller, 'tenant:create', { tenantId, plan: parsed.plan });
    return { success: true, tenantId };
  } catch (error: any) {
    console.error(`Provisioning failed for tenant "${tenantId}":`, error?.message);
    void logSystem('tenant_provision_failed', { tenantId, error: error?.message || 'error' });
    // Leave a clear failed state for operator remediation (DB/user may need cleanup).
    await tenantRef.update({ status: 'failed' as TenantStatus }).catch(() => {});
    return { success: false, error: error?.message || 'Falló el aprovisionamiento del tenant.' };
  }
}

/** Updates a tenant's branding (logos / images / colors). Control Plane only. */
export async function updateTenantBranding(input: {
  idToken: string;
  tenantId: string;
  branding: {
    primaryColor?: string;
    accentColor?: string;
    sidebarColor?: string;
    logoUrl?: string;
    // La imagen de login es GLOBAL (settings/branding en (default)), no por
    // tenant. Se gestiona en /admin/branding.
  };
}): Promise<{ success: boolean; error?: string }> {
  try {
    await requirePlatformAdmin(input.idToken);
    // Drop undefined keys so we never overwrite with undefined.
    const branding = Object.fromEntries(
      Object.entries(input.branding).filter(([, v]) => v !== undefined && v !== '')
    );
    await adminDb.collection('tenants').doc(input.tenantId).set({ branding }, { merge: true });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar el branding.' };
  }
}

/**
 * Asigna (o cambia) el plan de un tenant y DENORMALIZA sus módulos
 * (`planModules`) desde el documento del plan. Solo operador de plataforma.
 */
export async function changeTenantPlan(input: {
  idToken: string;
  tenantId: string;
  plan: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const planSnap = await adminDb.collection('plans').doc(input.plan).get();
    if (!planSnap.exists) return { success: false, error: 'El plan seleccionado no existe.' };
    const planData = planSnap.data() as {
      modules?: string[];
      maxUsers?: number;
      maxRoles?: number;
      maxCampaigns?: number;
      maxSmsPerMonth?: number;
      maxWhatsappPerMonth?: number;
      prices?: { monthly?: number; semiannual?: number; annual?: number };
      currency?: string;
    } | undefined;
    const modules = planData?.modules || [];
    const maxUsers = planData?.maxUsers ?? 0;
    const maxRoles = planData?.maxRoles ?? 0;
    const maxCampaigns = planData?.maxCampaigns ?? 0;
    const maxSmsPerMonth = planData?.maxSmsPerMonth ?? 0;
    const maxWhatsappPerMonth = planData?.maxWhatsappPerMonth ?? 0;

    // Recalcular el monto de facturación con el precio del nuevo plan para el
    // ciclo ACTUAL del tenant (sin tocar paidThrough ni el estado).
    const tenantRef = adminDb.collection('tenants').doc(input.tenantId);
    const tenantSnap = await tenantRef.get();
    const tenantData = tenantSnap.data() as
      | { billing?: { cycle?: BillingCycle }; databaseId?: string }
      | undefined;
    const currentCycle = tenantData?.billing?.cycle;
    const billingUpdate = currentCycle
      ? { 'billing.amount': planPriceFor(planData?.prices, currentCycle), 'billing.currency': (planData?.currency || 'COP').toUpperCase() }
      : {};

    await tenantRef.update({ plan: input.plan, planModules: modules, maxUsers, maxRoles, maxCampaigns, maxSmsPerMonth, maxWhatsappPerMonth, ...billingUpdate });

    // Al cambiar el plan cambian los módulos: recomputar el rol Admin (set
    // completo del nuevo plan) y PODAR los demás roles a los módulos vigentes.
    // Best-effort: un fallo aquí no revierte el cambio de plan (ya persistido),
    // pero se registra para remediación manual (botón "Sincronizar permisos").
    let rolesResynced = 0;
    const databaseId = tenantData?.databaseId;
    if (databaseId && databaseId !== '(default)') {
      try {
        rolesResynced = await resyncTenantRoles(getTenantDb(databaseId), modules);
      } catch (e: any) {
        console.error(`changeTenantPlan: no se pudieron resync los roles de "${input.tenantId}":`, e?.message);
      }
    }

    await logPlatformAudit(caller, 'tenant:change_plan', { tenantId: input.tenantId, plan: input.plan, rolesResynced });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo cambiar el plan.' };
  }
}

/**
 * ACTIVAR / CONFIGURAR LEGAL para un tenant (migración de tenants existentes).
 *
 * Los tenants creados antes del módulo legal no tienen `settings/legal`, por lo
 * que su página /legal no puede mostrar documentos ni activar el gate. Esta
 * acción la SIEMBRA eligiendo el país:
 *   - escribe `settings/legal` en la base del tenant (país + razón social +
 *     representante + región de datos + versión vigente), SIN marcar aceptación
 *     (el admin del tenant debe aceptar en su primer ingreso);
 *   - denormaliza `legal` en el Control Plane para el panel del operador.
 *
 * Idempotente: si ya existe una aceptación vigente para el MISMO país, se
 * preserva; si cambia el país, se invalida (los documentos aplicables cambian y
 * deben re-aceptarse). Solo operador de plataforma.
 */
export async function activateTenantLegal(input: {
  idToken: string;
  tenantId: string;
  country: 'CO' | 'MX' | 'AR' | 'SV' | 'GT';
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);

    const parsedCountry = z.enum(['CO', 'MX', 'AR', 'SV', 'GT']).parse(input.country);
    // Validar el id del tenant (evita que un '/' resuelva otra ruta de documento).
    const tenantId = z.string().regex(/^[a-z0-9-]+$/, 'tenantId inválido').parse(input.tenantId);

    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const tenantSnap = await tenantRef.get();
    if (!tenantSnap.exists) return { success: false, error: 'El tenant no existe.' };
    const tenant = tenantSnap.data() as
      | {
          databaseId?: string;
          companyName?: string;
          displayName?: string;
          representative?: { fullName?: string };
        }
      | undefined;

    const databaseId = tenant?.databaseId;
    if (!databaseId || databaseId === '(default)') {
      return { success: false, error: 'El tenant no tiene una base dedicada válida.' };
    }
    const db = getTenantDb(databaseId);

    // Config legal actual (para preservar/invalidar la aceptación y la región).
    const legalSnap = await db.collection('settings').doc('legal').get();
    const prev = legalSnap.exists
      ? (legalSnap.data() as
          | {
              country?: string;
              dataRegion?: string;
              acceptedVersions?: Record<string, number>;
              acceptedVersion?: string;
              acceptedAt?: string;
              acceptedByUid?: string;
              acceptedByName?: string;
            }
          | undefined)
      : undefined;

    const companyName = tenant?.companyName || tenant?.displayName || '';
    const representativeName = tenant?.representative?.fullName || '';

    // Sembrar/actualizar documentos vigentes desde el catálogo (publica v1 del
    // país si hace falta) y fijar las versiones requeridas + sello.
    const { requiredVersions, requiredVersion } = await seedTenantLegalFromCatalog(db, parsedCountry);

    // Preservar la aceptación solo si NO cambia el país y el sello aceptado sigue
    // coincidiendo con el requerido (misma versión); si no, se invalida.
    const sameCountry = prev?.country === parsedCountry;
    const keepAcceptance = sameCountry && !!prev?.acceptedVersion && prev.acceptedVersion === requiredVersion;

    // Escritura COMPLETA de settings/legal (no merge) para no arrastrar una
    // aceptación obsoleta cuando cambia el país o la versión.
    const legalDoc: Record<string, unknown> = {
      country: parsedCountry,
      companyName,
      representativeName,
      requiredVersions,
      requiredVersion,
      ...(prev?.dataRegion ? { dataRegion: prev.dataRegion } : {}),
      ...(keepAcceptance
        ? {
            acceptedVersions: prev!.acceptedVersions,
            acceptedVersion: prev!.acceptedVersion,
            acceptedAt: prev!.acceptedAt,
            acceptedByUid: prev!.acceptedByUid,
            acceptedByName: prev!.acceptedByName,
          }
        : {}),
    };
    await db.collection('settings').doc('legal').set(legalDoc);

    // Denormalizar al Control Plane (reemplaza el campo `legal` completo).
    await tenantRef.update({
      country: parsedCountry,
      legal: {
        country: parsedCountry,
        requiredVersions,
        requiredVersion,
        ...(keepAcceptance
          ? {
              acceptedVersions: prev!.acceptedVersions,
              acceptedVersion: prev!.acceptedVersion,
              acceptedAt: prev!.acceptedAt,
              acceptedByName: prev!.acceptedByName,
            }
          : {}),
      },
    });

    await logPlatformAudit(caller, 'tenant:activate_legal', {
      tenantId: input.tenantId,
      country: parsedCountry,
      acceptancePreserved: keepAcceptance,
    });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo activar la configuración legal.' };
  }
}

/**
 * MIGRACIÓN / RE-SYNC: alinea los permisos de los roles de CADA tenant con los
 * MÓDULOS DE SU PLAN (denormalizados en `planModules`). Para cada tenant:
 *   - rol `admin` → set COMPLETO del plan (gana los módulos que faltaban, p. ej.
 *     Comunicación → `message:*`/`whatsapp:*`, y pierde los que el plan ya no
 *     incluye);
 *   - demás roles → se PODAN a los módulos vigentes.
 * Es necesaria porque los permisos NO se propagan automáticamente a roles ya
 * creados. Es idempotente (omite escrituras no-op) y salta tenants sin base
 * provisionada. Solo operador de plataforma.
 *
 * `updated` = nº de tenants con al menos un rol modificado.
 */
export async function syncAdminRolePermissions(input: {
  idToken: string;
}): Promise<{ success: boolean; updated?: number; scanned?: number; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const tenantsSnap = await adminDb.collection('tenants').get();
    let updated = 0;
    let scanned = 0;
    for (const tenantDoc of tenantsSnap.docs) {
      const data = tenantDoc.data() as { databaseId?: string; planModules?: string[] } | undefined;
      const databaseId = data?.databaseId;
      if (!databaseId || databaseId === '(default)') continue; // sin DB provisionada
      scanned++;
      // Sin planModules denormalizados (backward-compat: ve todo) → todos los módulos.
      const modules = Array.isArray(data?.planModules) ? data!.planModules : ALL_MODULE_KEYS;
      try {
        const changed = await resyncTenantRoles(getTenantDb(databaseId), modules);
        if (changed > 0) updated++;
      } catch {
        // tenant sin DB accesible o sin roles → se omite silenciosamente
      }
    }
    await logPlatformAudit(caller, 'tenant:sync_admin_permissions', { scanned, updated });
    return { success: true, updated, scanned };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudieron sincronizar los permisos.' };
  }
}

/**
 * MIGRACIÓN: re-despliega la PLANTILLA de reglas (`firestore.tenant.rules`,
 * con `__TENANT_ID__` sustituido) a la base dedicada de CADA tenant. Es
 * necesaria cuando se añaden colecciones/permisos nuevos a la plantilla (p. ej.
 * el módulo `caseo`): los tenants ya aprovisionados conservan el ruleset viejo
 * y Firestore les deniega las colecciones nuevas hasta re-desplegar. Idempotente.
 * Omite tenants sin base dedicada (`(default)`). Solo operador de plataforma.
 */
export async function redeployTenantRules(input: {
  idToken: string;
}): Promise<{ success: boolean; updated?: number; scanned?: number; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const tenantsSnap = await adminDb.collection('tenants').get();
    let updated = 0;
    let scanned = 0;
    for (const tenantDoc of tenantsSnap.docs) {
      const databaseId = (tenantDoc.data() as { databaseId?: string } | undefined)?.databaseId;
      if (!databaseId || databaseId === '(default)') continue; // reglas legacy van por firebase.json
      scanned++;
      try {
        await deployFirestoreRules(databaseId, buildTenantRules(tenantDoc.id));
        updated++;
      } catch (e: any) {
        console.error(`redeployTenantRules: fallo en "${tenantDoc.id}":`, e?.message);
      }
    }
    await logPlatformAudit(caller, 'tenant:redeploy_rules', { scanned, updated });
    return { success: true, updated, scanned };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudieron redesplegar las reglas.' };
  }
}

/**
 * Siembra datos FICTICIOS en un tenant (presentación a clientes). Corre en el
 * servidor con el Admin SDK sobre la base dedicada del tenant. Solo operador de
 * plataforma. El `wipe` (borrar antes) SOLO se permite en tenants cuyo id
 * contenga "demo", para no vaciar por accidente a un cliente real.
 */
export async function seedDemoTenant(input: {
  idToken: string;
  tenantId: string;
  voters?: number;
  wipe?: boolean;
}): Promise<{ success: boolean; summary?: string; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    // Solo tenants DEMO: evita contaminar un cliente real con datos ficticios.
    if (!input.tenantId.toLowerCase().includes('demo')) {
      return { success: false, error: 'Solo se pueden sembrar datos demo en tenants cuyo id contenga "demo".' };
    }
    const snap = await adminDb.collection('tenants').doc(input.tenantId).get();
    if (!snap.exists) return { success: false, error: 'El tenant no existe.' };
    const data = snap.data() as { databaseId?: string; status?: string } | undefined;
    if (!data?.databaseId || data.databaseId === '(default)') {
      return { success: false, error: 'El tenant no tiene una base dedicada válida (¿aprovisionamiento incompleto?).' };
    }
    if (data.status !== 'active') {
      return { success: false, error: 'El tenant debe estar activo para sembrar datos.' };
    }
    const wipe = !!input.wipe;
    const db = getTenantDb(data.databaseId);
    const res = await seedDemoData(db, { voters: input.voters, wipe });
    await logPlatformAudit(caller, 'tenant:seed_demo', { tenantId: input.tenantId, wipe, summary: res.summary });
    return { success: true, summary: res.summary };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo sembrar datos demo.' };
  }
}

/**
 * Actualiza datos editables del tenant (nombre visible, empresa, ciudad). No
 * toca id/base de datos/plan/estado. Útil para asignar la ciudad a tenants
 * creados antes del campo. Solo operador de plataforma.
 */
export async function updateTenant(input: {
  idToken: string;
  tenantId: string;
  displayName?: string;
  companyName?: string;
  city?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const update: Record<string, unknown> = {};
    if (typeof input.displayName === 'string' && input.displayName.trim().length >= 2) update.displayName = input.displayName.trim();
    if (typeof input.companyName === 'string' && input.companyName.trim().length >= 2) update.companyName = input.companyName.trim();
    if (typeof input.city === 'string') update.city = input.city; // permite fijar o limpiar
    if (Object.keys(update).length === 0) return { success: true };

    await adminDb.collection('tenants').doc(input.tenantId).update(update);
    await logPlatformAudit(caller, 'tenant:update_info', { tenantId: input.tenantId, ...update });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar el tenant.' };
  }
}

/** Activates or deactivates a tenant. Deactivating blocks its users at login. */
export async function setTenantStatus(input: {
  idToken: string;
  tenantId: string;
  status: Extract<TenantStatus, 'active' | 'inactive'>;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);

    // No se puede ACTIVAR un tenant con facturación vencida: hay que registrar el
    // pago (que lo reactiva). Evita el conflicto de activarlo aquí y que el
    // barrido de cobros lo vuelva a suspender.
    if (input.status === 'active') {
      const snap = await adminDb.collection('tenants').doc(input.tenantId).get();
      const billing = (snap.data() as { billing?: TenantBilling } | undefined)?.billing;
      if (billing && isOverdue(billing.paidThrough)) {
        return {
          success: false,
          error: 'No se puede activar: la facturación está vencida. Registra el pago en Facturación y el tenant se reactivará automáticamente.',
        };
      }
    }

    await adminDb.collection('tenants').doc(input.tenantId).update({ status: input.status });
    await logPlatformAudit(caller, 'tenant:set_status', { tenantId: input.tenantId, status: input.status });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar el estado del tenant.' };
  }
}

/**
 * Assigns (or reassigns) an existing Auth user to a tenant with a role.
 * Enforces the "one active tenant per user" rule: clears prior claims first.
 */
export async function assignUserToTenant(input: {
  idToken: string;
  uid: string;
  tenantId: string;
  roleId: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    await requirePlatformAdmin(input.idToken);
    await clearTenantClaims(input.uid);
    await setTenantClaims(input.uid, input.tenantId, input.roleId);
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo asignar el usuario al tenant.' };
  }
}

/**
 * DESTRUCTIVO: elimina un tenant por completo.
 *   1) borra su base de datos dedicada (y TODOS sus datos),
 *   2) borra el usuario admin dueño en Auth (si existe),
 *   3) borra el documento del registro en `(default)/tenants/{id}`.
 *
 * Es best-effort en los pasos 1 y 2 (si la DB o el usuario ya no existen se
 * continúa), pero SIEMPRE elimina el documento de registro al final.
 * Solo invocable por un operador de plataforma.
 */
export async function deleteTenant(input: {
  idToken: string;
  tenantId: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);

    const ref = adminDb.collection('tenants').doc(input.tenantId);
    const snap = await ref.get();
    if (!snap.exists) {
      return { success: false, error: 'El tenant no existe.' };
    }
    const data = snap.data() as { databaseId?: string; ownerUid?: string } | undefined;

    // 1) Borrar la base de datos dedicada (asíncrono).
    if (data?.databaseId && data.databaseId !== '(default)') {
      try {
        const opName = await deleteFirestoreDatabase(data.databaseId);
        if (opName) await waitForOperation(opName);
      } catch (e: any) {
        console.error(`No se pudo borrar la DB "${data.databaseId}":`, e?.message);
        // No abortamos: puede que la DB no exista (tenant a medio aprovisionar).
      }
    }

    // 2) Borrar el usuario admin dueño en Auth (si lo hubo).
    if (data?.ownerUid) {
      try {
        await adminAuth.deleteUser(data.ownerUid);
      } catch (e: any) {
        console.error(`No se pudo borrar el usuario ${data.ownerUid}:`, e?.message);
      }
    }

    // 3) Borrar el registro del tenant.
    await ref.delete();

    await logPlatformAudit(caller, 'tenant:delete', { tenantId: input.tenantId });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo eliminar el tenant.' };
  }
}
