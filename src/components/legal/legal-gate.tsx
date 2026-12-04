"use client";

import * as React from "react";
import { doc } from "firebase/firestore";
import { useDoc, useFirestore, useMemoFirebase, usePlatformClaims } from "@/firebase";
import { usePermissions } from "@/hooks/usePermissions";
import { ScrollText } from "lucide-react";
import type { TenantLegalSettings } from "@/lib/types";
import { hasRequiredLegal } from "@/lib/legal/version";
import { LegalDocumentsPanel } from "./legal-documents-panel";

/**
 * Gate legal de PRIMER INGRESO. Bloquea la plataforma al administrador del
 * tenant hasta que acepte la versión vigente de los documentos legales de su
 * país. No afecta a los operadores de plataforma (impersonación) ni a los
 * usuarios no administradores del tenant.
 */
export function LegalGate() {
  const firestore = useFirestore();
  const claims = usePlatformClaims();
  const { isAdmin, isLoading: permsLoading } = usePermissions();

  const legalRef = useMemoFirebase(
    () => (firestore ? doc(firestore, "settings", "legal") : null),
    [firestore]
  );
  const { data: settings, isLoading } = useDoc<TenantLegalSettings>(legalRef);

  const isPlatform = claims?.platformAdmin === true;
  const hasDocs = hasRequiredLegal(settings?.requiredVersions);
  // Pendiente de aceptar la versión vigente.
  const pending =
    !!settings?.country && hasDocs && settings.acceptedVersion !== settings.requiredVersion;
  // FAIL-CLOSED: si el tenant tiene legal configurado (país) pero la siembra de
  // documentos falló (sin versiones requeridas), se bloquea igualmente para no
  // dejar pasar al admin sin aceptar nada; el panel muestra "config no disponible".
  const configBroken = !!settings?.country && !hasDocs;
  const mustBlock =
    !isPlatform && isAdmin && (pending || configBroken) && !isLoading && !permsLoading;

  if (!mustBlock) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-background/95 p-4 backdrop-blur-sm sm:items-center">
      <div className="my-6 w-full max-w-3xl rounded-xl border bg-card shadow-xl">
        <div className="flex items-center gap-3 border-b px-6 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <ScrollText className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">Aceptación de documentos legales</h2>
            <p className="text-sm text-muted-foreground">
              Para usar la plataforma debes revisar y aceptar los documentos de tu país.
            </p>
          </div>
        </div>
        <div className="max-h-[75vh] overflow-y-auto px-6 py-4">
          <LegalDocumentsPanel />
        </div>
      </div>
    </div>
  );
}
