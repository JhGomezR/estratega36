'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2, Building2, Users, ShieldCheck, BarChart3, Image as ImageIcon, Package, Bell, ScrollText, CircleDollarSign, CreditCard, Settings, MapPin, MessageSquare, MessageCircle, Scale, LifeBuoy, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useAuth, useCollection, useDefaultDb, useDoc, useMemoFirebase, usePlatformClaims, useTenantResolution } from '@/firebase';
import { usePlatformPermissions } from '@/hooks/usePlatformPermissions';
import { signOut } from 'firebase/auth';
import { collection, doc } from 'firebase/firestore';
import { cn } from '@/lib/utils';
import { isOverdue } from '@/lib/billing';
import type { Tenant, BrandingSettings } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/layout/theme-toggle';
import { BrandFooter } from '@/components/layout/brand-footer';

type NavItem = { href: string; label: string; icon: typeof Building2; perm?: string };

// Secciones del menú, cada una ordenada alfabéticamente por etiqueta.
const NAV_SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Plataforma',
    items: [
      { href: '/admin/stats', label: 'Estadísticas', icon: BarChart3, perm: 'stats:read' },
      { href: '/admin/billing', label: 'Facturación', icon: CircleDollarSign, perm: 'billing:read' },
      { href: '/admin/messaging', label: 'Mensajería', icon: MessageSquare, perm: 'messaging:read' },
      { href: '/admin/notifications', label: 'Notificaciones', icon: Bell, perm: 'notification:read' },
      { href: '/admin/payments', label: 'Pasarela de pago', icon: CreditCard, perm: 'payments:read' },
      { href: '/admin/plans', label: 'Planes', icon: Package, perm: 'plan:read' },
      { href: '/admin/tenants', label: 'Tenants', icon: Building2, perm: 'tenant:read' },
      { href: '/admin/whatsapp', label: 'WhatsApp', icon: MessageCircle, perm: 'whatsapp:read' },
    ],
  },
  {
    title: 'Gestión',
    items: [
      { href: '/admin/logs', label: 'Auditoría', icon: ScrollText, perm: 'audit:read' },
      { href: '/admin/branding', label: 'Branding', icon: ImageIcon, perm: 'branding:update' },
      { href: '/admin/settings', label: 'Configuración', icon: Settings, perm: 'setting:update' },
      // Legal: catálogo de documentos por país (solo lectura). Sin `perm` para que
      // sea visible a cualquier operador de plataforma.
      { href: '/admin/legal', label: 'Legal', icon: Scale },
      { href: '/admin/roles', label: 'Roles de plataforma', icon: ShieldCheck, perm: 'platformRole:read' },
      { href: '/admin/soporte', label: 'Soporte', icon: LifeBuoy, perm: 'setting:update' },
      { href: '/admin/locations', label: 'Ubicación', icon: MapPin, perm: 'location:read' },
      { href: '/admin/users', label: 'Usuarios de plataforma', icon: Users, perm: 'platformUser:read' },
    ],
  },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const claims = usePlatformClaims();
  const resolution = useTenantResolution();
  const { hasPlatformPermission } = usePlatformPermissions();
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  // Aviso en el menú: nº de tenants vencidos (para "Facturación").
  const defaultDb = useDefaultDb();
  const tenantsRef = useMemoFirebase(
    () => (defaultDb && claims?.platformAdmin ? collection(defaultDb, 'tenants') : null),
    [defaultDb, claims?.platformAdmin]
  );
  const { data: allTenants } = useCollection<Tenant>(tenantsRef);
  const overdueCount = (allTenants || []).filter((t) => t.billing && isOverdue(t.billing.paidThrough)).length;

  // Logo de marca para la barra lateral del Control Plane (fallback: texto).
  const brandingRef = useMemoFirebase(() => (defaultDb ? doc(defaultDb, 'settings/branding') : null), [defaultDb]);
  const { data: branding } = useDoc<BrandingSettings>(brandingRef);

  const [collapsed, setCollapsed] = React.useState(false);

  // The AuthGate already redirects non-operators, but guard defensively here too.
  const resolving = resolution.state === 'idle' || resolution.state === 'resolving';

  React.useEffect(() => {
    if (!resolving && claims && !claims.platformAdmin) {
      router.replace('/');
    }
  }, [resolving, claims, router]);

  if (resolving || !claims?.platformAdmin) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin" />
      </div>
    );
  }

  const menuItem = 'group relative flex w-full items-center gap-3 rounded-lg py-2.5 text-theme-sm font-medium transition-colors duration-200';
  const inactive = 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground';
  const active = 'bg-sidebar-accent text-sidebar-accent-foreground';
  const iconBtn = 'inline-flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground';
  const logout = () => signOut(auth).then(() => router.push('/login'));

  return (
    <div className="flex min-h-screen bg-canvas">
      <aside className={cn(
        'sticky top-0 flex h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-300',
        collapsed ? 'w-[84px] px-2' : 'w-[290px] px-4'
      )}>
        {/* Cabecera / marca */}
        <div className="flex h-16 shrink-0 items-center lg:h-[72px]">
          {collapsed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/brand/estratega-mark.svg" alt="Estratega 360" className="mx-auto h-9 w-9" />
          ) : branding?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={branding.logoUrl} alt="Logo" className="h-9 w-auto object-contain" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/brand/estratega-logo.svg" alt="Estratega 360" className="h-9 w-auto" />
          )}
        </div>

        {/* Navegación */}
        <nav className="custom-scrollbar flex flex-1 flex-col gap-6 overflow-y-auto pb-4 pt-2">
          {NAV_SECTIONS.map((section) => {
            const items = section.items.filter((item) => !item.perm || hasPlatformPermission(item.perm));
            if (items.length === 0) return null;
            return (
              <div key={section.title} className="flex flex-col gap-1">
                {!collapsed && (
                  <h3 className="mb-1 px-3 text-theme-xs font-semibold uppercase leading-5 tracking-wider text-sidebar-muted">
                    {section.title}
                  </h3>
                )}
                {items.map(({ href, label, icon: Icon }) => {
                  const isActive = pathname === href || pathname.startsWith(`${href}/`);
                  const hasBadge = href === '/admin/billing' && overdueCount > 0;
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={isActive ? 'page' : undefined}
                      title={collapsed ? label : undefined}
                      className={cn(menuItem, collapsed ? 'justify-center px-0' : 'px-3', isActive ? active : inactive)}
                    >
                      <Icon className={cn('h-5 w-5 shrink-0 transition-colors', isActive ? 'text-sidebar-accent-foreground' : 'text-sidebar-muted')} />
                      {!collapsed && <span className="truncate">{label}</span>}
                      {!collapsed && hasBadge && (
                        <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-semibold text-destructive-foreground">
                          {overdueCount}
                        </span>
                      )}
                      {collapsed && hasBadge && (
                        <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-destructive" />
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Cerrar sesión (en el sidebar, como antes) */}
        <div className="shrink-0 pb-6 pt-2">
          <Button
            variant="outline"
            className={cn('w-full', collapsed && 'px-0')}
            onClick={logout}
            title={collapsed ? 'Cerrar sesión' : undefined}
          >
            <LogOut className={cn('h-4 w-4', !collapsed && 'mr-2')} />
            {!collapsed && 'Cerrar sesión'}
          </Button>
          <BrandFooter className="mt-4" compact={collapsed} />
        </div>
      </aside>

      {/* Columna derecha: navbar superior + contenido */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:px-6 lg:h-[72px]">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}
            className={iconBtn}
          >
            {collapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
          </button>

          <div className="flex items-center gap-2">
            <ThemeToggle />
          </div>
        </header>

        <main className="min-w-0 flex-1 p-6 md:p-8">
          <div className="mx-auto w-full max-w-[1536px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
