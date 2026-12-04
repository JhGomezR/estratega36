"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LegalDocumentsPanel } from "@/components/legal/legal-documents-panel";

export default function LegalPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Documentos legales</CardTitle>
        <CardDescription>
          Consentimiento de tratamiento de datos de manejo especial y contrato de prestación de
          servicios aplicables a tu país. Aquí puedes consultarlos y ver el estado de aceptación.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <LegalDocumentsPanel />
      </CardContent>
    </Card>
  );
}
