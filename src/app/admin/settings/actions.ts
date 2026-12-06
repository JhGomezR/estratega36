'use server';

/**
 * Control Plane — configuración de la plataforma. Guarda ajustes globales en
 * `(default)/platformConfig/{doc}`. Solo operadores de plataforma. El acceso es
 * por Admin SDK (Server Actions), así que no requiere reglas de cliente.
 *
 * El tipo `BillingConfig`, sus defaults y el normalizador viven en
 * `@/lib/billing-config` (módulo PURO) para poder compartirse con el cron de
 * recordatorios (`@/lib/billing-reminders`), que no puede importar desde un
 * módulo 'use server'.
 */

import { adminDb } from '@/firebase/admin';
import { requirePlatformAdmin } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import { normalizeBillingConfig, type BillingConfig } from '@/lib/billing-config';

export type { BillingConfig } from '@/lib/billing-config';

export async function getBillingConfig(input: { idToken: string }): Promise<{ config?: BillingConfig; error?: string }> {
  try {
    await requirePlatformAdmin(input.idToken);
    const snap = await adminDb.collection('platformConfig').doc('billing').get();
    return { config: normalizeBillingConfig(snap.exists ? snap.data() : undefined) };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo cargar la configuración.' };
  }
}

export async function saveBillingConfig(input: { idToken: string; config: BillingConfig }): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const clean = normalizeBillingConfig(input.config);
    await adminDb.collection('platformConfig').doc('billing').set(clean, { merge: true });
    await logPlatformAudit(caller, 'config:billing_update', {
      sweepEnabled: clean.sweepEnabled,
      remindersEnabled: clean.remindersEnabled,
      frequency: clean.frequency,
      notifyDaysBefore: clean.notifyDaysBefore,
    });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo guardar la configuración.' };
  }
}
