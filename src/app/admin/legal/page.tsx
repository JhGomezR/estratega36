"use client";

import * as React from "react";
import { collection, doc } from "firebase/firestore";
import { Scale, Save, UploadCloud, Loader2, Eye, History, Database } from "lucide-react";
import { useAuth, useCollection, useDefaultDb, useDoc, useMemoFirebase } from "@/firebase";
import {
  LEGAL_COUNTRIES,
  getLegalCountry,
  LEGAL_DOC_KINDS,
  legalCatalogKey,
  legalDocTitle,
  type LegalCountryCode,
  type LegalDocKind,
} from "@/lib/legal/documents";
import { renderLegalHtml } from "@/lib/legal/render";
import type { LegalDocumentCatalog, LegalDocumentVersion } from "@/lib/types";
import { RichTextEditor } from "@/components/legal/rich-text-editor";
import { LegalHtmlBody } from "@/components/legal/legal-document-view";
import { seedLegalCatalog, saveLegalDraft, publishLegalVersion } from "./actions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";

function sampleParams(country: LegalCountryCode) {
  return {
    companyName: "[Razón social del cliente]",
    representativeName: "[Representante legal del cliente]",
    dataRegion: "[Región de datos del cliente]",
    country,
  };
}

/** Editor + publicación + historial de UN documento (país + tipo). */
function DocEditor({ country, kind }: { country: LegalCountryCode; kind: LegalDocKind }) {
  const auth = useAuth();
  const defaultDb = useDefaultDb();
  const { toast } = useToast();
  const key = legalCatalogKey(country, kind);

  const catRef = useMemoFirebase(
    () => (defaultDb ? doc(defaultDb, "legalDocuments", key) : null),
    [defaultDb, key]
  );
  const { data: catalog, isLoading } = useDoc<LegalDocumentCatalog>(catRef);

  const versionsRef = useMemoFirebase(
    () => (defaultDb ? collection(defaultDb, "legalDocuments", key, "versions") : null),
    [defaultDb, key]
  );
  const { data: versions } = useCollection<LegalDocumentVersion>(versionsRef);

  const [html, setHtml] = React.useState("");
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const [confirmPublish, setConfirmPublish] = React.useState(false);
  const [viewVersion, setViewVersion] = React.useState<LegalDocumentVersion | null>(null);

  // Sincroniza el borrador cargado del catálogo mientras el usuario no edite.
  React.useEffect(() => {
    if (!dirty && typeof catalog?.draftHtml === "string") setHtml(catalog.draftHtml);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog?.draftHtml]);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error("Sesión no disponible.");
    return t;
  };

  const title = catalog?.draftTitle || legalDocTitle(kind, getLegalCountry(country).name);
  const currentVersion = catalog?.currentVersion || 0;

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveLegalDraft({ idToken: await idToken(), country, kind, html, title });
      if (res.success) { setDirty(false); toast({ variant: "success", title: "Borrador guardado" }); }
      else toast({ variant: "destructive", title: "Error", description: res.error });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Error", description: e.message });
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const token = await idToken();
      // Asegura que el borrador editado quede guardado antes de publicar.
      if (dirty) {
        const saveRes = await saveLegalDraft({ idToken: token, country, kind, html, title });
        if (!saveRes.success) throw new Error(saveRes.error || "No se pudo guardar el borrador.");
        setDirty(false);
      }
      const res = await publishLegalVersion({ idToken: token, country, kind });
      if (res.success) {
        toast({
          variant: res.failedTenants ? "destructive" : "success",
          title: `Publicada v${res.version}`,
          description: `${res.affectedTenants ?? 0} tenant(s) de ${getLegalCountry(country).name} deberán re-aceptar.${res.failedTenants ? ` ⚠️ ${res.failedTenants} fallaron la propagación (revisa logs / reintenta).` : ""}`,
        });
        setConfirmPublish(false);
      } else {
        toast({ variant: "destructive", title: "Error", description: res.error });
      }
    } catch (e: any) {
      toast({ variant: "destructive", title: "Error", description: e.message });
    } finally {
      setPublishing(false);
    }
  };

  const sortedVersions = React.useMemo(
    () => [...(versions || [])].sort((a, b) => b.version - a.version),
    [versions]
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle className="text-base capitalize">{kind}</CardTitle>
          <CardDescription>{title}</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {currentVersion > 0 ? (
            <Badge variant="outline">Vigente v{currentVersion}</Badge>
          ) : (
            <Badge variant="outline" className="border-amber-300 text-amber-600">Sin publicar</Badge>
          )}
          {dirty && <Badge variant="secondary">Borrador sin guardar</Badge>}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : (
          <Tabs defaultValue="edit">
            <TabsList>
              <TabsTrigger value="edit">Editar</TabsTrigger>
              <TabsTrigger value="preview"><Eye className="mr-1 h-4 w-4" /> Vista previa</TabsTrigger>
              <TabsTrigger value="history"><History className="mr-1 h-4 w-4" /> Historial</TabsTrigger>
            </TabsList>

            <TabsContent value="edit" className="space-y-3">
              <RichTextEditor value={html} onChange={(h) => { setHtml(h); setDirty(true); }} />
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={handleSave} disabled={saving || publishing}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Guardar borrador
                </Button>
                <Button onClick={() => setConfirmPublish(true)} disabled={saving || publishing || !html.trim()}>
                  {publishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UploadCloud className="mr-2 h-4 w-4" />}
                  Publicar nueva versión
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Usa <strong>Insertar variable</strong> para campos como el nombre del cliente o la ley aplicable; se completan automáticamente en cada tenant.
              </p>
            </TabsContent>

            <TabsContent value="preview">
              <ScrollArea className="h-[60vh] rounded-md border p-4">
                <LegalHtmlBody html={renderLegalHtml(html, sampleParams(country))} />
              </ScrollArea>
            </TabsContent>

            <TabsContent value="history">
              {sortedVersions.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">Aún no hay versiones publicadas.</p>
              ) : (
                <div className="divide-y rounded-md border">
                  {sortedVersions.map((v) => (
                    <div key={v.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <div>
                        <span className="font-medium">v{v.version}</span>
                        <span className="ml-2 text-muted-foreground">
                          {v.publishedAt?.slice(0, 10)} · {v.publishedByName}
                        </span>
                        {v.version === currentVersion && <Badge variant="default" className="ml-2">vigente</Badge>}
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => setViewVersion(v)}>
                        <Eye className="mr-1 h-4 w-4" /> Ver
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>
        )}
      </CardContent>

      {/* Confirmar publicación */}
      <Dialog open={confirmPublish} onOpenChange={(o) => !o && setConfirmPublish(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publicar nueva versión</DialogTitle>
            <DialogDescription>
              Se publicará <strong>v{currentVersion + 1}</strong> de «{kind}» para {getLegalCountry(country).name}. Todos los tenants de ese país que ya tengan legal activado <strong>deberán volver a aceptar</strong> antes de seguir usando la plataforma.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmPublish(false)} disabled={publishing}>Cancelar</Button>
            <Button onClick={handlePublish} disabled={publishing}>
              {publishing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Publicar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Ver versión del historial */}
      <Dialog open={!!viewVersion} onOpenChange={(o) => !o && setViewVersion(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{viewVersion?.title} · v{viewVersion?.version}</DialogTitle>
            <DialogDescription>
              Publicada {viewVersion?.publishedAt?.slice(0, 10)} por {viewVersion?.publishedByName}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="h-[60vh] rounded-md border p-4">
            {viewVersion && <LegalHtmlBody html={renderLegalHtml(viewVersion.html, sampleParams(country))} />}
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export default function AdminLegalPage() {
  const auth = useAuth();
  const { toast } = useToast();
  const [country, setCountry] = React.useState<LegalCountryCode>("CO");
  const [seeding, setSeeding] = React.useState(false);

  const info = getLegalCountry(country);

  const handleSeed = async () => {
    setSeeding(true);
    try {
      const t = await auth.currentUser?.getIdToken();
      if (!t) throw new Error("Sesión no disponible.");
      const res = await seedLegalCatalog({ idToken: t });
      if (res.success) toast({ variant: "success", title: "Catálogo inicializado", description: `Documentos publicados: ${res.created ?? 0}.` });
      else toast({ variant: "destructive", title: "Error", description: res.error });
    } catch (e: any) {
      toast({ variant: "destructive", title: "Error", description: e.message });
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Scale className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Documentos legales</h1>
            <p className="text-sm text-muted-foreground">
              Edita y publica el consentimiento y el contrato por país. Cada publicación crea una versión y obliga a re-aceptar a los tenants del país.
            </p>
          </div>
        </div>
        <Button variant="outline" onClick={handleSeed} disabled={seeding}
          title="Crea la versión 1 de cada documento/país desde el contenido base, si aún no existe.">
          {seeding ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Database className="mr-2 h-4 w-4" />}
          Inicializar catálogo
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {LEGAL_COUNTRIES.map((c) => (
          <Button
            key={c.code}
            variant={c.code === country ? "default" : "outline"}
            size="sm"
            onClick={() => setCountry(c.code)}
            className={c.code === country ? "text-white hover:text-white" : undefined}
          >
            {c.name}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{info.name} — marco aplicable</CardTitle>
          <CardDescription>Referencia normativa usada para las variables de los documentos.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          <div><p className="font-medium text-foreground">Ley / marco</p><p className="text-muted-foreground">{info.law}</p></div>
          <div><p className="font-medium text-foreground">Autoridad de control</p><p className="text-muted-foreground">{info.authority}</p></div>
          <div><p className="font-medium text-foreground">Derechos del titular</p><p className="text-muted-foreground">{info.rights}</p></div>
          <div><p className="font-medium text-foreground">Datos políticos (nota)</p><p className="text-muted-foreground">{info.consentNote}</p></div>
        </CardContent>
      </Card>

      {LEGAL_DOC_KINDS.map((kind) => (
        <DocEditor key={`${country}-${kind}`} country={country} kind={kind} />
      ))}
    </div>
  );
}
