'use server';

/**
 * Control Plane — configuración de la integración de MENSAJERÍA (Inalambria) y
 * panel de uso. La API key se captura desde la UI y se guarda CIFRADA en reposo
 * (`integrations/inalambria.apiKeyCipher`). El saldo/historial de Inalambria son
 * GLOBALES (cuenta única); el uso por tenant sale de nuestros contadores.
 */

import { adminDb, getTenantDb } from '@/firebase/admin';
import { requirePlatformPermission } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import { encryptSecret } from '@/lib/crypto';
import { getInalambriaConfig, getInalambriaApiKey, getBalance, type Balance } from '@/lib/inalambria';
import { monthKeyTZ } from '@/lib/tz';
import type { InalambriaConfig } from '@/lib/types';

export interface MessagingAdminView {
  configured: boolean;
  apiKeyLast4?: string;
  sender?: string;
  defaultCountry?: string;
  geofenceRadiusKm?: number;
  verifiedAt?: string;
  balance?: Balance | null;
  balanceError?: string;
}

export async function getMessagingAdmin(input: { idToken: string }): Promise<{ view?: MessagingAdminView; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'messaging:read');
    const cfg = await getInalambriaConfig();
    const view: MessagingAdminView = {
      configured: !!cfg?.configured,
      apiKeyLast4: cfg?.apiKeyLast4,
      sender: cfg?.sender,
      defaultCountry: cfg?.defaultCountry,
      geofenceRadiusKm: cfg?.geofenceRadiusKm,
      verifiedAt: cfg?.verifiedAt,
      balance: null,
    };
    if (cfg?.configured) {
      try {
        const apiKey = await getInalambriaApiKey();
        view.balance = await getBalance(apiKey);
      } catch (e: any) {
        view.balanceError = e?.message || 'No se pudo consultar el saldo.';
      }
    }
    return { view };
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }
}

export async function saveMessagingConfig(input: {
  idToken: string;
  apiKey?: string;
  sender?: string;
  defaultCountry?: string;
  geofenceRadiusKm?: number;
}): Promise<{ success?: boolean; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'messaging:update');
    const upd: Partial<InalambriaConfig> = {};
    if (typeof input.sender === 'string') upd.sender = input.sender.trim();
    if (typeof input.defaultCountry === 'string') upd.defaultCountry = input.defaultCountry.trim().toUpperCase();
    if (typeof input.geofenceRadiusKm === 'number' && input.geofenceRadiusKm >= 0) {
      upd.geofenceRadiusKm = input.geofenceRadiusKm;
    }
    if (input.apiKey && input.apiKey.trim()) {
      const key = input.apiKey.trim();
      upd.apiKeyCipher = encryptSecret(key); // cifrado AES-256-GCM en reposo
      upd.apiKeyLast4 = key.slice(-4);
      upd.configured = true;
    }
    await adminDb.collection('integrations').doc('inalambria').set(upd, { merge: true });
    await logPlatformAudit(caller, 'messaging:config_update', { changedKey: !!(input.apiKey && input.apiKey.trim()) });
    return { success: true };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo guardar la configuración.' };
  }
}

export async function testMessagingConnection(input: { idToken: string }): Promise<{ ok?: boolean; balance?: Balance; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'messaging:update');
    const apiKey = await getInalambriaApiKey();
    const balance = await getBalance(apiKey);
    await adminDb.collection('integrations').doc('inalambria').set({ verifiedAt: new Date().toISOString() }, { merge: true });
    return { ok: true, balance };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo conectar con Inalambria.' };
  }
}

export interface TenantUsageRow {
  tenantId: string;
  name: string;
  limit: number; // 0 = ilimitado
  reserved: number;
  sent: number;
}

export async function getUsageByTenant(input: { idToken: string }): Promise<{ rows?: TenantUsageRow[]; month?: string; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'messaging:read');
    const month = monthKeyTZ(new Date().toISOString());
    const tenants = await adminDb.collection('tenants').get();
    const rows: TenantUsageRow[] = [];
    for (const t of tenants.docs) {
      const data = t.data() as { displayName?: string; databaseId?: string; maxSmsPerMonth?: number; planModules?: string[] };
      if (Array.isArray(data.planModules) && !data.planModules.includes('messaging_sms')) continue;
      if (!data.databaseId) continue;
      let reserved = 0;
      let sent = 0;
      try {
        const db = getTenantDb(data.databaseId);
        const snap = await db.collection('messaging').doc(`usage-${month}`).get();
        const u = snap.data() as { smsReserved?: number; smsSent?: number } | undefined;
        reserved = u?.smsReserved ?? 0;
        sent = u?.smsSent ?? 0;
      } catch {
        /* tenant sin datos de mensajería todavía */
      }
      rows.push({ tenantId: t.id, name: data.displayName || t.id, limit: data.maxSmsPerMonth ?? 0, reserved, sent });
    }
    rows.sort((a, b) => b.reserved - a.reserved);
    return { rows, month };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo cargar el uso por tenant.' };
  }
}
