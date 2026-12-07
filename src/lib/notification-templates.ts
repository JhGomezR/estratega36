/**
 * Catálogo de PLANTILLAS de notificación de la plataforma (módulo PURO: sin
 * Admin SDK ni 'use server', para compartir tipos/normalizador entre el cliente
 * (sub-módulo de Plantillas en Configuración), las Server Actions y los
 * disparadores del servidor — cron de recordatorios, registro de pago y barrido).
 *
 * Se persiste en `(default)/platformConfig/notificationTemplates`.
 *
 * Cada plantilla se envía como una notificación DIRIGIDA al tenant
 * (`audience: 'tenant'`), renderizada como TEXTO en el cliente. Las variables
 * `{clave}` se sustituyen con valores ya formateados; NUNCA se re-expanden.
 */

export const NOTIFICATION_TEMPLATE_KEYS = [
  'payment_reminder',
  'payment_thanks',
  'payment_overdue',
  'account_reactivated',
] as const;

export type NotificationTemplateKey = (typeof NOTIFICATION_TEMPLATE_KEYS)[number];

export interface NotificationTemplate {
  /** Si está activa, se envía cuando ocurre su disparador. */
  enabled: boolean;
  title: string;
  body: string;
}

export type NotificationTemplates = Record<NotificationTemplateKey, NotificationTemplate>;

/** `kind` con el que se guarda la notificación de cada plantilla (para filtrar/limpiar). */
export const TEMPLATE_KIND: Record<NotificationTemplateKey, string> = {
  payment_reminder: 'billing-reminder',
  payment_thanks: 'payment_thanks',
  payment_overdue: 'payment_overdue',
  account_reactivated: 'account_reactivated',
};

/** Metadatos para la UI: etiqueta, descripción del disparador y variables disponibles. */
export const TEMPLATE_META: Record<
  NotificationTemplateKey,
  { label: string; trigger: string; vars: string[] }
> = {
  payment_reminder: {
    label: 'Recordatorio de pago',
    trigger: 'Automático: a los 10/5/3/1 días antes del vencimiento (según Configuración).',
    vars: ['dias', 'fecha', 'monto', 'moneda', 'plan', 'tenant'],
  },
  payment_thanks: {
    label: 'Gracias por el pago',
    trigger: 'Al registrarse un pago del tenant (efectivo o pasarela WOMPI).',
    vars: ['monto', 'moneda', 'plan', 'tenant', 'fecha'],
  },
  payment_overdue: {
    label: 'Pago vencido / suspensión',
    trigger: 'Cuando el barrido suspende al tenant por falta de pago.',
    vars: ['tenant', 'plan', 'monto', 'moneda', 'fecha'],
  },
  account_reactivated: {
    label: 'Cuenta reactivada',
    trigger: 'Cuando un pago reactiva a un tenant que estaba suspendido.',
    vars: ['tenant', 'plan', 'fecha'],
  },
};

export const NOTIFICATION_TEMPLATE_DEFAULTS: NotificationTemplates = {
  payment_reminder: {
    enabled: true,
    title: 'Recordatorio de pago: faltan {dias} día(s)',
    body:
      'Tu plan {plan} vence el {fecha}. Realiza el pago de {monto} {moneda} para mantener el servicio activo y evitar la suspensión por falta de pago.',
  },
  payment_thanks: {
    enabled: true,
    title: '¡Gracias por tu pago, {tenant}!',
    body:
      'Recibimos tu pago de {monto} {moneda} correctamente. Tu plan {plan} queda cubierto hasta el {fecha}. ¡Gracias por seguir con Estratega 360!',
  },
  payment_overdue: {
    enabled: true,
    title: 'Pago vencido: servicio suspendido',
    body:
      'Hola {tenant}, tu plan {plan} venció el {fecha} y el servicio fue suspendido por falta de pago. Realiza el pago de {monto} {moneda} de inmediato para reactivar tu cuenta.',
  },
  account_reactivated: {
    enabled: true,
    title: '¡Bienvenido de vuelta, {tenant}!',
    body:
      'Tu pago fue registrado y tu cuenta quedó reactivada. Tu plan {plan} está cubierto hasta el {fecha}. Gracias por confiar en Estratega 360.',
  },
};

function normalizeOne(
  data: Partial<NotificationTemplate> | undefined,
  def: NotificationTemplate
): NotificationTemplate {
  const d = data || {};
  return {
    enabled: typeof d.enabled === 'boolean' ? d.enabled : def.enabled,
    title: typeof d.title === 'string' && d.title.trim() ? d.title.slice(0, 200) : def.title,
    body: typeof d.body === 'string' && d.body.trim() ? d.body.slice(0, 2000) : def.body,
  };
}

/** Aplica defaults y limpia un documento de plantillas (parcial o ausente). */
export function normalizeNotificationTemplates(
  data: Partial<Record<NotificationTemplateKey, Partial<NotificationTemplate>>> | undefined | null
): NotificationTemplates {
  const d = data || {};
  const out = {} as NotificationTemplates;
  for (const key of NOTIFICATION_TEMPLATE_KEYS) {
    out[key] = normalizeOne(d[key], NOTIFICATION_TEMPLATE_DEFAULTS[key]);
  }
  return out;
}

/** Sustituye variables {clave} en una plantilla con los valores dados. */
export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return (tpl || '').replace(/\{(\w+)\}/g, (_m, k: string) => (k in vars ? vars[k] : `{${k}}`));
}

/** Fecha larga en es-CO (p. ej. "5 de enero de 2026"). */
export function formatLongDate(iso?: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('es-CO', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Monto con separador de miles (es-CO), sin decimales. */
export function formatMoney(amount?: number | null, _currency?: string): string {
  try {
    return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(amount || 0);
  } catch {
    return String(amount ?? 0);
  }
}
