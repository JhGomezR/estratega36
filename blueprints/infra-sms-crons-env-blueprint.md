# Change Blueprint — Cableado de infraestructura: env del módulo SMS + scheduler de crons (Ofelia)

> Generado con The Architect (brownfield, modo single-file). **Diseño únicamente — no se aplica
> nada hasta OK explícito del usuario.** Entorno: PRODUCCIÓN, contenedor Docker tras Traefik,
> despliegue en caliente.

Last verified: 2026-11-20

---

## §1 Project Overview

### Current state
`docker-compose.yml` levanta el servicio `app` (Next.js 14 standalone) tras Traefik, con las env:
`GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`. El código
desplegado ya exige dos variables que **no están cableadas ni documentadas**:

- `MESSAGING_ENC_KEY` — `src/lib/crypto.ts:15` (cifra la API key de Inalambria en reposo).
- `CRON_SECRET` — `src/app/api/cron/sms-reconcile/route.ts:15` y `src/app/api/cron/billing/route.ts:16`.

Además, **ningún proceso invoca los dos crons** (`/api/cron/billing`, `/api/cron/sms-reconcile`):
no hay scheduler en Compose ni en el host. Consecuencia: los SMS asíncronos quedan en
`queued/processing` sin conciliar y la facturación periódica no corre.

### Target state
- Las dos env presentes en el `.env` del server y documentadas en `.env.example`.
- Un servicio **Ofelia** (`mcuadros/ofelia`) en `docker-compose.yml` que dispara ambos crons por
  labels, con el `CRON_SECRET` en la URL. Todo versionado dentro de Compose.
- Cero cambios de código de aplicación. Cero cambios de esquema de datos.

## §2 Non-Goals (interfaces congeladas)
- **No se toca** ningún Server Action, ni `crypto.ts`, ni las rutas de cron (su contrato
  `GET ?key=<CRON_SECRET>` ya existe y se respeta tal cual).
- **No se reconstruye** la imagen por las env de runtime (`MESSAGING_ENC_KEY`, `CRON_SECRET` son
  server-side, no `NEXT_PUBLIC_*`): se inyectan por `environment`, sin `npm run build`.
- No se cambia Traefik, DNS, ni el service-account.
- No se introduce CSP, CI, ni ESLint (deuda separada, fuera de alcance).

## §3 Directory Structure — Delta
```
EstrategaWeb/
├── .env.example            # MODIFICADO (+2 vars documentadas)
├── docker-compose.yml      # MODIFICADO (+servicio ofelia, +labels de cron en app)
└── .env                    # (en el SERVER, NO en git) +2 vars con valores reales
```
Sin archivos nuevos en el repo salvo este blueprint.

## §4 Data Model — Delta
NOT APPLICABLE — no hay cambios de datos. (Nota: al definir `MESSAGING_ENC_KEY` por primera vez,
cualquier secreto que se cifre después queda atado a esa llave; rotarla exige re-cifrar. Hoy no hay
nada cifrado aún → definirla ahora es seguro.)

## §5 API Design — Delta e interfaces congeladas
### Interfaces held constant
- `GET /api/cron/sms-reconcile?key=<CRON_SECRET>` → 200/401/500 (sin cambios).
- `GET /api/cron/billing?key=<CRON_SECRET>` → sin cambios.
Ofelia solo **consume** esas URLs; no se modifica su firma.

## §6 Valores de los secretos (generación — NO en el repo)
Generar en el server, nunca commitear:
```bash
# 32 bytes aleatorios, base64 — uno para cada variable
openssl rand -base64 32    # => MESSAGING_ENC_KEY
openssl rand -base64 32    # => CRON_SECRET
```
`MESSAGING_ENC_KEY` admite cualquier longitud (se pasa por SHA-256). `CRON_SECRET` debe coincidir
exactamente entre `.env` y los labels de Ofelia.

## §9 Build order (una sentada, cada paso con Done-when + verify + rollback)

> Ejecutar en el SERVER de producción, en ventana de bajo tráfico. Pasos 1-3 son sin downtime;
> el paso 4 (recreate) causa una ventana de 503 breve mientras el healthcheck pasa a verde.

**Paso 1 — Documentar las vars en `.env.example`** (repo, local)
Añadir bajo la sección `# ---- App ----`:
```dotenv
# Llave maestra para cifrar secretos en reposo (API key de Inalambria). Cualquier longitud.
# Generar: openssl rand -base64 32  — NO rotar una vez que haya datos cifrados.
MESSAGING_ENC_KEY=
# Secreto compartido que protege los endpoints de cron (billing, sms-reconcile).
# Generar: openssl rand -base64 32
CRON_SECRET=
```
- **Done when:** `.env.example` lista ambas vars. **Verify:** `grep -E 'MESSAGING_ENC_KEY|CRON_SECRET' .env.example` devuelve 2 líneas.
- **Checkpoint/rollback:** `git checkout .env.example`.

**Paso 2 — Poner los valores reales en el `.env` del server** (server, fuera de git)
Añadir `MESSAGING_ENC_KEY=<valor>` y `CRON_SECRET=<valor>` al `.env` junto al `docker-compose.yml`.
- **Done when:** `grep -c -E 'MESSAGING_ENC_KEY|CRON_SECRET' .env` == 2 y ambos con valor no vacío.
- **Verify:** `grep -E 'MESSAGING_ENC_KEY|CRON_SECRET' .env` (confirmar no vacíos).
- **Rollback:** quitar las dos líneas del `.env`.

**Paso 3 — Añadir Ofelia + exponer las vars de `app` en `docker-compose.yml`** (repo → server)
En `services.app.environment` añadir:
```yaml
      MESSAGING_ENC_KEY: ${MESSAGING_ENC_KEY:-}
      CRON_SECRET: ${CRON_SECRET:-}
```
En `services.app.labels` añadir (Ofelia lee labels del propio contenedor `app` y ejecuta los crons
DENTRO de la red; usa el service name `app:3000`, no sale a internet):
```yaml
      - "ofelia.enabled=true"
      - "ofelia.job-exec.sms-reconcile.schedule=@every 5m"
      - "ofelia.job-exec.sms-reconcile.command=wget -qO- \"http://127.0.0.1:3000/api/cron/sms-reconcile?key=${CRON_SECRET}\""
      - "ofelia.job-exec.billing.schedule=@daily"
      - "ofelia.job-exec.billing.command=wget -qO- \"http://127.0.0.1:3000/api/cron/billing?key=${CRON_SECRET}\""
```
Nuevo servicio al final de `services:`:
```yaml
  ofelia:
    image: mcuadros/ofelia:latest
    depends_on:
      - app
    command: daemon --docker
    restart: unless-stopped
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    networks:
      - default
```
> Nota de diseño: `job-exec` corre el comando DENTRO del contenedor `app` (imagen alpine → `wget`
> está disponible; `curl` no). Por eso el target es `127.0.0.1:3000`. Alternativa `job-run` evitaría
> el socket de Docker pero levantaría un contenedor por tick — descartada por coste.
- **Done when:** `docker compose config` valida sin error y muestra el servicio `ofelia` y las 2 env nuevas en `app`.
- **Verify:** `docker compose config | grep -E 'ofelia|MESSAGING_ENC_KEY|CRON_SECRET'`.
- **Rollback:** `git checkout docker-compose.yml` (y en el server, revertir el archivo).

**Paso 4 — Recreate controlado** (server)
```bash
docker compose up -d        # SIN --build: las env son de runtime
```
- **Done when:** `docker compose ps` muestra `app` healthy y `ofelia` up; y `docker logs <app>` NO
  muestra el error "MESSAGING_ENC_KEY no está configurada" al guardar config.
- **Verify (cron vivo):** esperar un tick y `docker logs <ofelia>` muestra la ejecución; o manual:
  `docker exec <app> wget -qO- "http://127.0.0.1:3000/api/cron/sms-reconcile?key=$CRON_SECRET"` → `{"ok":true,...}`.
- **Verify (secreto):** llamar la ruta con un key incorrecto → `401`.
- **Checkpoint/rollback:** `git checkout docker-compose.yml && docker compose up -d` vuelve al estado
  anterior; el `.env` con las vars no estorba (el código las usa solo cuando se tocan esas features).

## §9.1 Parity y cutover
No es una migración: es **activación aditiva**. La app sigue sirviendo igual; lo único nuevo es que
los crons ahora disparan. Kill-criteria: si tras el recreate `app` no pasa a healthy en
`start_period` (40s) → `docker compose up -d` con el `docker-compose.yml` revertido. Persona de
guardia: el operador que ejecuta el deploy.

## §12 Release y rollback
Rollback total = revertir los 2 archivos del repo + recreate. Las vars del `.env` pueden quedarse
(inertes). No hay estado persistente nuevo que limpiar.

## §20.3 Decision log
- **Ofelia `job-exec` sobre `job-run`** — ejecuta dentro de `app` (menos recursos, sin contenedor
  por tick). *Would reverse if:* no se quiera montar `docker.sock` (aunque sea `:ro`) por política de
  seguridad → entonces mover a cron del host con `curl` y sin socket.
- **Env de runtime, sin rebuild** — `MESSAGING_ENC_KEY`/`CRON_SECRET` no son `NEXT_PUBLIC_*`.
  *Would reverse if:* alguna pasara a usarse en build-time (no es el caso).
- **[CN-1 fix] Secreto NO interpolado en labels** — el comando de Ofelia usa `$$CRON_SECRET` (literal
  en el label) y `sh -c` para expandirlo dentro de `app`. Así el valor real no aparece en
  `docker inspect`. *Origen:* hallazgo Cyber Neo sobre el diff (secreto en metadatos del contenedor).

## §20.4 Validación Cyber Neo (sobre el diff)
- **CN-1 (Media) — RESUELTO:** `${CRON_SECRET}` se interpolaba en los labels → visible en
  `docker inspect`. Corregido con `$$CRON_SECRET` + `sh -c` (expansión dentro del contenedor).
- **CN-2 (Baja) — ACEPTADO con mitigación:** `docker.sock` montado `:ro` en Ofelia. Inherente a
  `job-exec`; `:ro` no restringe la API de Docker. Trade-off asumido al elegir Ofelia; alternativa sin
  socket (cron del host) queda registrada arriba.

## Secciones no aplicables
§7 Auth, §8 Componentes UI, §10 Testing de app, §11 Observabilidad de app, §13-§18 →
NOT APPLICABLE — este cambio no toca código de aplicación ni superficie de usuario.

---

### Validación de seguridad pendiente (tu regla de flujo)
Cuando apliquemos el cambio, antes de cerrar correré **Cyber Neo** sobre el diff (montaje de
`docker.sock`, manejo del `CRON_SECRET` en labels) y, si aparece algo, lo devuelvo a este blueprint
(The Architect) para corregir. El `CRON_SECRET` queda en el `docker-compose.yml` vía `${...}` (no
hardcodeado) → el valor real solo vive en `.env`.
