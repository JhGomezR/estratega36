"use client";

import * as React from "react";
import { doc } from "firebase/firestore";
import { useAuth, useDoc, useFirestore, useMemoFirebase } from "@/firebase";
import { usePermissions } from "@/hooks/usePermissions";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Loader2, FileText, ShieldCheck, AlertTriangle } from "lucide-react";
import {
  buildLegalDocuments,
  getLegalCountry,
  type LegalDocument,
} from "@/lib/legal/documents";
import type { TenantLegalSettings } from "@/lib/types";
import { acceptTenantLegal } from "@/app/legal/actions";

/** Render ligero del cuerpo del documento (encabezados "## " y viñetas "- "). */
function DocumentBody({ body }: { body: string }) {
  const lines = body.split("\n");
  return (
    <div className="space-y-1 text-sm leading-relaxed">
      {lines.map((line, i) => {
        if (line.startsWith("## ")) {
          return (
            <h4 key={i} className="mt-3 font-semibold text-foreground">
              {line.slice(3)}
            </h4>
          );
        }
        if (line.startsWith("- ")) {
          return (
            <p key={i} className="ml-4 text-muted-foreground">
              • {line.slice(2)}
            </p>
          );
        }
        if (line.trim() === "") return <div key={i} className="h-1" />;
        return (
          <p key={i} className="text-muted-foreground">
            {line}
          </p>
        );
      })}
    </div>
  );
}

function DocumentCard({ docu }: { docu: LegalDocument }) {
  return (
    <div className="rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/30 px-4 py-2">
        <FileText className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-medium">{docu.title}</span>
        <Badge variant="outline" className="ml-auto text-xs">
          {docu.version}
        </Badge>
      </div>
      <ScrollArea className="h-56 px-4 py-3">
        <DocumentBody body={docu.body} />
      </ScrollArea>
    </div>
  );
}

/**
 * Panel compartido por la página /legal y el gate de primer ingreso. Muestra los
 * documentos del país del tenant y, si quien mira es el admin y aún no se
 * aceptó la versión vigente, permite aceptarlos.
 */
export function LegalDocumentsPanel({
  onAccepted,
}: {
  onAccepted?: () => void;
}) {
  const firestore = useFirestore();
  const auth = useAuth();
  const { toast } = useToast();
  const { isAdmin } = usePermissions();

  const legalRef = useMemoFirebase(
    () => (firestore ? doc(firestore, "settings", "legal") : null),
    [firestore]
  );
  const { data: settings, isLoading } = useDoc<TenantLegalSettings>(legalRef);

  const [accepting, setAccepting] = React.useState(false);
  const [confirmChecked, setConfirmChecked] = React.useState(false);

  const documents = React.useMemo<LegalDocument[]>(() => {
    if (!settings?.country) return [];
    return buildLegalDocuments({
      tenantDisplayName: settings.companyName || "",
      companyName: settings.companyName || "",
      representativeName: settings.representativeName || "",
      country: settings.country,
      dataRegion: settings.dataRegion,
    });
  }, [settings]);

  const accepted =
    !!settings?.acceptedVersion && settings.acceptedVersion === settings.requiredVersion;

  const handleAccept = async () => {
    setAccepting(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Sesión no disponible.");
      const res = await acceptTenantLegal({ idToken });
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

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!settings?.country) {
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
        {documents.map((d) => (
          <DocumentCard key={d.id} docu={d} />
        ))}
      </div>

      {!accepted && isAdmin && (
        <div className="space-y-3 rounded-lg border bg-card p-4">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirmChecked}
              onChange={(e) => setConfirmChecked(e.target.checked)}
            />
            <span>
              En representación de <strong>{settings.companyName}</strong>, declaro haber leído y acepto el consentimiento de tratamiento de datos de manejo especial y el contrato de prestación de servicios, asumiendo la responsabilidad exclusiva por el tratamiento de los datos.
            </span>
          </label>
          <Button onClick={handleAccept} disabled={!confirmChecked || accepting}>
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
