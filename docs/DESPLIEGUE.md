# Despliegue en producción (VPS + Docker + Traefik)

> Fuente única de verdad del despliegue. **Trabajamos solo en la rama `main`.**
> Producción: VPS `72.61.5.237`, dominio `app.estratega360.com`.

## Stack (nombres reales)

Proyecto Compose: **`es360`** · directorio en el VPS: **`/docker/es360`** · un único `.env` para todo el stack.

| Servicio | Contenedor | Imagen | Expuesto por Traefik |
|---|---|---|---|
| `app` | `es360-app` | `estratega360:latest` (build local) | sí (`app.estratega360.com`) |
| `ofelia` | `es360-ofelia` | `mcuadros/ofelia:latest` | no (scheduler de crons) |
| `postgres` | `es360-postgres` | `pgvector/pgvector:pg16` | no |
| `redis` | `es360-redis` | `redis:7-alpine` | no |
| `evolution` | `es360-evolution` | `evoapicloud/evolution-api:v2.3.7` | sí (WhatsApp) |

Solo el servicio **`app`** se construye desde el repo (Dockerfile). Los demás usan imágenes publicadas.

## ⚠️ Regla de oro: un cambio de CÓDIGO exige REBUILD de la imagen

La app Next usa `output: 'standalone'`: **el código se compila DENTRO de la imagen** `estratega360:latest`. Por eso un `docker compose up -d` a secas **reutiliza la imagen vieja** y NO refleja los cambios. Hay que **reconstruir** el servicio `app`.

### Caso A — cambió código (`src/`, `next.config.js`, deps, o cualquier `NEXT_PUBLIC_*`)

```bash
cd /docker/es360
git pull origin main
docker compose build app
docker compose up -d app
```

### Caso B — cambió SOLO un secreto/variable de runtime del servidor

(p. ej. `GEMINI_API_KEY`, `CRON_SECRET`, `DATABASE_URL`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `MESSAGING_ENC_KEY` — variables que NO son `NEXT_PUBLIC_*`). **No requiere rebuild**, solo recrear el contenedor para que tome el nuevo `.env`:

```bash
cd /docker/es360
docker compose up -d app
```

> `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` es la excepción: al ser `NEXT_PUBLIC_*` se **hornea en build-time** (build arg), así que cambiarla **sí** exige el Caso A.

## Verificar después de desplegar

```bash
docker compose ps
docker compose logs -f app
```

- `es360-app` debe quedar en estado `healthy` (healthcheck a `/`).
- Abrir `https://app.estratega360.com` y confirmar el cambio.

## Migraciones de datos tras desplegar (cuando aplique)

Algunos cambios de código necesitan un paso manual una sola vez:

- **Permisos por plan** (rol Admin/roles de cada tenant): `/admin/tenants` → botón **"Sincronizar permisos"** (arriba a la derecha, junto a "Crear tenant"). Re-alinea los roles existentes con los módulos de su plan. Idempotente.

## Limpieza opcional (imágenes viejas tras varios rebuilds)

```bash
docker image prune -f
```

## 🚫 Nunca

- **Nunca** uses `docker compose down -v` en este stack: `-v` borra los volúmenes `pgdata`/`redisdata` (BD de WhatsApp + Evolution). Un `build`/`up`/`down` normal NO toca los datos.
- **Nunca** trabajes sobre otra rama para producción: solo `main`.
- **Nunca** publiques puertos de `postgres`/`redis` (quedan solo en la red interna).

## Rollback rápido

Si un deploy rompe algo, volver al commit anterior de `main` y reconstruir:

```bash
cd /docker/es360
git log --oneline -5
git checkout <commit_anterior> -- .   # o: git reset --hard <commit_anterior>
docker compose build app
docker compose up -d app
```
