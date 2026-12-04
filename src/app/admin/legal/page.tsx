"use client";

import * as React from "react";
import { Scale } from "lucide-react";
import {
  LEGAL_COUNTRIES,
  buildLegalDocuments,
  getLegalCountry,
  LEGAL_VERSION,
  PROVIDER_LEGAL_NAME,
  PRODUCT_NAME,
  type LegalCountryCode,
  type LegalDocument,
} from "@/lib/legal/documents";
import { LegalDocumentCard } from "@/components/legal/legal-document-view";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Catálogo legal del Control Plane (super-admin). Permite a AXCYS consultar los
 * documentos (consentimiento + contrato) que debe aceptar cada tenant según su
 * país. Los textos son PLANTILLAS versionadas en código; aquí se muestran con
 * marcadores en lugar de los datos de un cliente concreto.
 */
export default function AdminLegalPage() {
  const [country, setCountry] = React.useState<LegalCountryCode>("CO");

  const info = getLegalCountry(country);

  const documents = React.useMemo<LegalDocument[]>(
    () =>
      buildLegalDocuments({
        tenantDisplayName: "[Nombre del cliente]",
        companyName: "[Razón social del cliente]",
        representativeName: "[Representante legal del cliente]",
        country,
        dataRegion: "[Región de datos del cliente]",
      }),
    [country]
  );

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Scale className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Documentos legales</h1>
          <p className="text-sm text-muted-foreground">
            Consentimiento de tratamiento de datos de manejo especial y contrato de prestación de
            servicios, por país. Versión vigente del paquete: <Badge variant="outline">{LEGAL_VERSION}</Badge>
          </p>
        </div>
      </div>

      {/* Selector de país */}
      <div className="flex flex-wrap gap-2">
        {LEGAL_COUNTRIES.map((c) => (
          <Button
            key={c.code}
            variant={c.code === country ? "default" : "outline"}
            size="sm"
            onClick={() => setCountry(c.code)}
          >
            {c.name}
          </Button>
        ))}
      </div>

      {/* Marco legal del país */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{info.name} — marco aplicable</CardTitle>
          <CardDescription>Referencia normativa usada para parametrizar los documentos.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <p className="font-medium text-foreground">Ley / marco</p>
            <p className="text-muted-foreground">{info.law}</p>
          </div>
          <div>
            <p className="font-medium text-foreground">Autoridad de control</p>
            <p className="text-muted-foreground">{info.authority}</p>
          </div>
          <div>
            <p className="font-medium text-foreground">Derechos del titular</p>
            <p className="text-muted-foreground">{info.rights}</p>
          </div>
          <div>
            <p className="font-medium text-foreground">Datos políticos (nota)</p>
            <p className="text-muted-foreground">{info.consentNote}</p>
          </div>
        </CardContent>
      </Card>

      <div className={cn("rounded-md border border-dashed bg-muted/20 p-3 text-xs text-muted-foreground")}>
        Estos documentos son <strong>plantillas parametrizadas</strong> que {PRODUCT_NAME} genera para cada
        cliente con su razón social, representante legal y región de datos al crear o activar el tenant.{" "}
        <strong>No sustituyen la asesoría de un abogado local</strong> en cada país. La responsabilidad del
        tratamiento es exclusiva del cliente; {PROVIDER_LEGAL_NAME} actúa solo como proveedor tecnológico.
      </div>

      {/* Documentos del país seleccionado */}
      <div className="space-y-4">
        {documents.map((d) => (
          <LegalDocumentCard key={d.id} docu={d} scrollHeight="h-[60vh]" />
        ))}
      </div>
    </div>
  );
}
