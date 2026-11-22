# deploy/whatsapp-stack — SUPERSEDED

> El stack separado de WhatsApp (Evolution + Redis) ya **no existe como proyecto
> aparte**. Esos servicios se unificaron en el `docker-compose.yml` de la raíz,
> dentro del único proyecto Compose `es360`.

Ya no hay `docker-compose.yml` ni `.env` aquí. Toda la configuración (incluido
`EVOLUTION_DOMAIN`, `EVOLUTION_API_KEY`, credenciales de Postgres, etc.) vive en
el **`.env` único** de la raíz del repo.

## Arranque
Desde la raíz del repo:

    cd /docker/es360 && docker compose up -d

Servicios de WhatsApp dentro del stack `es360`:
- `evolution` — gateway de WhatsApp (Evolution API v2.3.7), enrutado por Traefik
  en `https://${EVOLUTION_DOMAIN}`.
- `redis` — caché de Evolution (sin puertos expuestos).
- `postgres` — BD `evolution` compartida (sin puertos expuestos).
