/**
 * Configuración de facturación de la plataforma (PURA: sin Admin SDK ni 'use
 * server', para poder compartir el tipo/normalizador entre el cliente
 * (pantalla de Configuración), las Server Actions y el cron de recordatorios).
 *
 * Se persiste en `(default)/platformConfig/billing` (lo escribe el operador vía
 * Server Action; lo lee el cron por Admin SDK).
 */

export interface BillingConfig {
  /** Si el barrido/cron de morosos (suspensión) está habilitado. */
  sweepEnabled: boolean;
  /** Si se envían recordatorios de pago a los tenants antes del vencimiento. */
  remindersEnabled: boolean;
  /** Frecuencia SUGERIDA del cron externo (informativa, para el crontab). */
  frequency: 'daily' | 'weekly' | 'monthly';
  /** Días antes del vencimiento en los que avisar (p. ej. [10, 5, 3, 1]). */
  notifyDaysBefore: number[];
  /** Plantilla del título del recordatorio (admite variables {dias} {fecha} {monto} {moneda} {plan} {tenant}). */
  reminderTitle: string;
  /** Plantilla del cuerpo del recordatorio (mismas variables). */
  reminderBody: string;
}

export const BILLING_CONFIG_DEFAULTS: BillingConfig = {
  sweepEnabled: true,
  remindersEnabled: true,
  frequency: 'daily',
  notifyDaysBefore: [10, 5, 3, 1],
  reminderTitle: 'Recordatorio de pago: faltan {dias} día(s)',
  reminderBody:
    'Tu plan {plan} vence el {fecha}. Realiza el pago de {monto} {moneda} para mantener el servicio activo y evitar la suspensión por falta de pago.',
};

/** Aplica defaults y limpia/normaliza un documento de config (parcial o ausente). */
export function normalizeBillingConfig(data: Partial<BillingConfig> | undefined | null): BillingConfig {
  const d = data || {};
  return {
    sweepEnabled: d.sweepEnabled ?? BILLING_CONFIG_DEFAULTS.sweepEnabled,
    remindersEnabled: d.remindersEnabled ?? BILLING_CONFIG_DEFAULTS.remindersEnabled,
    frequency: (['daily', 'weekly', 'monthly'].includes(d.frequency as string)
      ? (d.frequency as BillingConfig['frequency'])
      : BILLING_CONFIG_DEFAULTS.frequency),
    notifyDaysBefore: (Array.isArray(d.notifyDaysBefore) ? d.notifyDaysBefore : BILLING_CONFIG_DEFAULTS.notifyDaysBefore)
      .filter((n) => Number.isFinite(n) && n >= 0)
      .map((n) => Math.floor(n))
      .sort((a, b) => b - a)
      .slice(0, 6),
    reminderTitle: (typeof d.reminderTitle === 'string' && d.reminderTitle.trim())
      ? d.reminderTitle.slice(0, 200)
      : BILLING_CONFIG_DEFAULTS.reminderTitle,
    reminderBody: (typeof d.reminderBody === 'string' && d.reminderBody.trim())
      ? d.reminderBody.slice(0, 2000)
      : BILLING_CONFIG_DEFAULTS.reminderBody,
  };
}

/** Sustituye variables {clave} en una plantilla con los valores dados. */
export function renderReminderTemplate(tpl: string, vars: Record<string, string>): string {
  return (tpl || '').replace(/\{(\w+)\}/g, (_m, k: string) => (k in vars ? vars[k] : `{${k}}`));
}
