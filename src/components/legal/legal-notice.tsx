"use client";

import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Aviso in-app para módulos que tratan datos de MANEJO ESPECIAL (Votantes,
 * Caseo, WhatsApp, Mapa de Red). Recuerda que el responsable es el cliente y
 * enlaza a los documentos legales.
 */
export function LegalNotice({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200",
        className
      )}
    >
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        Datos de <strong>manejo especial</strong>. El responsable del tratamiento y de su
        recolección (incluido el trabajo de campo) es exclusivamente el cliente.{" "}
        <Link href="/legal" className="underline underline-offset-2">
          Ver documentos legales
        </Link>
        .
      </span>
    </div>
  );
}
