"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LegalDocumentsPanel } from "@/components/legal/legal-documents-panel";

export default function LegalPage() {
  return (
    <div className="space-y-6">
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

      <Card>
        <CardHeader>
          <CardTitle>Titularidad del software</CardTitle>
          <CardDescription>Propiedad, operación y marcas de Estratega 360.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            Estratega 360 es una obra protegida por derecho de autor. Su autor y titular es{" "}
            <strong>Jhon Alexander Gómez Ruiz</strong>, registrado ante la Dirección Nacional de
            Derecho de Autor. <strong>AXCYS Consultoría y Servicios Digitales S.A.S.</strong> (NIT
            902.102.510-5) opera la plataforma bajo licencia exclusiva.
          </p>
          <p>
            En materia de protección de datos, el responsable del tratamiento es el cliente
            (tenant); AXCYS actúa como encargado.
          </p>
          <p className="text-xs">
            © 2026 Jhon Alexander Gómez Ruiz. Todos los derechos reservados. Operado por{" "}
            <a
              href="https://axcys.com.co"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline-offset-2 hover:underline"
            >
              AXCYS
            </a>
            .
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
