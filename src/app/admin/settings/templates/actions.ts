'use server';

/**
 * Control Plane — PLANTILLAS de notificación. Se guardan en
 * `(default)/platformConfig/notificationTemplates`. Solo operadores de
 * plataforma (Admin SDK → no requiere reglas de cliente).
 *
 * El tipo y el normalizador viven en `@/lib/notification-templates` (módulo
 * PURO) para compartirse con los disparadores del servidor (cron, pago, barrido).
 */

import { adminDb } from '@/firebase/admin';
import { requirePlatformAdmin } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import {
  normalizeNotificationTemplates,
  type NotificationTemplates,
} from '@/lib/notification-templates';

export type { NotificationTemplates, NotificationTemplate, NotificationTemplateKey } from '@/lib/notification-templates';

export async function getNotificationTemplates(input: {
  idToken: string;
}): Promise<{ templates?: NotificationTemplates; error?: string }> {
  try {
    await requirePlatformAdmin(input.idToken);
    const snap = await adminDb.collection('platformConfig').doc('notificationTemplates').get();
    return { templates: normalizeNotificationTemplates(snap.exists ? snap.data() : undefined) };
  } catch (e: any) {
    return { error: e?.message || 'No se pudieron cargar las plantillas.' };
  }
}

export async function saveNotificationTemplates(input: {
  idToken: string;
  templates: NotificationTemplates;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    const clean = normalizeNotificationTemplates(input.templates);
    await adminDb.collection('platformConfig').doc('notificationTemplates').set(clean, { merge: true });
    await logPlatformAudit(caller, 'config:templates_update', {
      enabled: Object.fromEntries(
        (Object.keys(clean) as (keyof NotificationTemplates)[]).map((k) => [k, clean[k].enabled])
      ),
    });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudieron guardar las plantillas.' };
  }
}
