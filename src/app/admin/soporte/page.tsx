'use client';

import * as React from 'react';
import { Loader2, LifeBuoy, Save } from 'lucide-react';

import { useAuth } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getSupportConfig, saveSupportConfig, type SupportConfig } from './actions';

const EMPTY: SupportConfig = { name: '', legalName: '', email: '', web: '' };

/**
 * Configuración del SOPORTE PRIMARIO (AXCYS). Edita título, razón social, correo
 * y web que ven los tenants de soporte primario en su página /soporte. Al
 * guardar, se replica a todos los tenants primarios.
 */
export default function AdminSupportPage() {
  const auth = useAuth();
  const { toast } = useToast();

  const [config, setConfig] = React.useState<SupportConfig>(EMPTY);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  const idToken = React.useCallback(async () => {
    const t = await auth.currentUser?.getIdToken();
    if (!t) throw new Error('Sesión no disponible.');
    return t;
  }, [auth]);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await getSupportConfig({ idToken: await idToken() });
        if (active && res.config) setConfig({ ...EMPTY, ...res.config });
      } catch (e: any) {
        toast({ variant: 'destructive', title: 'Error', description: e.message });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [idToken, toast]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await saveSupportConfig({ idToken: await idToken(), config });
      if (res.success) {
        toast({
          variant: 'success',
          title: 'Soporte actualizado',
          description:
            typeof res.updated === 'number'
              ? `Replicado a ${res.updated} de ${res.scanned} tenants primarios.`
              : undefined,
        });
      } else {
        toast({ variant: 'destructive', title: 'Error', description: res.error });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Soporte (AXCYS)</h1>
        <p className="text-muted-foreground">
          Datos de contacto del soporte primario que ven los tenants atendidos por AXCYS.
        </p>
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>Contacto de soporte primario</CardTitle>
              <CardDescription>
                Se muestra en /soporte de los tenants con soporte primario. Al guardar se replica a todos ellos.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : (
            <div className="grid gap-4">
              <div className="space-y-1">
                <Label>Título</Label>
                <Input
                  value={config.name}
                  onChange={(e) => setConfig({ ...config, name: e.target.value })}
                  placeholder="AXCYS"
                />
              </div>
              <div className="space-y-1">
                <Label>Razón social</Label>
                <Input
                  value={config.legalName || ''}
                  onChange={(e) => setConfig({ ...config, legalName: e.target.value })}
                  placeholder="AXCYS CONSULTORÍA Y SERVICIOS DIGITALES S.A.S."
                />
              </div>
              <div className="space-y-1">
                <Label>Correo</Label>
                <Input
                  type="email"
                  value={config.email || ''}
                  onChange={(e) => setConfig({ ...config, email: e.target.value })}
                  placeholder="legal@axcys.com.co"
                />
              </div>
              <div className="space-y-1">
                <Label>Sitio web</Label>
                <Input
                  value={config.web || ''}
                  onChange={(e) => setConfig({ ...config, web: e.target.value })}
                  placeholder="https://axcys.com.co"
                />
              </div>
            </div>
          )}
        </CardContent>
        <CardFooter className="justify-end">
          <Button onClick={save} disabled={saving || loading || !config.name.trim()}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Guardar
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
