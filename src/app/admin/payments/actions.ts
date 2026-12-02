'use server';

/**
 * Control Plane — módulo de PASARELA DE PAGO (WOMPI).
 *
 * Dos responsabilidades:
 *  1) Configuración GLOBAL de la pasarela WOMPI (cuenta única de la plataforma):
 *     entorno, llave pública y secretos (privada / eventos / integridad). Los
 *     secretos se guardan CIFRADOS en reposo y NUNCA viajan al cliente.
 *  2) Método de cobro POR TENANT: 'efectivo' (registro manual) o 'wompi'
 *     (pasarela digital). Por defecto 'efectivo' al crear el tenant.
 *
 * Todo requiere permiso de plataforma `payments:read` (lectura) o
 * `payments:update` (escritura) y queda auditado.
 */

import { adminDb } from '@/firebase/admin';
import { requirePlatformPermission } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';
import { encryptSecret } from '@/lib/crypto';
import { getWompiConfig, getWompiPrivateKey, fetchMerchant, createPaymentLink, type WompiEnvironment, type WompiMerchant } from '@/lib/wompi';
import type { TenantBilling } from '@/lib/types';
import { CYCLE_LABEL } from '@/lib/billing';

export interface WompiAdminView {
  configured: boolean;
  environment: WompiEnvironment;
  publicKey?: string;
  privateKeyLast4?: string;
  eventsSecretLast4?: string;
  integritySecretLast4?: string;
  verifiedAt?: string;
}

/** Vista de configuración de WOMPI (sin secretos en claro). */
export async function getWompiAdmin(input: { idToken: string }): Promise<{ view?: WompiAdminView; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'payments:read');
    const cfg = await getWompiConfig();
    return {
      view: {
        configured: !!cfg?.configured,
        environment: (cfg?.environment as WompiEnvironment) || 'sandbox',
        publicKey: cfg?.publicKey,
        privateKeyLast4: cfg?.privateKeyLast4,
        eventsSecretLast4: cfg?.eventsSecretLast4,
        integritySecretLast4: cfg?.integritySecretLast4,
        verifiedAt: cfg?.verifiedAt,
      },
    };
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }
}

/**
 * Guarda la configuración de WOMPI. La llave pública se guarda en claro (no es
 * secreta); los secretos solo se re-escriben si llegan no vacíos (así no se
 * borran al editar otros campos) y se guardan CIFRADOS.
 */
export async function saveWompiConfig(input: {
  idToken: string;
  environment: WompiEnvironment;
  publicKey?: string;
  privateKey?: string;
  eventsSecret?: string;
  integritySecret?: string;
}): Promise<{ success?: boolean; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'payments:update');

    const env: WompiEnvironment = input.environment === 'production' ? 'production' : 'sandbox';
    const upd: Record<string, unknown> = { environment: env };

    if (typeof input.publicKey === 'string') upd.publicKey = input.publicKey.trim();

    const setSecret = (value: string | undefined, cipherField: string, last4Field: string) => {
      if (value && value.trim()) {
        const v = value.trim();
        upd[cipherField] = encryptSecret(v);
        upd[last4Field] = v.slice(-4);
      }
    };
    setSecret(input.privateKey, 'privateKeyCipher', 'privateKeyLast4');
    setSecret(input.eventsSecret, 'eventsSecretCipher', 'eventsSecretLast4');
    setSecret(input.integritySecret, 'integritySecretCipher', 'integritySecretLast4');

    // "Configurada" = hay llave pública y, al menos una vez, llave privada.
    const snap = await adminDb.collection('integrations').doc('wompi').get();
    const existing = snap.exists ? (snap.data() as { privateKeyCipher?: string } | undefined) : undefined;
    const hasPublic = typeof upd.publicKey === 'string' ? !!upd.publicKey : !!(snap.data() as any)?.publicKey;
    const hasPrivate = !!upd.privateKeyCipher || !!existing?.privateKeyCipher;
    upd.configured = hasPublic && hasPrivate;

    await adminDb.collection('integrations').doc('wompi').set(upd, { merge: true });
    await logPlatformAudit(caller, 'payments:config_update', {
      environment: env,
      changedPublicKey: typeof input.publicKey === 'string',
      changedPrivateKey: !!(input.privateKey && input.privateKey.trim()),
      changedEventsSecret: !!(input.eventsSecret && input.eventsSecret.trim()),
      changedIntegritySecret: !!(input.integritySecret && input.integritySecret.trim()),
    });
    return { success: true };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo guardar la configuración.' };
  }
}

/** Verifica la llave pública contra WOMPI (solo lectura; no envía secretos). */
export async function testWompiConnection(input: { idToken: string }): Promise<{ ok?: boolean; merchant?: WompiMerchant; error?: string }> {
  try {
    await requirePlatformPermission(input.idToken, 'payments:update');
    const cfg = await getWompiConfig();
    if (!cfg?.publicKey) return { error: 'Falta la llave pública de WOMPI.' };
    const env: WompiEnvironment = (cfg.environment as WompiEnvironment) || 'sandbox';
    const merchant = await fetchMerchant(cfg.publicKey, env);
    await adminDb.collection('integrations').doc('wompi').set({ verifiedAt: new Date().toISOString() }, { merge: true });
    return { ok: true, merchant };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo conectar con WOMPI.' };
  }
}

/** Cambia el método de cobro de un tenant (efectivo ↔ wompi). */
export async function setTenantPaymentMethod(input: {
  idToken: string;
  tenantId: string;
  method: 'efectivo' | 'wompi';
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'payments:update');
    const method = input.method === 'wompi' ? 'wompi' : 'efectivo';
    const ref = adminDb.collection('tenants').doc(input.tenantId);
    if (!(await ref.get()).exists) return { success: false, error: 'Tenant no encontrado.' };

    // Para cobrar por WOMPI, la pasarela debe estar configurada globalmente.
    if (method === 'wompi') {
      const cfg = await getWompiConfig();
      if (!cfg?.configured) {
        return { success: false, error: 'Configura la pasarela WOMPI (llave pública y privada) antes de activar el cobro digital.' };
      }
    }

    await ref.update({ paymentMethod: method });
    await logPlatformAudit(caller, 'payments:set_method', { tenantId: input.tenantId, method });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo cambiar el método de cobro.' };
  }
}

/**
 * Genera un LINK DE PAGO WOMPI para la mensualidad/ciclo del tenant, por el
 * monto de su facturación. Guarda el link en el tenant (`wompiPaymentLink`) para
 * poder reenviarlo y, más adelante, reconciliarlo desde el webhook. El tenant
 * debe tener `paymentMethod: 'wompi'` y facturación con monto > 0.
 */
export async function createTenantPaymentLink(input: {
  idToken: string;
  tenantId: string;
}): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const caller = await requirePlatformPermission(input.idToken, 'payments:update');

    const cfg = await getWompiConfig();
    if (!cfg?.configured) {
      return { success: false, error: 'Configura la pasarela WOMPI antes de generar links de pago.' };
    }
    const env: WompiEnvironment = (cfg.environment as WompiEnvironment) || 'sandbox';

    const ref = adminDb.collection('tenants').doc(input.tenantId);
    const snap = await ref.get();
    if (!snap.exists) return { success: false, error: 'Tenant no encontrado.' };
    const t = snap.data() as { displayName?: string; paymentMethod?: string; billing?: TenantBilling };

    if (t.paymentMethod !== 'wompi') {
      return { success: false, error: 'El tenant no cobra por WOMPI. Cambia su método de cobro primero.' };
    }
    const billing = t.billing;
    if (!billing?.cycle || !billing.amount || billing.amount <= 0) {
      return { success: false, error: 'El tenant no tiene un monto de facturación configurado.' };
    }
    // El monto de facturación está en pesos (COP). WOMPI cobra en centavos.
    const amountInCents = Math.round(billing.amount * 100);
    const cycleLabel = CYCLE_LABEL[billing.cycle];
    const name = `Estratega 360 — ${t.displayName || input.tenantId}`;
    const description = `Suscripción ${cycleLabel} (${t.displayName || input.tenantId})`;

    const privateKey = await getWompiPrivateKey();
    const link = await createPaymentLink(privateKey, env, {
      name: name.slice(0, 255),
      description: description.slice(0, 255),
      amountInCents,
      singleUse: true,
      sku: input.tenantId, // referencia interna para reconciliar en el webhook
    });

    const record = {
      id: link.id,
      url: link.url,
      amountInCents,
      currency: billing.currency || 'COP',
      createdAt: new Date().toISOString(),
      createdByUid: caller.uid,
    };
    await ref.update({ wompiPaymentLink: record });
    await logPlatformAudit(caller, 'payments:create_link', { tenantId: input.tenantId, linkId: link.id, amountInCents });
    return { success: true, url: link.url };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo generar el link de pago.' };
  }
}
