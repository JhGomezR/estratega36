"use client";

import * as React from "react";
import { collection, doc } from "firebase/firestore";
import { useAuth, useCollection, useDoc, useFirestore, useMemoFirebase } from "@/firebase";
import { usePermissions } from "@/hooks/usePermissions";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, ShieldCheck, AlertTriangle } from "lucide-react";
import { getLegalCountry } from "@/lib/legal/documents";
import { renderLegalHtml } from "@/lib/legal/render";
import { hasRequiredLegal } from "@/lib/legal/version";
import { LegalDocumentCard } from "@/components/legal/legal-document-view";
import type { TenantLegalSettings, TenantLegalDocument } from "@/lib/types";
import { acceptTenantLegal } from "@/app/legal/actions";

const KIND_ORDER: Record<string, number> = { consentimiento: 0, contrato: 1 };

/**
 * Panel compartido por la página /legal y el gate de primer ingreso. Lee los
 * documentos legales vigentes REPLICADOS en la base del tenant y, si quien mira
 * es el admin y no se ha aceptado la versión vigente, permite aceptarlos.
 */
export function LegalDocumentsPanel({ onAccepted }: { onAccepted?: () => void }) {
  const firestore = useFirestore();
  const auth = useAuth();
  const { toast } = useToast();
  const { isAdmin } = usePermissions();

  const legalRef = useMemoFirebase(
    () => (firestore ? doc(firestore, "settings", "legal") : null),
    [firestore]
  );
  const { data: settings, isLoading } = useDoc<TenantLegalSettings>(legalRef);

  const docsRef = useMemoFirebase(
    () => (firestore ? collection(firestore, "legalDocuments") : null),
    [firestore]
  );
  const { data: docs, isLoading: docsLoading } = useCollection<TenantLegalDocument>(docsRef);

  const [accepting, setAccepting] = React.useState(false);
  // Consentimiento GRANULAR: una casilla por documento (no una sola para todo).
  const [checked, setChecked] = React.useState<Record<string, boolean>>({});

  const sortedDocs = React.useMemo(
    () => [...(docs || [])].sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9)),
    [docs]
  );

  const allChecked = sortedDocs.length > 0 && sortedDocs.every((d) => checked[d.id]);

  const renderParams = React.useMemo(
    () =>
      settings?.country
        ? {
            companyName: settings.companyName,
            representativeName: settings.representativeName,
            dataRegion: settings.dataRegion,
            country: settings.country,
          }
        : null,
    [settings]
  );

  const accepted =
    !!settings?.acceptedVersion &&
    !!settings?.requiredVersion &&
    settings.acceptedVersion === settings.requiredVersion;

  const hasDocs = hasRequiredLegal(settings?.requiredVersions);

  const handleAccept = async () => {
    setAccepting(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Sesión no disponible.");
      // Enviar el sello mostrado para que el servidor rechace si cambió la versión.
      const res = await acceptTenantLegal({ idToken, expectedVersion: settings?.requiredVersion });
      if (res.success) {
        toast({ title: "Documentos aceptados", description: "Ya puedes usar la plataforma." });
        onAccepted?.();
      } else {
        toast({ title: "No se pudo aceptar", description: res.error, variant: "destructive" });
      }
    } catch (e: any) {
      toast({ title: "Error", description: e?.message || "Error inesperado.", variant: "destructive" });
    } finally {
      setAccepting(false);
    }
  };

  if (isLoading || docsLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!settings?.country || !renderParams || !hasDocs) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
        <AlertTriangle className="h-4 w-4" />
        La configuración legal de este cliente aún no está disponible. Contacta al administrador de la plataforma.
      </div>
    );
  }

  const country = getLegalCountry(settings.country);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{country.name}</Badge>
        {accepted ? (
          <Badge variant="default" className="gap-1">
            <ShieldCheck className="h-3 w-3" /> Aceptado
          </Badge>
        ) : (
          <Badge variant="outline" className="border-amber-300 text-amber-600">
            Pendiente de aceptación
          </Badge>
        )}
        {accepted && settings.acceptedByName && (
          <span className="text-xs text-muted-foreground">
            por {settings.acceptedByName}
            {settings.acceptedAt ? ` · ${settings.acceptedAt.slice(0, 10)}` : ""}
          </span>
        )}
      </div>

      <div className="rounded-md border border-dashed bg-muted/20 p-3 text-xs text-muted-foreground">
        Estos documentos son plantillas parametrizadas y <strong>no sustituyen la asesoría de un abogado local</strong> en cada país. La información tratada en la plataforma es de manejo especial y el responsable es exclusivamente el cliente.
      </div>

      <div className="space-y-3">
        {sortedDocs.map((d) => (
          <LegalDocumentCard
            key={d.id}
            title={d.title}
            versionLabel={`v${d.version}`}
            html={renderLegalHtml(d.html, renderParams)}
          />
        ))}
      </div>

      {!accepted && isAdmin && (
        <div className="space-y-3 rounded-lg border bg-card p-4">
          <p className="text-sm">
            En representación de <strong>{settings.companyName}</strong>, declaro haber leído y acepto
            cada uno de los siguientes documentos, asumiendo la responsabilidad exclusiva por el
            tratamiento de los datos:
          </p>
          {sortedDocs.map((d) => (
            <label key={d.id} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={!!checked[d.id]}
                onChange={(e) => setChecked((prev) => ({ ...prev, [d.id]: e.target.checked }))}
              />
              <span>
                Acepto el <strong>{d.title}</strong> <span className="text-muted-foreground">(v{d.version})</span>.
              </span>
            </label>
          ))}
          <Button onClick={handleAccept} disabled={!allChecked || accepting}>
            {accepting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Aceptar documentos
          </Button>
        </div>
      )}

      {!accepted && !isAdmin && (
        <div className="rounded-md border bg-muted/20 p-3 text-sm text-muted-foreground">
          Solo el administrador de la organización puede aceptar estos documentos.
        </div>
      )}
    </div>
  );
}
