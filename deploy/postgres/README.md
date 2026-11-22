# deploy/postgres/sql — scripts de init de Postgres

> **Nota:** Ya NO hay un stack Compose separado aquí. Todo el despliegue es un
> **único proyecto** (`es360`) definido en el `docker-compose.yml` de la raíz,
> que incluye los servicios `app`, `ofelia`, `postgres`, `redis` y `evolution`.

Esta carpeta solo conserva los scripts de inicialización de Postgres, que el
compose raíz monta en el servicio `postgres`:

    volumes:
      - ./deploy/postgres/sql:/docker-entrypoint-initdb.d:ro

## sql/
- `000-create-evolution-db.sql` — crea la BD `evolution` que usa Evolution API.
- `001-init.sql` — en `estratega_wa`: extensión `vector` (pgvector), schema
  `whatsapp` y la tabla `wa_kb` (base de conocimiento / RAG).

Los scripts corren **solo en el primer arranque** (volumen `pgdata` vacío). Si
cambias el SQL y necesitas re-ejecutarlo, debes recrear el volumen (borra datos).

## Arranque
Desde la raíz del repo:

    cd /docker/es360 && docker compose up -d
