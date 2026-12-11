import { cn } from '@/lib/utils';

/**
 * Pie de marca del fabricante: deja constancia de que el producto es de AXCYS
 * (marca registrada) con enlace a su sitio. Se usa en el login, en la barra
 * lateral del app del tenant (marca blanca, estilo "Powered by") y en el panel
 * de administración. Enlace externo seguro (`noopener noreferrer`, nueva
 * pestaña). No usa hooks → sirve tanto en Server como en Client Components.
 */
export function BrandFooter({
  className,
  compact = false,
}: {
  className?: string;
  /** Versión corta ("AXCYS®") para barras laterales colapsadas. */
  compact?: boolean;
}) {
  const link = (
    <a
      href="https://axcys.com.co"
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold text-foreground/70 underline-offset-2 transition-colors hover:text-primary hover:underline"
    >
      AXCYS<sup className="text-[0.65em]">®</sup>
    </a>
  );

  return (
    <div
      className={cn(
        'text-center text-theme-xs leading-5 text-muted-foreground',
        className
      )}
    >
      {compact ? (
        <span title="Producto de AXCYS® — axcys.com.co">{link}</span>
      ) : (
        <span>Producto de {link}</span>
      )}
    </div>
  );
}
