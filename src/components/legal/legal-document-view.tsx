"use client";

import { FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

/** Estilos para el HTML renderizado de un documento legal (h2/h3/listas/p). */
const LEGAL_PROSE = cn(
  "text-sm leading-relaxed",
  "[&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-foreground",
  "[&_h3]:mt-3 [&_h3]:font-semibold [&_h3]:text-foreground",
  "[&_p]:my-2 [&_p]:text-muted-foreground",
  "[&_ul]:my-2 [&_ul]:ml-5 [&_ul]:list-disc [&_ul]:text-muted-foreground",
  "[&_ol]:my-2 [&_ol]:ml-5 [&_ol]:list-decimal [&_ol]:text-muted-foreground",
  "[&_li]:my-1 [&_a]:text-primary [&_a]:underline [&_strong]:text-foreground [&_strong]:font-semibold"
);

/** Render del cuerpo de un documento legal a partir de HTML YA SANITIZADO. */
export function LegalHtmlBody({ html, className }: { html: string; className?: string }) {
  return (
    <div
      className={cn(LEGAL_PROSE, className)}
      // El HTML llega sanitizado por `renderLegalHtml`/`sanitizeLegalHtml`.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * Tarjeta de un documento legal. `html` debe venir SANITIZADO. `scrollHeight`
 * controla el alto del área de lectura.
 */
export function LegalDocumentCard({
  title,
  versionLabel,
  html,
  scrollHeight = "h-56",
}: {
  title: string;
  versionLabel?: string;
  html: string;
  scrollHeight?: string;
}) {
  return (
    <div className="rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/30 px-4 py-2">
        <FileText className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-medium">{title}</span>
        {versionLabel && (
          <Badge variant="outline" className="ml-auto text-xs">
            {versionLabel}
          </Badge>
        )}
      </div>
      <ScrollArea className={`${scrollHeight} px-4 py-3`}>
        <LegalHtmlBody html={html} />
      </ScrollArea>
    </div>
  );
}
