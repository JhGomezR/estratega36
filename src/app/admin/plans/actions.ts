'use server';

/**
 * Control Plane — gestión de PLANES. Un plan define qué módulos habilita para
 * los tenants que lo tienen. Solo invocable por operadores de plataforma.
 */

import { z } from 'zod';
import { adminDb, getTenantDb } from '@/firebase/admin';
import { requirePlatformAdmin } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import { planPriceFor, type BillingCycle } from '@/lib/billing';
import { slugify } from '@/lib/slug';
import { APP_MODULES } from '@/lib/types';
import { resyncTenantRoles } from '@/firebase/role-sync';

const VALID_MODULES = APP_MODULES.map((m) => m.key) as string[];

const PlanInput = z.object({
  idToken: z.string().min(1),
  /** Presente al editar; ausente al crear (se deriva del nombre). */
  planId: z.string().optional(),
  name: z.string().min(2),
  description: z.string().optional(),
  modules: z.array(z.string()),
  /** Límites del tenant. 0 = ilimitado. */
  maxUsers: z.number().int().min(0).optional(),
  maxRoles: z.number().int().min(0).optional(),
  maxCampaigns: z.number().int().min(0).optional(),
  /** Cupo de SMS por mes. 0 = ilimitado. */
  maxSmsPerMonth: z.number().int().min(0).optional(),
  /** Cupo de mensajes de WhatsApp por mes. 0 = ilimitado. */
  maxWhatsappPerMonth: z.number().int().min(0).optional(),
  /** Precios por ciclo (0/ausente = sin precio definido). */
  prices: z
    .object({
      monthly: z.number().min(0).optional(),
      semiannual: z.number().min(0).optional(),
      annual: z.number().min(0).optional(),
    })
    .optional(),
  currency: z.string().optional(),
  status: z.enum(['activo', 'inactivo']).default('activo'),
});

export async function upsertPlan(
  raw: z.infer<typeof PlanInput>
): Promise<{ success: boolean; id?: string; error?: string }> {
  try {
    const data = PlanInput.parse(raw);
    const caller = await requirePlatformAdmin(data.idToken);

    const modules = [...new Set(data.modules.filter((m) => VALID_MODULES.includes(m)))];
    const maxUsers = data.maxUsers ?? 0;
    const maxRoles = data.maxRoles ?? 0;
    const maxCampaigns = data.maxCampaigns ?? 0;
    const maxSmsPerMonth = data.maxSmsPerMonth ?? 0;
    const maxWhatsappPerMonth = data.maxWhatsappPerMonth ?? 0;
    const id = data.planId || slugify(data.name);
    if (!id) return { success: false, error: 'Nombre de plan inválido.' };

    const prices = {
      monthly: data.prices?.monthly ?? 0,
      semiannual: data.prices?.semiannual ?? 0,
      annual: data.prices?.annual ?? 0,
    };
    const currency = (data.currency || 'COP').toUpperCase();

    await adminDb.collection('plans').doc(id).set(
      {
        name: data.name,
        description: data.description || '',
        modules,
        maxUsers,
        maxRoles,
        maxCampaigns,
        maxSmsPerMonth,
        maxWhatsappPerMonth,
        prices,
        currency,
        status: data.status,
      },
      { merge: true }
    );

    // `planModules` y los límites están DENORMALIZADOS en cada tenant, así que
    // editar el plan no basta: hay que reescribir la copia de los tenants que ya
    // lo tienen. El provider está suscrito en vivo al doc del tenant, por lo que
    // el cambio se refleja sin necesidad de re-login.
    const affected = await adminDb.collection('tenants').where('plan', '==', id).get();
    if (!affected.empty) {
      const batch = adminDb.batch();
      affected.docs.forEach((d) => {
        const upd: Record<string, unknown> = { planModules: modules, maxUsers, maxRoles, maxCampaigns, maxSmsPerMonth, maxWhatsappPerMonth };
        // Propagar el precio al monto de facturación del tenant según SU ciclo.
        const cycle = (d.data() as { billing?: { cycle?: BillingCycle } })?.billing?.cycle;
        if (cycle) {
          upd['billing.amount'] = planPriceFor(prices, cycle);
          upd['billing.currency'] = currency;
        }
        batch.update(d.ref, upd);
      });
      await batch.commit();

      // Cambiar los módulos del plan cambia los permisos derivados: para cada
      // tenant afectado, recomputar el rol Admin (set completo del plan) y PODAR
      // los demás roles a los módulos vigentes. Best-effort por tenant: un fallo
      // no revierte la actualización del plan (ya persistida).
      await Promise.all(
        affected.docs.map(async (d) => {
          const databaseId = (d.data() as { databaseId?: string })?.databaseId;
          if (!databaseId || databaseId === '(default)') return;
          try {
            await resyncTenantRoles(getTenantDb(databaseId), modules);
          } catch (e: any) {
            console.error(`upsertPlan: no se pudieron resync los roles de "${d.id}":`, e?.message);
          }
        })
      );
    }

    await logPlatformAudit(caller, data.planId ? 'plan:update' : 'plan:create', { planId: id, name: data.name });
    return { success: true, id };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo guardar el plan.' };
  }
}

export async function deletePlan(input: {
  idToken: string;
  planId: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    await adminDb.collection('plans').doc(input.planId).delete();
    await logPlatformAudit(caller, 'plan:delete', { planId: input.planId });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo eliminar el plan.' };
  }
}

/** Crea (idempotente) los 3 planes por defecto, ya con módulos GRANULARES.
 *  Son solo ejemplos editables: el operador arma cada plan a la carta para
 *  cobrar por módulo adicional. La base de administración (roles/usuarios/
 *  configuración) va en TODOS para que el admin del tenant pueda operar. */
export async function seedDefaultPlans(input: {
  idToken: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    await requirePlatformAdmin(input.idToken);
    const ADMIN_BASE = ['admin_roles', 'admin_users', 'admin_settings'];
    type Seed = { name: string; modules: string[]; maxUsers: number; maxRoles: number; maxCampaigns: number; maxSmsPerMonth: number; maxWhatsappPerMonth: number; prices: { monthly: number; semiannual: number; annual: number } };
    const defaults: Record<string, Seed> = {
      basico: {
        name: 'Básico',
        modules: ['campaigns', 'voters', 'messaging_sms', ...ADMIN_BASE],
        maxUsers: 5,
        maxRoles: 3,
        maxCampaigns: 1,
        maxSmsPerMonth: 500,
        maxWhatsappPerMonth: 0,
        prices: { monthly: 50000, semiannual: 270000, annual: 480000 },
      },
      estratega: {
        name: 'Estratega',
        modules: [
          'campaigns', 'voters', 'voters_map', 'network', 'messaging_sms',
          'activities_calendar', 'activities_calls', 'activities_tasks',
          'admin_cities', 'admin_forms', ...ADMIN_BASE,
        ],
        maxUsers: 20,
        maxRoles: 8,
        maxCampaigns: 5,
        maxSmsPerMonth: 5000,
        maxWhatsappPerMonth: 0,
        prices: { monthly: 120000, semiannual: 650000, annual: 1200000 },
      },
      // El plan tope habilita TODO (incluida la Comunicación: SMS + WhatsApp) y
      // sin límites (0 = ilimitado).
      '360': { name: '360', modules: VALID_MODULES, maxUsers: 0, maxRoles: 0, maxCampaigns: 0, maxSmsPerMonth: 0, maxWhatsappPerMonth: 0, prices: { monthly: 250000, semiannual: 1400000, annual: 2600000 } },
    };
    const batch = adminDb.batch();
    for (const [id, p] of Object.entries(defaults)) {
      batch.set(
        adminDb.collection('plans').doc(id),
        { name: p.name, description: '', modules: p.modules, maxUsers: p.maxUsers, maxRoles: p.maxRoles, maxCampaigns: p.maxCampaigns, maxSmsPerMonth: p.maxSmsPerMonth, maxWhatsappPerMonth: p.maxWhatsappPerMonth, prices: p.prices, currency: 'COP', status: 'activo' },
        { merge: true }
      );
    }
    await batch.commit();
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudieron crear los planes por defecto.' };
  }
}
