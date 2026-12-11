'use server';

/**
 * Control Plane — platform user management. All actions require the caller to
 * be a platform operator. Platform users receive the `platformAdmin` custom
 * claim (granular platform permissions live in their platform role and are
 * enforced in the UI).
 */

import { z } from 'zod';
import { adminAuth, adminDb } from '@/firebase/admin';
import { requirePlatformAdmin, setPlatformAdminClaim } from '@/firebase/claims';
import { logPlatformAudit } from '@/lib/platform-audit';

/** Correo de soporte: vacío o un email válido. */
const supportEmailField = z.union([z.string().trim().email().max(160), z.literal('')]).optional();
/**
 * Sitio web: vacío o un dominio/URL plausible (con o sin esquema). Se exige al
 * menos un punto y un TLD de 2+ letras; el esquema se normaliza al guardar.
 */
const WEBSITE_RE = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/[^\s]*)?$/i;
const websiteField = z
  .union([z.string().trim().max(200), z.literal('')])
  .optional()
  .refine((v) => !v || WEBSITE_RE.test(v), {
    message: 'El sitio web no es válido (ej. comercializador.com).',
  });

/** Normaliza un sitio web: vacío → undefined; sin esquema → se antepone https://. */
function normalizeWebsite(w?: string): string | undefined {
  const s = (w || '').trim();
  if (!s) return undefined;
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

const CreateInput = z
  .object({
    idToken: z.string().min(1),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(8),
    roleId: z.string().min(1),
    /** Tipo de operador: AXCYS (soporte primario) o reseller (soporte terciario). */
    userType: z.enum(['axcys', 'reseller']).default('axcys'),
    /** Teléfono de contacto (obligatorio para resellers; es su contacto de soporte). */
    phone: z.string().trim().max(40).optional(),
    /** Correo/sitio de soporte propios del reseller (visibles en el tenant). */
    supportEmail: supportEmailField,
    website: websiteField,
  })
  .superRefine((val, ctx) => {
    if (val.userType === 'reseller' && !(val.phone && val.phone.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phone'],
        message: 'El teléfono es obligatorio para un comercializador.',
      });
    }
  });

export async function createPlatformUser(
  raw: z.infer<typeof CreateInput>
): Promise<{ success: boolean; uid?: string; error?: string }> {
  try {
    const data = CreateInput.parse(raw);
    const caller = await requirePlatformAdmin(data.idToken);

    const userRecord = await adminAuth.createUser({
      email: data.email,
      password: data.password,
      displayName: `${data.firstName} ${data.lastName}`,
      emailVerified: false,
      disabled: false,
    });

    await setPlatformAdminClaim(userRecord.uid);

    // El correo/sitio de soporte solo tienen sentido para un reseller.
    const isReseller = data.userType === 'reseller';
    const supportEmail = isReseller ? (data.supportEmail || '').trim() : '';
    const website = isReseller ? normalizeWebsite(data.website) : undefined;

    await adminDb.collection('platformUsers').doc(userRecord.uid).set({
      firstName: data.firstName,
      lastName: data.lastName,
      email: data.email,
      roleId: data.roleId,
      userType: data.userType,
      ...(data.phone ? { phone: data.phone } : {}),
      ...(supportEmail ? { supportEmail } : {}),
      ...(website ? { website } : {}),
      avatar: `https://picsum.photos/seed/${userRecord.uid}/100/100`,
      status: 'activo',
    });

    await logPlatformAudit(caller, 'platformUser:create', { uid: userRecord.uid, email: data.email, userType: data.userType });
    return { success: true, uid: userRecord.uid };
  } catch (e: any) {
    if (e?.code === 'auth/email-already-exists') {
      return { success: false, error: 'El correo ya está en uso.' };
    }
    return { success: false, error: e?.message || 'No se pudo crear el usuario de plataforma.' };
  }
}

const UpdateInput = z
  .object({
    idToken: z.string().min(1),
    uid: z.string().min(1),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    userType: z.enum(['axcys', 'reseller']).default('axcys'),
    phone: z.string().trim().max(40).optional(),
    supportEmail: supportEmailField,
    website: websiteField,
  })
  .superRefine((val, ctx) => {
    if (val.userType === 'reseller' && !(val.phone && val.phone.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phone'],
        message: 'El teléfono es obligatorio para un comercializador.',
      });
    }
  });

/**
 * Actualiza nombre, tipo (AXCYS/reseller) y teléfono de un operador existente.
 * No toca email ni rol (eso se gestiona por separado). Solo platformAdmin.
 */
export async function updatePlatformUser(
  raw: z.infer<typeof UpdateInput>
): Promise<{ success: boolean; error?: string }> {
  try {
    const data = UpdateInput.parse(raw);
    const caller = await requirePlatformAdmin(data.idToken);

    await adminAuth.updateUser(data.uid, { displayName: `${data.firstName} ${data.lastName}` });
    // El correo/sitio de soporte solo se conservan para un reseller; al cambiar a
    // AXCYS se limpian para no arrastrar datos de soporte terciario.
    const isReseller = data.userType === 'reseller';
    await adminDb.collection('platformUsers').doc(data.uid).set(
      {
        firstName: data.firstName,
        lastName: data.lastName,
        userType: data.userType,
        phone: data.phone || '',
        supportEmail: isReseller ? (data.supportEmail || '').trim() : '',
        website: isReseller ? normalizeWebsite(data.website) || '' : '',
      },
      { merge: true }
    );

    await logPlatformAudit(caller, 'platformUser:update', { uid: data.uid, userType: data.userType });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar el usuario.' };
  }
}

export async function setPlatformUserStatus(input: {
  idToken: string;
  uid: string;
  status: 'activo' | 'inactivo';
}): Promise<{ success: boolean; error?: string }> {
  try {
    const caller = await requirePlatformAdmin(input.idToken);
    await adminAuth.updateUser(input.uid, { disabled: input.status === 'inactivo' });
    await adminDb.collection('platformUsers').doc(input.uid).set({ status: input.status }, { merge: true });
    await logPlatformAudit(caller, 'platformUser:set_status', { uid: input.uid, status: input.status });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'No se pudo actualizar el usuario.' };
  }
}
