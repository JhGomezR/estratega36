"use client";

import { FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { LegalDocument } from "@/lib/legal/documents";

/** Render ligero del cuerpo del documento (encabezados "## " y viñetas "- "). */
export function LegalDocumentBody({ body }: { body: string }) {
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

/**
 * Tarjeta de un documento legal. `scrollHeight` controla el alto del área de
 * lectura (p. ej. "h-56" en el gate, "h-[60vh]" en el catálogo de plataforma).
 */
export function LegalDocumentCard({
  docu,
  scrollHeight = "h-56",
}: {
  docu: LegalDocument;
  scrollHeight?: string;
}) {
  return (
    <div className="rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/30 px-4 py-2">
        <FileText className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-medium">{docu.title}</span>
        <Badge variant="outline" className="ml-auto text-xs">
          {docu.version}
        </Badge>
      </div>
      <ScrollArea className={`${scrollHeight} px-4 py-3`}>
        <LegalDocumentBody body={docu.body} />
      </ScrollArea>
    </div>
  );
}
