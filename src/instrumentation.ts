/**
 * Hook de instrumentación de Next.js: se ejecuta una vez al arrancar el
 * servidor. Lo usamos para registrar el evento de SISTEMA "startup".
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { logSystem } = await import('@/lib/central-log');
      await logSystem('startup', { runtime: 'nodejs' });
    } catch {
      // Nunca romper el arranque por un fallo de logging.
    }
  }
}
