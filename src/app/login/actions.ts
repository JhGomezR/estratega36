'use server';

/**
 * Registro de eventos de SEGURIDAD del login (público, sin sesión). Solo escribe
 * un log de seguridad — no revela si el correo existe ni nada sensible.
 */

import { headers } from 'next/headers';
import { logSecurity } from '@/lib/central-log';
import { parseClientIp } from '@/lib/client-ip';

export async function reportLoginFailure(input: { email?: string; reason?: string }): Promise<void> {
  const h = headers();
  // IP validada (CN-011): descarta valores no-IP en X-Forwarded-For.
  const ip = parseClientIp(h.get('x-forwarded-for')) || '127.0.0.1';
  await logSecurity({ email: input.email }, 'login_failed', {
    email: input.email || null,
    reason: input.reason || 'invalid_credentials',
    ipAddress: ip,
    userAgent: h.get('user-agent') || 'Unknown',
  });
}
