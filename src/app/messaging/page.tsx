'use client';

import * as React from 'react';
import { collection } from 'firebase/firestore';
import { Loader2, Send, RefreshCw, MessageSquare, ShieldAlert } from 'lucide-react';
import { useAuth, useCollection, useFirestore, useMemoFirebase } from '@/firebase';
import { getImpersonatedTenantId } from '@/firebase/tenant-db';
import { usePermissions } from '@/hooks/usePermissions';
import { countSms } from '@/lib/sms-segments';
import { formatDateTime } from '@/lib/tz';
import type { Campaign, SmsMessage } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { GeoPicker, type LatLng } from '@/components/messaging/geo-picker';
import { estimateSms, sendSmsAction, listMyMessages, reconcileMyMessages, type Audience, type SmsEstimate } from './actions';

const STATUS_BADGE: Record<string, { label: string; className?: string; variant?: 'secondary' | 'outline' | 'destructive' }> = {
  queued: { label: 'En cola', className: 'bg-blue-600 text-white hover:bg-blue-600' },
  processing: { label: 'Procesando', className: 'bg-blue-600 text-white hover:bg-blue-600' },
  sent: { label: 'Enviado', className: 'bg-emerald-600 text-white hover:bg-emerald-600' },
  failed: { label: 'Fallido', variant: 'destructive' },
  cancelled: { label: 'Cancelado', variant: 'outline' },
};

export default function MessagingPage() {
  const auth = useAuth();
  const db = useFirestore();
  const { toast } = useToast();
  const { hasPermission } = usePermissions();
  const canView = hasPermission('message:read');
  const canSend = hasPermission('message:create');

  const campaignsRef = useMemoFirebase(() => collection(db, 'campaigns'), [db]);
  const { data: campaigns } = useCollection<Campaign>(campaignsRef);

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const [audienceType, setAudienceType] = React.useState<'all' | 'campaign' | 'geo'>('all');
  const [campaignId, setCampaignId] = React.useState<string>('');
  const [geoCenter, setGeoCenter] = React.useState<LatLng | null>(null);
  const [content, setContent] = React.useState('');
  const [flashSms, setFlashSms] = React.useState(false);
  const [personalized, setPersonalized] = React.useState(false);
  const [scheduleEnabled, setScheduleEnabled] = React.useState(false);
  const [scheduledAt, setScheduledAt] = React.useState('');
  const [estimate, setEstimate] = React.useState<SmsEstimate | null>(null);
  const [estimating, setEstimating] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [messages, setMessages] = React.useState<(SmsMessage & { id: string })[]>([]);
  const [loadingHistory, setLoadingHistory] = React.useState(false);

  const sms = React.useMemo(() => countSms(content), [content]);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  const audience = React.useCallback((): Audience => {
    if (audienceType === 'campaign' && campaignId) {
      const name = (campaigns || []).find((c) => c.id === campaignId)?.name;
      return { type: 'campaign', campaignId, label: name ? `Campaña: ${name}` : undefined };
    }
    if (audienceType === 'geo') {
      return { type: 'geo', center: geoCenter ?? undefined, label: 'Geocerca' };
    }
    return { type: 'all', label: 'Todos los votantes' };
  }, [audienceType, campaignId, campaigns, geoCenter]);

  const refreshEstimate = React.useCallback(async () => {
    setEstimating(true);
    try {
      const res = await estimateSms({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId(), audience: audience(), content });
      if (res.error) { toast({ variant: 'destructive', title: 'Error', description: res.error }); setEstimate(null); }
      else setEstimate(res.estimate || null);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally { setEstimating(false); }
  }, [audience, content, toast]);

  const loadHistory = React.useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await listMyMessages({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId(), limit: 50 });
      if (res.error) toast({ variant: 'destructive', title: 'Error', description: res.error });
      else setMessages(res.messages || []);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally { setLoadingHistory(false); }
  }, [toast]);

  // «Actualizar»: primero CONCILIA el estado de los envíos pendientes con el
  // operador (Inalambria) y luego recarga el historial, para que «En cola» pase
  // a «Enviado»/«Fallido» según lo realmente procesado.
  const refreshHistory = React.useCallback(async () => {
    setLoadingHistory(true);
    try {
      const tk = await idToken();
      const tid = getImpersonatedTenantId();
      const rec = await reconcileMyMessages({ idToken: tk, impersonatedTenantId: tid });
      if (rec.error) toast({ variant: 'destructive', title: 'Error', description: rec.error });
      const res = await listMyMessages({ idToken: tk, impersonatedTenantId: tid, limit: 50 });
      if (res.error) toast({ variant: 'destructive', title: 'Error', description: res.error });
      else {
        setMessages(res.messages || []);
        if (rec.updated && rec.updated > 0) {
          toast({ variant: 'success', title: 'Estado actualizado', description: `${rec.updated} envío(s) conciliado(s) con el operador.` });
        }
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally { setLoadingHistory(false); }
  }, [toast]);

  React.useEffect(() => { if (canView) loadHistory(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [canView]);

  // Actualiza la estimación (incl. nº de destinatarios) automáticamente al elegir la audiencia,
  // sin tener que pulsar «Estimar». Se omite cuando falta el dato obligatorio (campaña o punto geo).
  React.useEffect(() => {
    if (!canView) return;
    if (audienceType === 'campaign' && !campaignId) { setEstimate(null); return; }
    if (audienceType === 'geo' && !geoCenter) { setEstimate(null); return; }
    refreshEstimate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, audienceType, campaignId, geoCenter]);

  const send = async () => {
    if (!content.trim()) { toast({ variant: 'destructive', title: 'Mensaje vacío' }); return; }
    setSending(true);
    try {
      const scheduledIso = scheduleEnabled && scheduledAt ? new Date(scheduledAt).toISOString() : undefined;
      const res = await sendSmsAction({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId(), audience: audience(), content: content.trim(), flashSms, personalized, scheduledAt: scheduledIso });
      if (res.success) {
        toast({ variant: 'success', title: 'Envío registrado', description: res.jobId ? `En cola (job ${res.jobId.slice(0, 8)}…)` : 'Enviado.' });
        setContent('');
        await Promise.all([loadHistory(), refreshEstimate()]);
      } else {
        toast({ variant: 'destructive', title: 'No se pudo enviar', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally { setSending(false); }
  };

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-10 w-10" />
        <p className="text-lg font-medium">No tienes acceso a Mensajería</p>
        <p className="text-sm">Tu rol no incluye el permiso <code>message:read</code>.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight"><MessageSquare className="h-7 w-7" /> Mensajería SMS</h1>
        <p className="text-muted-foreground">Envía SMS a tu base de votantes. El consumo descuenta del cupo mensual de tu plan.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Compositor */}
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Nuevo envío</CardTitle><CardDescription>Mismo texto para toda la audiencia seleccionada.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Audiencia</Label>
                <Select value={audienceType} onValueChange={(v) => setAudienceType(v as 'all' | 'campaign' | 'geo')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos los votantes</SelectItem>
                    <SelectItem value="campaign">Por campaña</SelectItem>
                    <SelectItem value="geo">Geocerca (radio desde admin)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {audienceType === 'campaign' && (
                <div className="space-y-1">
                  <Label>Campaña</Label>
                  <Select value={campaignId} onValueChange={setCampaignId}>
                    <SelectTrigger><SelectValue placeholder="Selecciona…" /></SelectTrigger>
                    <SelectContent>
                      {(campaigns || []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {/* Conteo de destinatarios en vivo según la audiencia elegida. */}
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {estimating ? (
                <span className="inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Calculando destinatarios…</span>
              ) : estimate ? (
                <>Se enviará a <strong className="text-foreground">{estimate.recipients.toLocaleString('es-CO')}</strong>{' '}
                {estimate.recipients === 1 ? 'destinatario' : 'destinatarios'}
                {estimate.geofenceRadiusKm != null ? ` dentro de ${estimate.geofenceRadiusKm} km` : ''}.
                {estimate.recipients === 0 && ' Revisa que la audiencia tenga votantes con teléfono válido.'}</>
              ) : audienceType === 'campaign' && !campaignId ? (
                'Selecciona una campaña para ver cuántos destinatarios recibirán el mensaje.'
              ) : audienceType === 'geo' && !geoCenter ? (
                'Marca el punto de la geocerca para ver cuántos destinatarios recibirán el mensaje.'
              ) : null}
            </p>

            {audienceType === 'geo' && (
              <div className="space-y-2">
                <Label>Punto de la geocerca</Label>
                {apiKey && apiKey !== 'YOUR_GOOGLE_MAPS_API_KEY_HERE' ? (
                  <>
                    <GeoPicker apiKey={apiKey} value={geoCenter} onChange={setGeoCenter} />
                    <p className="text-xs text-muted-foreground">
                      {geoCenter
                        ? `Centro: ${geoCenter.lat.toFixed(5)}, ${geoCenter.lng.toFixed(5)}. El radio lo define administración.`
                        : 'Haz clic en el mapa para marcar el centro. El radio lo define administración.'}
                    </p>
                  </>
                ) : (
                  <p className="rounded-md border border-orange-500/40 bg-orange-500/10 p-2 text-xs text-orange-600 dark:text-orange-400">
                    Falta configurar <code>NEXT_PUBLIC_GOOGLE_MAPS_API_KEY</code> para usar el mapa.
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1">
              <Label>Mensaje</Label>
              <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={5} placeholder="Escribe tu mensaje…" />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{sms.length} caracteres · {sms.encoding}</span>
                <span><strong className="text-foreground">{sms.segments}</strong> SMS por destinatario</span>
              </div>
            </div>

            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={personalized} onCheckedChange={(v) => setPersonalized(!!v)} />
                <span>Personalizar con variables</span>
              </label>
              {personalized && (
                <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
                  Usa <code>{'{{nombre}}'}</code> y <code>{'{{apellido}}'}</code> en el texto; se reemplazan con los datos de cada votante.
                </p>
              )}
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={flashSms} onCheckedChange={(v) => setFlashSms(!!v)} />
                <span>Flash SMS (aparece directo en pantalla)</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={scheduleEnabled} onCheckedChange={(v) => setScheduleEnabled(!!v)} />
                <span>Programar envío</span>
              </label>
              {scheduleEnabled && (
                <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} className="w-full sm:w-64" />
              )}
            </div>

            <div className="flex gap-2">
              <Button variant="outline" onClick={refreshEstimate} disabled={estimating}>
                {estimating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Estimar
              </Button>
              <Button onClick={send} disabled={sending || !canSend || !content.trim() || (audienceType === 'campaign' && !campaignId) || (audienceType === 'geo' && !geoCenter) || (scheduleEnabled && !scheduledAt)}>
                {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />} {scheduleEnabled ? 'Programar' : 'Enviar'}
              </Button>
            </div>
            {!canSend && <p className="text-xs text-muted-foreground">Tu rol permite ver pero no enviar (<code>message:create</code>).</p>}
          </CardContent>
        </Card>

        {/* Estimación / cupo */}
        <Card>
          <CardHeader><CardTitle>Estimación</CardTitle><CardDescription>Destinatarios y cupo del mes.</CardDescription></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {!estimate ? (
              <p className="text-muted-foreground">Pulsa «Estimar» para calcular.</p>
            ) : (
              <>
                {!estimate.configured && (
                  <div className="rounded-md border border-orange-500/40 bg-orange-500/10 p-2 text-xs text-orange-600 dark:text-orange-400">
                    La integración de SMS aún no está configurada por la plataforma.
                  </div>
                )}
                <Row label="Destinatarios" value={estimate.recipients.toLocaleString('es-CO')} />
                {estimate.geofenceRadiusKm != null && <Row label="Radio geocerca" value={`${estimate.geofenceRadiusKm} km`} />}
                <Row label="SMS por destinatario" value={String(estimate.segments)} />
                <Row label="Mensajes estimados" value={estimate.estimatedMessages.toLocaleString('es-CO')} strong />
                <div className="my-2 border-t" />
                <Row label="Cupo del mes" value={estimate.limit > 0 ? estimate.limit.toLocaleString('es-CO') : 'Ilimitado'} />
                <Row label="Usado" value={estimate.used.toLocaleString('es-CO')} />
                <Row label="Disponible" value={estimate.remaining === null ? 'Ilimitado' : estimate.remaining.toLocaleString('es-CO')} strong />
                {estimate.remaining !== null && estimate.estimatedMessages > estimate.remaining && (
                  <p className="text-xs text-destructive">El envío supera el cupo disponible.</p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Historial */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div><CardTitle>Historial</CardTitle><CardDescription>Envíos recientes de este tenant.</CardDescription></div>
          <Button variant="outline" size="sm" onClick={refreshHistory} disabled={loadingHistory}>
            {loadingHistory ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Actualizar
          </Button>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[150px]">Fecha</TableHead>
                  <TableHead className="min-w-[160px]">Audiencia</TableHead>
                  <TableHead>Mensaje</TableHead>
                  <TableHead className="text-center">Dest.</TableHead>
                  <TableHead className="text-center">Mensajes</TableHead>
                  <TableHead className="text-center">Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {messages.length === 0 && (
                  <TableRow><TableCell colSpan={6} className="py-10 text-center text-muted-foreground">Sin envíos todavía.</TableCell></TableRow>
                )}
                {messages.map((m) => {
                  const badge = STATUS_BADGE[m.status] || { label: m.status };
                  return (
                    <TableRow key={m.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatDateTime(m.createdAt)}</TableCell>
                      <TableCell className="text-sm">{m.audience}</TableCell>
                      <TableCell className="max-w-[320px] truncate text-sm text-muted-foreground" title={m.content}>{m.content}</TableCell>
                      <TableCell className="text-center">{m.recipientsCount}</TableCell>
                      <TableCell className="text-center">{m.actualMessages ?? m.estimatedMessages}</TableCell>
                      <TableCell className="text-center">
                        <Badge className={badge.className} variant={badge.variant}>{badge.label}</Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={strong ? 'font-semibold' : ''}>{value}</span>
    </div>
  );
}
