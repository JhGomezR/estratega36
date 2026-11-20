# Servicio de datos — Postgres (pgvector)

Stack **propio y aislado** del servicio de datos. Es un **docker adicional**, separado del stack de
WhatsApp (Evolution) y de la app, para que **el dato persista independiente** del ciclo de vida de
esos contenedores. Lo comparten ambos a través de una red externa común.

## Qué contiene
Una sola instancia `pgvector/pgvector:pg16` con dos bases:
- `evolution` — la usa Evolution API (stack `deploy/whatsapp-stack`). La crea `sql/000-...`.
- `estratega_wa` — datastore del módulo WhatsApp (schema `whatsapp` + pgvector). La app se conecta
  aquí vía `DATABASE_URL`.

## Puesta en marcha (STAGING primero), en ORDEN
```bash
# 1) Red compartida (una sola vez en el server):
docker network create estratega_data

# 2) Este servicio de datos PRIMERO:
cd deploy/postgres
cp .env.example .env
#   genera y pega POSTGRES_PASSWORD:  openssl rand -base64 32
docker compose up -d

# 3) Luego el stack de WhatsApp (Evolution + Redis), que se conecta a esta BD:
cd ../whatsapp-stack && cp .env.example .env && docker compose up -d
```

## Verificación
```bash
cd deploy/postgres
docker compose exec postgres psql -U estratega -d estratega_wa -c "SELECT extname FROM pg_extension WHERE extname='vector';"
docker compose exec postgres psql -U estratega -d estratega_wa -c "\dt whatsapp.*"
docker compose exec postgres psql -U estratega -lqt | cut -d\| -f1   # lista BDs (evolution, estratega_wa)
```

## Notas
- No se expone a internet (sin `ports:`); solo accesible en la red `estratega_data`.
- Los `sql/` corren **solo en el primer arranque** (volumen `pgdata` vacío). Cambios de schema
  posteriores van por migración manual.
- La app (Fase D-wiring) se unirá a `estratega_data` y usará
  `DATABASE_URL=postgresql://estratega:<pass>@postgres:5432/estratega_wa`.
- Rollback: `docker compose down` (añade `-v` para borrar el volumen de datos — destruye la BD).
