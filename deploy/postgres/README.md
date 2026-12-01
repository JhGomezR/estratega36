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
  `whatsapp` y las tablas del módulo (flujos, sesiones, KB/RAG, mensajes, cupos).
- `002-rls.sh` — **OPCIONAL** (defensa en profundidad): crea el rol
  no-superusuario `wa_app` y habilita Row-Level Security por tenant. Solo actúa
  si la variable `APP_DB_PASSWORD` está definida en el entorno del contenedor;
  si está vacía, se omite y la app sigue conectando como el superusuario.

Los scripts corren **solo en el primer arranque** (volumen `pgdata` vacío). Si
cambias el SQL y necesitas re-ejecutarlo, debes recrear el volumen (borra datos).

### Aplicar RLS a una BD YA existente (sin borrar datos)
Como el init no se re-ejecuta en un volumen con datos, para activar RLS en una
BD existente: define `APP_DB_PASSWORD` en el `.env`, recrea el contenedor y corre
el script a mano (lee el password del entorno del contenedor):

    docker compose exec -e APP_DB_PASSWORD="$APP_DB_PASSWORD" postgres \
      bash /docker-entrypoint-initdb.d/002-rls.sh

Luego cambia `DATABASE_URL` para conectar como `wa_app` (Fase B) y reinicia la app.

## Arranque
Desde la raíz del repo:

    cd /docker/es360 && docker compose up -d
