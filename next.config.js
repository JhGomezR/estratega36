/** @type {import('next').NextConfig} */
const nextConfig = {
  /* config options here */

  // Salida autocontenida (.next/standalone) para una imagen Docker mínima.
  output: 'standalone',

  // Don't advertise the framework/version (fingerprinting). DAST finding.
  poweredByHeader: false,

  // react-simple-maps (y sus deps d3-*) se distribuyen como ESM; transpilarlos
  // evita el error "Cannot use import statement outside a module" en SSR.
  transpilePackages: ['react-simple-maps'],

  // Baseline security headers (were entirely absent — DAST finding).
  // CN-005: Content-Security-Policy. Se emite en modo REPORT-ONLY: el navegador
  // NO bloquea nada, solo reportaria violaciones — es seguro para produccion y
  // da defensa-en-profundidad/monitoreo sin riesgo de romper Maps/Firebase/
  // amCharts. Tras validar en navegador que no hay violaciones de trafico
  // legitimo, pasar a ENFORCE cambiando la clave del header a
  // 'Content-Security-Policy' (la politica de abajo ya esta armada para ello).
  async headers() {
    const csp = [
      "default-src 'self'",
      // 'unsafe-inline' es necesario para los scripts inline de Next.js (sin
      // nonce configurado) y para Google Maps; 'unsafe-eval' lo requieren algunas
      // libs (genkit/d3) en runtime.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://*.gstatic.com https://apis.google.com",
      "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.firebaseapp.com https://ipapi.co https://production.wompi.co https://sandbox.wompi.co https://api.inalambria.express",
      "img-src 'self' data: blob: https://placehold.co https://images.unsplash.com https://picsum.photos https://maps.googleapis.com https://*.gstatic.com https://ipapi.co",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "frame-src 'self' https://*.google.com https://*.gstatic.com https://*.firebaseapp.com",
      "worker-src 'self' blob:",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
    ].join('; ');
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'Content-Security-Policy-Report-Only', value: csp },
        ],
      },
    ];
  },

  // Verificación de tipos REACTIVADA: `npm run typecheck` pasa con 0 errores
  // (tras la migración a genkit 1.x y la corrección de los errores latentes que
  // este flag ocultaba). El build ahora falla si se introduce un error de tipos.
  typescript: {
    ignoreBuildErrors: false,
  },
  // ESLint sigue ignorado durante el build SOLO porque el proyecto aún no tiene
  // configuración de ESLint y `next lint` entraría en modo interactivo. Paso
  // pendiente: añadir config de ESLint, ejecutar `npm run lint`, corregir y
  // poner esto en `false`.
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Server-only packages must NOT be bundled by webpack: they are loaded at
  // runtime on the server. This also avoids an ESM re-export bundling bug in
  // @genkit-ai/google-genai (TaskTypeSchema) under Next 14's webpack.
  experimental: {
    // Habilita src/instrumentation.ts (evento de sistema "startup").
    instrumentationHook: true,
    serverComponentsExternalPackages: [
      'genkit',
      '@genkit-ai/google-genai',
      '@genkit-ai/core',
      'firebase-admin',
      '@google-cloud/secret-manager',
      'google-auth-library',
    ],
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'placehold.co',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'maps.googleapis.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'ipapi.co',
        port: '',
        pathname: '/**',
      },
    ],
  },
};

module.exports = nextConfig;
