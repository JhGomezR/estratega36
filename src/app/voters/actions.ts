'use server';

/**
 * @fileoverview Server Actions de VOTANTES con cifrado a nivel de campo del
 * documento y el teléfono.
 *
 * El navegador NUNCA recibe el documento/teléfono en claro desde Firestore: se
 * guardan cifrados (`*Enc`), con un índice ciego (`*Hash`, HMAC) para
 * dedupe/búsqueda y una máscara (`*Mask`) para mostrar. El valor real solo se
 * obtiene aquí (servidor, con `PII_ENC_KEY`) y solo para roles autorizados.
 *
 * Autorización:
 *  - Teléfono: lo pueden revelar los administradores o los roles con
 *    `maskPhone === false` (p. ej. quienes llaman/gestionan).
 *  - Documento (más sensible): solo administradores.
 */

import { FieldValue } from 'firebase-admin/firestore';
import { getCallerContext, assertCan, type CallerContext } from '@/firebase/authz';
import { verifyCaller } from '@/firebase/claims';
import {
  encryptPii,
  decryptPii,
  blindIndex,
  normalizeIdNumber,
  normalizePhoneIndex,
} from '@/lib/pii-crypto';
import { maskIdNumberValue, maskPhoneValue } from '@/lib/pii-mask';
import { logSystem } from '@/lib/central-log';

type Imp = string | null | undefined;

/** Campos NO sensibles que el cliente puede escribir en un votante. */
const NON_PII_KEYS = [
  'firstName', 'lastName', 'age', 'idType', 'email', 'countryId', 'departmentId',
  'cityId', 'vereda', 'address', 'sector', 'promoterId', 'campaignId',
  'latitude', 'longitude', 'status', 'registrationDate',
  'consentAccepted', 'consentAt', 'consentChannel',
  'claimStatus', 'claimNote', 'claimUpdatedAt',
] as const;

export interface SaveVoterInput {
  id?: string;
  /** Documento en claro. Vacío/ausente en update = conservar el existente. */
  idNumber?: string;
  /** Teléfono en claro. Vacío/ausente en update = conservar el existente. */
  phone?: string;
  /** Resto de campos del votante (no sensibles). */
  data: Record<string, any>;
}

function pickNonPii(data: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of NON_PII_KEYS) {
    if (k in data && data[k] !== undefined) out[k] = data[k];
  }
  return out;
}

/** Calcula los campos cifrados + índice ciego de un valor (sin tocar la BD). */
function buildPiiFields(
  kind: 'idNumber' | 'phone',
  rawValue: string,
): { hash: string; fields: Record<string, any> } | null {
  const normalized = kind === 'idNumber' ? normalizeIdNumber(rawValue) : normalizePhoneIndex(rawValue);
  if (!normalized) return null;
  const hash = blindIndex(normalized);
  const clean = rawValue.trim();
  return {
    hash,
    fields: {
      [`${kind}Enc`]: encryptPii(clean),
      [`${kind}Hash`]: hash,
      [`${kind}Mask`]: kind === 'idNumber' ? maskIdNumberValue(clean) : maskPhoneValue(clean),
      // Purga el valor en claro legacy si existía.
      [kind]: FieldValue.delete(),
    },
  };
}

/** Error de validación de negocio que se devuelve como `{ error }` al cliente. */
class SaveVoterError extends Error {}

/** Crea o actualiza un votante, cifrando documento y teléfono. */
export async function saveVoter(
  input: SaveVoterInput,
  idToken: string,
  impersonatedTenantId?: Imp
): Promise<{ id?: string; error?: string }> {
  let ctx: CallerContext;
  try {
    ctx = await getCallerContext(idToken, impersonatedTenantId);
    assertCan(ctx, input.id ? 'voter:update' : 'voter:create');
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }

  // El id de documento es un auto-id de Firestore; rechaza segmentos de ruta.
  if (input.id && !/^[A-Za-z0-9_-]{1,128}$/.test(input.id)) {
    return { error: 'Identificador de votante inválido.' };
  }

  try {
    const base: Record<string, any> = pickNonPii(input.data);
    const idPart = (input.idNumber && input.idNumber.trim()) ? buildPiiFields('idNumber', input.idNumber) : null;
    const phonePart = (input.phone && input.phone.trim()) ? buildPiiFields('phone', input.phone) : null;
    const voters = ctx.db.collection('voters');

    // Verificación de duplicados + escritura ATÓMICA: la transacción evita que
    // dos altas concurrentes con el mismo documento/teléfono pasen ambas el
    // control de duplicados (carrera TOCTOU). Las LECTURAS van antes que las
    // escrituras, como exige Firestore.
    const resultId = await ctx.db.runTransaction(async (tx) => {
      if (idPart) {
        const snap = await tx.get(voters.where('idNumberHash', '==', idPart.hash).limit(2));
        if (snap.docs.some((d) => d.id !== input.id)) {
          throw new SaveVoterError('Este número de documento ya está registrado.');
        }
      }
      if (phonePart) {
        const snap = await tx.get(voters.where('phoneHash', '==', phonePart.hash).limit(2));
        if (snap.docs.some((d) => d.id !== input.id)) {
          throw new SaveVoterError('Este número de celular ya está registrado.');
        }
      }

      const payload: Record<string, any> = { ...base, ...(idPart?.fields ?? {}), ...(phonePart?.fields ?? {}) };

      if (input.id) {
        const ref = voters.doc(input.id);
        const cur = await tx.get(ref);
        if (!cur.exists) throw new SaveVoterError('El votante no existe.');
        tx.set(ref, payload, { merge: true });
        return input.id;
      }

      // Alta: documento y teléfono son obligatorios (deben haber generado *Enc).
      if (!payload.idNumberEnc) throw new SaveVoterError('El número de documento es obligatorio.');
      if (!payload.phoneEnc) throw new SaveVoterError('El número de celular es obligatorio.');
      // En un alta NO existe valor legacy en claro que purgar: se quitan los
      // sentinelas `FieldValue.delete()` (no son válidos en un `set()` sin merge).
      const { idNumber: _delId, phone: _delPhone, ...createPayload } = payload;
      const newRef = voters.doc();
      tx.set(newRef, createPayload);
      return newRef.id;
    });

    return { id: resultId };
  } catch (e: any) {
    if (e instanceof SaveVoterError) return { error: e.message };
    // El DETALLE del fallo queda solo en los logs (nunca al usuario): se registra
    // el evento completo en el log central para diagnóstico del administrador
    // (p. ej. falta `PII_ENC_KEY` en un despliegue nuevo).
    const message = typeof e?.message === 'string' ? e.message : String(e);
    console.error('saveVoter:', message);
    await logSystem('voter:save_failed', {
      uid: ctx.uid,
      tenantId: ctx.tenantId ?? null,
      operation: input.id ? 'update' : 'create',
      missingPiiKey: message.includes('PII_ENC_KEY'),
      error: message,
    });
    // Al usuario: mensaje genérico, sin detalles internos.
    return { error: 'No se pudo guardar el votante. Inténtalo de nuevo; si el problema persiste, contacta al soporte.' };
  }
}

/** Verifica duplicados por documento/teléfono (índice ciego). */
export async function checkVoterDuplicate(
  input: { idNumber?: string; phone?: string; excludeId?: string },
  idToken: string,
  impersonatedTenantId?: Imp
): Promise<{ idDuplicate?: boolean; phoneDuplicate?: boolean; error?: string }> {
  let ctx: CallerContext;
  try {
    ctx = await getCallerContext(idToken, impersonatedTenantId);
    if (!ctx.isPlatformAdmin && !ctx.permissions.has('*')
        && !ctx.permissions.has('voter:create') && !ctx.permissions.has('voter:update')) {
      return { error: 'No autorizado.' };
    }
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }
  try {
    const out: { idDuplicate?: boolean; phoneDuplicate?: boolean } = {};
    if (input.idNumber && input.idNumber.trim()) {
      const hash = blindIndex(normalizeIdNumber(input.idNumber));
      const snap = await ctx.db.collection('voters').where('idNumberHash', '==', hash).limit(2).get();
      out.idDuplicate = snap.docs.some((d) => d.id !== input.excludeId);
    }
    if (input.phone && input.phone.trim()) {
      const hash = blindIndex(normalizePhoneIndex(input.phone));
      const snap = await ctx.db.collection('voters').where('phoneHash', '==', hash).limit(2).get();
      out.phoneDuplicate = snap.docs.some((d) => d.id !== input.excludeId);
    }
    return out;
  } catch (e: any) {
    return { error: e?.message || 'No se pudo verificar.' };
  }
}

/** Devuelve ids de votantes cuyo documento coincide EXACTAMENTE con la consulta. */
export async function searchVoterIdsByDocument(
  query: string,
  idToken: string,
  impersonatedTenantId?: Imp
): Promise<{ ids?: string[]; error?: string }> {
  let ctx: CallerContext;
  try {
    ctx = await getCallerContext(idToken, impersonatedTenantId);
    if (!ctx.isPlatformAdmin && !ctx.permissions.has('*') && !ctx.permissions.has('voter:read')) {
      return { error: 'No autorizado.' };
    }
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }
  try {
    const norm = normalizeIdNumber(query);
    if (norm.length < 3) return { ids: [] };
    const hash = blindIndex(norm);
    const snap = await ctx.db.collection('voters').where('idNumberHash', '==', hash).limit(50).get();
    return { ids: snap.docs.map((d) => d.id) };
  } catch (e: any) {
    return { error: e?.message || 'No se pudo buscar.' };
  }
}

/**
 * Revela el documento/teléfono en claro de un conjunto de votantes, SOLO para
 * roles autorizados. Deja registro de auditoría.
 */
export async function revealVoterPii(
  voterIds: string[],
  idToken: string,
  impersonatedTenantId?: Imp
): Promise<{ data?: Record<string, { idNumber?: string; phone?: string }>; error?: string }> {
  let ctx: CallerContext;
  let roleId: string | undefined;
  try {
    // Basta con ser un usuario autenticado del tenant; la autorización REAL de
    // qué se revela la deciden canPhone/canId abajo (según rol y admin). Así no
    // se bloquea, p. ej., a un rol de Llamadas con enmascaramiento desactivado.
    ctx = await getCallerContext(idToken, impersonatedTenantId);
    const decoded = await verifyCaller(idToken);
    roleId = decoded.roleId as string | undefined;
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }

  // Autorización por campo.
  let canPhone = ctx.isPlatformAdmin || ctx.permissions.has('*');
  const canId = ctx.isPlatformAdmin || ctx.permissions.has('*'); // documento: solo admins
  if (!canPhone && roleId) {
    const roleSnap = await ctx.db.collection('roles').doc(roleId).get();
    const r = roleSnap.exists ? (roleSnap.data() as { maskPhone?: boolean } | undefined) : undefined;
    canPhone = (r?.maskPhone ?? true) === false; // teléfono: roles con enmascaramiento desactivado
  }
  if (!canPhone && !canId) return { data: {} };

  try {
    const ids = [...new Set(voterIds)].slice(0, 500);
    const out: Record<string, { idNumber?: string; phone?: string }> = {};
    await Promise.all(ids.map(async (id) => {
      const snap = await ctx.db.collection('voters').doc(id).get();
      if (!snap.exists) return;
      const v = snap.data() as any;
      const entry: { idNumber?: string; phone?: string } = {};
      if (canId) {
        entry.idNumber = v.idNumberEnc ? safeDecrypt(v.idNumberEnc) : v.idNumber;
      }
      if (canPhone) {
        entry.phone = v.phoneEnc ? safeDecrypt(v.phoneEnc) : v.phone;
      }
      out[id] = entry;
    }));

    // Auditoría (no bloqueante): quién reveló, cuántos y qué campos.
    try {
      await ctx.db.collection('auditLogs').add({
        userId: ctx.uid,
        action: 'voter:reveal_pii',
        details: { count: ids.length, fields: { phone: canPhone, idNumber: canId } },
        createdAt: new Date().toISOString(),
      });
    } catch { /* auditar no debe romper la lectura */ }

    return { data: out };
  } catch (e: any) {
    console.error('revealVoterPii:', e?.message || e);
    return { error: 'No se pudo revelar la información.' };
  }
}

function safeDecrypt(payload: string): string | undefined {
  try {
    return decryptPii(payload);
  } catch {
    return undefined;
  }
}

/**
 * Migración única: cifra los votantes que todavía tienen documento/teléfono en
 * claro (legacy). Idempotente. Solo administradores.
 */
export async function migrateVotersPii(
  idToken: string,
  impersonatedTenantId?: Imp
): Promise<{ migrated?: number; scanned?: number; error?: string }> {
  let ctx: CallerContext;
  try {
    ctx = await getCallerContext(idToken, impersonatedTenantId);
    if (!ctx.isPlatformAdmin && !ctx.permissions.has('*')) {
      return { error: 'Solo un administrador puede ejecutar la migración.' };
    }
  } catch (e: any) {
    return { error: e?.message || 'No autorizado.' };
  }

  try {
    const snap = await ctx.db.collection('voters').get();
    let migrated = 0;
    let batch = ctx.db.batch();
    let inBatch = 0;
    for (const d of snap.docs) {
      const v = d.data() as any;
      const needsId = typeof v.idNumber === 'string' && v.idNumber && !v.idNumberEnc;
      const needsPhone = typeof v.phone === 'string' && v.phone && !v.phoneEnc;
      if (!needsId && !needsPhone) continue;
      const upd: Record<string, any> = {};
      if (needsId) {
        const clean = String(v.idNumber).trim();
        upd.idNumberEnc = encryptPii(clean);
        upd.idNumberHash = blindIndex(normalizeIdNumber(clean));
        upd.idNumberMask = maskIdNumberValue(clean);
        upd.idNumber = FieldValue.delete();
      }
      if (needsPhone) {
        const clean = String(v.phone).trim();
        upd.phoneEnc = encryptPii(clean);
        upd.phoneHash = blindIndex(normalizePhoneIndex(clean));
        upd.phoneMask = maskPhoneValue(clean);
        upd.phone = FieldValue.delete();
      }
      batch.set(d.ref, upd, { merge: true });
      migrated++;
      inBatch++;
      if (inBatch >= 400) {
        await batch.commit();
        batch = ctx.db.batch();
        inBatch = 0;
      }
    }
    if (inBatch > 0) await batch.commit();
    return { migrated, scanned: snap.size };
  } catch (e: any) {
    console.error('migrateVotersPii:', e?.message || e);
    return { error: 'No se pudo completar la migración.' };
  }
}
