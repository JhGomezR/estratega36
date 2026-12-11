import type { MetadataRoute } from 'next';

/**
 * Manifest web mínimo. Next lo sirve en `/manifest.webmanifest` (evita el 404
 * que solicitan los navegadores). El branding visible (nombre/colores/íconos
 * por tenant) se aplica en caliente desde Firestore vía <BrandingHead>; aquí
 * solo dejamos valores neutros de la plataforma.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Estratega 360',
    short_name: 'Estratega 360',
    description: 'Gestión inteligente de campañas políticas.',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [
      {
        src: '/brand/estratega-mark.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
