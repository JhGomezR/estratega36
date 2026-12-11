import { cn } from '@/lib/utils';

/**
 * Pie de marca del operador: deja constancia de que el aplicativo es
 * "Operado por AXCYS" (AXCYS lo explota y opera bajo licencia exclusiva; la
 * propiedad del software es de su titular). Enlace a su sitio. Se usa en el
 * login, en la barra lateral del app del tenant (estilo "Powered by") y en el
 * panel de administración. Enlace externo seguro (`noopener noreferrer`, nueva
 * pestaña). Sin símbolo ® (marcas no registradas ante la SIC). Textos oficiales
 * en documentacion-estratega360/17-Avisos-Legales-del-Aplicativo.md.
 * No usa hooks → sirve tanto en Server como en Client Components.
 */
export function BrandFooter({
  className,
  compact = false,
}: {
  className?: string;
  /** Versión corta ("AXCYS") para barras laterales colapsadas. */
  compact?: boolean;
}) {
  const link = (
    <a
      href="https://axcys.com.co"
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold text-foreground/70 underline-offset-2 transition-colors hover:text-primary hover:underline"
    >
      AXCYS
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
        <span title="Operado por AXCYS — axcys.com.co">{link}</span>
      ) : (
        <span>Operado por {link}</span>
      )}
    </div>
  );
}
