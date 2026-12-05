'use client';

import { useEffect, useState } from 'react';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError } from '@/firebase/errors';

/**
 * Escucha los eventos globales 'permission-error' de Firestore.
 *
 * COMPORTAMIENTO POR ENTORNO (intencional):
 *  - Desarrollo: relanza el error para que `global-error.tsx` lo muestre y el
 *    desarrollador vea de inmediato qué regla falta/denegó.
 *  - Producción: NO tumba la app. Un permiso denegado (p. ej. una escritura
 *    bloqueada por la compuerta legal de Fase 3 mientras el tenant aún no
 *    acepta, o una lectura cuyo ruleset todavía no se ha desplegado) debe
 *    DEGRADAR con elegancia, no convertir toda la SPA en una pantalla de error.
 *
 * Antes, relanzar SIEMPRE causaba un deadlock: cualquier escritura de fondo al
 * cargar (role-sync, etc.) denegada por la compuerta legal crasheaba la página
 * y tapaba el propio gate de aceptación, dejando al admin sin forma de aceptar.
 */
export function FirebaseErrorListener() {
  const [error, setError] = useState<FirestorePermissionError | null>(null);

  useEffect(() => {
    const handleError = (err: FirestorePermissionError) => {
      // Siempre dejamos rastro para diagnóstico (incluye path/operation).
      console.error('[Firestore permission denegado]', err?.message || err);

      // Solo en desarrollo propagamos al boundary para no pasar por alto reglas.
      if (process.env.NODE_ENV === 'development') {
        setError(err);
      }
      // En producción: se ignora de forma controlada. La UI responsable
      // (gate legal, toasts de cada acción) maneja el flujo del usuario.
    };

    errorEmitter.on('permission-error', handleError);
    return () => {
      errorEmitter.off('permission-error', handleError);
    };
  }, []);

  // Solo se cumple en desarrollo (en producción nunca se setea el estado).
  if (error) {
    throw error;
  }

  return null;
}
