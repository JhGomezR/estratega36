/**
 * Envío de notificaciones a partir de PLANTILLAS (lado servidor, Admin SDK).
 *
 * Centraliza la creación de notificaciones dirigidas a un tenant a partir del
 * catálogo `(default)/platformConfig/notificationTemplates`. Lo usan el cron de
 * recordatorios, el registro de pago y el barrido de morosos.
 *
 * Seguridad/consistencia:
 *  - La notificación se crea con `audience: 'tenant'` y `tenantId` = id del doc
 *    del tenant → solo ese tenant puede leerla (regla `tenantId==callerTenantId`).
 *  - `docId` DETERMINISTA → idempotente (no duplica ni spamea).
 *  - `expireAt` (Timestamp) → autoborrado por TTL de Firestore.
 *  - El cuerpo se renderiza como TEXTO en el cliente (sin HTML) → sin XSS.
 */

import { adminDb } from '@/firebase/admin';
import {
  normalizeNotificationTemplates,
  renderTemplate,
  TEMPLATE_KIND,
  type NotificationTemplateKey,
  type NotificationTemplates,
} from '@/lib/notification-templates';

/** Carga el catálogo de plantillas (con defaults) desde el Control Plane. */
export async function loadNotificationTemplates(): Promise<NotificationTemplates> {
  const snap = await adminDb.collection('platformConfig').doc('notificationTemplates').get();
  return normalizeNotificationTemplates(snap.exists ? snap.data() : undefined);
}

export interface SendTemplateOpts {
  tenantId: string;
  key: NotificationTemplateKey;
  vars: Record<string, string>;
  /** Id determinista del doc de notificación (idempotencia). */
  docId: string;
  /** Timestamp de expiración (TTL). */
  expireAt: Date;
  /** Texto extra a anexar al cuerpo (p. ej. enlace de pago WOMPI). */
  extraBody?: string;
  /** Plantillas precargadas (evita releer en bucles). */
  templates?: NotificationTemplates;
}

/**
 * Crea la notificación de una plantilla para un tenant. Devuelve `true` si la
 * creó; `false` si la plantilla está desactivada o ya existía (idempotente).
 */
export async function sendTenantTemplateNotification(opts: SendTemplateOpts): Promise<boolean> {
  const tpls = opts.templates || (await loadNotificationTemplates());
  const t = tpls[opts.key];
  if (!t || !t.enabled) return false;

  const ref = adminDb.collection('notifications').doc(opts.docId);
  if ((await ref.get()).exists) return false;

  let body = renderTemplate(t.body, opts.vars);
  if (opts.extraBody) body += opts.extraBody;

  await ref.set({
    title: renderTemplate(t.title, opts.vars),
    body,
    imageUrl: '',
    audience: 'tenant',
    tenantId: opts.tenantId,
    status: 'activo',
    kind: TEMPLATE_KIND[opts.key],
    createdAt: new Date().toISOString(),
    expireAt: opts.expireAt,
  });
  return true;
}
