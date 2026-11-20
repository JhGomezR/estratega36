'use client';

/**
 * Panel de CONEXIÓN de WhatsApp (Fase F): el tenant conecta su número por QR.
 * Muestra estado, uso del mes y si hay un flujo publicado. Al conectar, pide el
 * QR a Evolution (vía Server Action) y hace polling hasta que el número queda
 * emparejado. No recibe secretos: todo pasa por las Server Actions.
 */

import * as React from 'react';
import { Loader2, QrCode, CheckCircle2, AlertTriangle, RefreshCw, Smartphone } from 'lucide-react';
import { useAuth } from '@/firebase';
import { getImpersonatedTenantId } from '@/firebase/tenant-db';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { getWhatsappStatus, connectWhatsapp, type WhatsappStatus } from '@/app/messaging/whatsapp/connect-actions';

export function ConnectionPanel({ canConnect }: { canConnect: boolean }) {
  const auth = useAuth();
  const { toast } = useToast();
  const [status, setStatus] = React.useState<WhatsappStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [connecting, setConnecting] = React.useState(false);
  const [qr, setQr] = React.useState<string | null>(null);
  const [pairing, setPairing] = React.useState<string | null>(null);

  const idToken = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  };

  const refresh = React.useCallback(async () => {
    try {
      const res = await getWhatsappStatus({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId() });
      if (res.error) toast({ variant: 'destructive', title: 'Estado', description: res.error });
      else if (res.status) {
        setStatus(res.status);
        if (res.status.connected) setQr(null); // ya emparejado: ocultar QR
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => { refresh(); }, [refresh]);

  // Polling mientras hay un QR pendiente (esperando el emparejamiento).
  React.useEffect(() => {
    if (!qr || status?.connected) return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [qr, status?.connected, refresh]);

  const connect = async () => {
    setConnecting(true);
    setQr(null);
    setPairing(null);
    try {
      const res = await connectWhatsapp({ idToken: await idToken(), impersonatedTenantId: getImpersonatedTenantId() });
      if (res.error) {
        toast({ variant: 'destructive', title: 'No se pudo conectar', description: res.error });
      } else if (res.result) {
        if (res.result.qrBase64) setQr(res.result.qrBase64);
        if (res.result.pairingCode) setPairing(res.result.pairingCode);
        if (!res.result.qrBase64 && res.result.state === 'open') {
          toast({ variant: 'success', title: 'Conectado', description: 'El número ya está emparejado.' });
        }
        await refresh();
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setConnecting(false);
    }
  };

  if (loading) {
    return (
      <Card><CardContent className="flex h-28 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></CardContent></Card>
    );
  }

  if (!status?.ready) {
    return (
      <Card className="border-amber-300">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4 text-amber-600" /> WhatsApp no está activo en el servidor</CardTitle>
          <CardDescription>Falta configurar Postgres (DATABASE_URL) y/o Evolution (EVOLUTION_URL, EVOLUTION_API_KEY). Cuando el stack esté arriba, este panel permitirá conectar el número.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const stateBadge = status.connected
    ? <Badge className="bg-emerald-600 hover:bg-emerald-600"><CheckCircle2 className="mr-1 h-3 w-3" /> Conectado</Badge>
    : <Badge variant="secondary">{status.state === 'connecting' ? 'Conectando…' : 'Desconectado'}</Badge>;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Smartphone className="h-5 w-5" /> Conexión de WhatsApp {stateBadge}
        </CardTitle>
        <CardDescription>
          Enviados este mes: <strong>{status.usage.sent}</strong>{status.usage.limit > 0 ? ` / ${status.usage.limit}` : ' (sin límite)'}.
          {' '}{status.hasPublishedFlow ? 'Hay un flujo publicado.' : 'Aún no has publicado un flujo (el bot no responderá hasta publicarlo).'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!status.connected && canConnect && (
          <div className="flex items-center gap-2">
            <Button onClick={connect} disabled={connecting}>
              {connecting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <QrCode className="mr-2 h-4 w-4" />}
              {qr ? 'Regenerar QR' : 'Conectar número'}
            </Button>
            <Button variant="outline" size="icon" onClick={refresh} title="Actualizar estado"><RefreshCw className="h-4 w-4" /></Button>
          </div>
        )}

        {status.connected && (
          <div className="flex items-center gap-2 text-sm text-emerald-700">
            <CheckCircle2 className="h-4 w-4" /> Número emparejado y escuchando mensajes.
            <Button variant="outline" size="sm" onClick={refresh}><RefreshCw className="mr-1 h-3 w-3" /> Actualizar</Button>
          </div>
        )}

        {qr && !status.connected && (
          <div className="flex flex-col items-center gap-2 rounded-lg border bg-muted/30 p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.startsWith('data:') ? qr : `data:image/png;base64,${qr}`} alt="Código QR de WhatsApp" className="h-56 w-56" />
            <p className="text-sm text-muted-foreground">Abre WhatsApp → <strong>Dispositivos vinculados</strong> → <strong>Vincular un dispositivo</strong> y escanea este código.</p>
            {pairing && <p className="text-sm">O usa el código: <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{pairing}</code></p>}
            <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Esperando el emparejamiento…</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
