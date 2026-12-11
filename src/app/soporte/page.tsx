"use client"

import * as React from "react"
import { doc } from "firebase/firestore"
import { LifeBuoy, Mail, Phone, Globe, Loader2 } from "lucide-react"

import { useDoc, useFirestore, useMemoFirebase } from "@/firebase"
import { AXCYS_SUPPORT } from "@/lib/support"
import type { TenantSupportSettings } from "@/lib/types"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

/**
 * Página de SOPORTE del app del tenant (solo lectura).
 *
 * Lee `settings/support` de la base del tenant y muestra a quién contactar:
 *  - Soporte primario  → AXCYS (datos públicos de la empresa).
 *  - Soporte terciario → el reseller asignado al crear el tenant.
 *
 * Si el documento aún no existe (tenants creados antes de esta función), cae a
 * los datos de AXCYS como respaldo seguro.
 */
export default function TenantSupportPage() {
  const firestore = useFirestore()
  const supportRef = useMemoFirebase(
    () => (firestore ? doc(firestore, "settings", "support") : null),
    [firestore]
  )
  const { data, isLoading } = useDoc<TenantSupportSettings>(supportRef)

  // Respaldo: sin doc replicado, mostramos el soporte primario (AXCYS).
  const support = data ?? AXCYS_SUPPORT
  const isPrimario = support.level !== "terciario"

  // Endurecimiento en el render (defensa en profundidad): aunque estos datos los
  // aporta un platformAdmin, saneamos antes de construir hrefs accionables.
  // - email: solo se usa en mailto si tiene forma válida.
  // - teléfono: se reduce a `+` y dígitos.
  // - web: solo se enlaza si el esquema es http(s) (descarta javascript:/data:).
  const safeEmail =
    support.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(support.email)
      ? support.email
      : undefined
  const safePhone = support.phone
    ? support.phone.replace(/[^+\d]/g, "")
    : undefined
  const safeWeb =
    support.web && /^https?:\/\//i.test(support.web) ? support.web : undefined

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Soporte</h1>
        <p className="text-muted-foreground">
          ¿Necesitas ayuda? Estos son tus canales de contacto.
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <LifeBuoy className="h-6 w-6" />
              </span>
              <div>
                <CardTitle>{support.name}</CardTitle>
                {support.legalName && (
                  <CardDescription>{support.legalName}</CardDescription>
                )}
              </div>
            </div>
            <Badge variant={isPrimario ? "default" : "secondary"}>
              {isPrimario ? "Soporte AXCYS" : "Soporte autorizado"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : (
            <div className="space-y-3">
              {safeEmail && (
                <a
                  href={`mailto:${safeEmail}`}
                  className="flex items-center gap-3 rounded-lg border p-3 text-sm transition-colors hover:bg-muted/50"
                >
                  <Mail className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block text-xs text-muted-foreground">
                      Correo
                    </span>
                    <span className="truncate font-medium text-foreground">
                      {safeEmail}
                    </span>
                  </span>
                </a>
              )}

              {safePhone && (
                <a
                  href={`tel:${safePhone}`}
                  className="flex items-center gap-3 rounded-lg border p-3 text-sm transition-colors hover:bg-muted/50"
                >
                  <Phone className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block text-xs text-muted-foreground">
                      Teléfono
                    </span>
                    <span className="truncate font-medium text-foreground">
                      {support.phone}
                    </span>
                  </span>
                </a>
              )}

              {safeWeb && (
                <a
                  href={safeWeb}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-lg border p-3 text-sm transition-colors hover:bg-muted/50"
                >
                  <Globe className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block text-xs text-muted-foreground">
                      Sitio web
                    </span>
                    <span className="truncate font-medium text-foreground">
                      {safeWeb.replace(/^https?:\/\//i, "")}
                    </span>
                  </span>
                </a>
              )}

              {!safeEmail && !safePhone && !safeWeb && (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  Aún no hay datos de contacto configurados. Comunícate con el
                  administrador de la plataforma.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        {isPrimario
          ? "Tu soporte es atendido directamente por AXCYS, proveedor de la plataforma."
          : "Tu soporte es atendido por un proveedor autorizado. Para asuntos de la plataforma, también puedes escribir a AXCYS."}
      </p>
    </div>
  )
}
