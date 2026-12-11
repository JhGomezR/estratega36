import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/components/layout/providers';
import { FirebaseClientProvider } from '@/firebase';
import { BrandingHead } from '@/components/layout/branding-head';

export const metadata: Metadata = {
  title: 'Estratega 360',
  description: 'Gestión inteligente de campañas políticas.',
  // Icono por defecto (evita los 404 de /favicon.ico y /apple-touch-icon.png que
  // el navegador solicita automáticamente). El branding por tenant lo sobre-
  // escribe en caliente vía <BrandingHead>.
  icons: {
    icon: '/brand/estratega-mark.svg',
    shortcut: '/brand/estratega-mark.svg',
    apple: '/brand/estratega-mark.svg',
  },
  // Next sirve el manifest generado por src/app/manifest.ts en esta ruta.
  manifest: '/manifest.webmanifest',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        {/* Tipografía del sistema de diseño (TailAdmin usa Outfit). */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="font-sans antialiased">
        <Providers>
          <FirebaseClientProvider>
            <BrandingHead />
            {children}
          </FirebaseClientProvider>
        </Providers>
      </body>
    </html>
  );
}
