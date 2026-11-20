# Stack WhatsApp — Evolution API + Redis

Stack del gateway de WhatsApp. **Postgres NO vive aquí**: es un servicio aparte en
[`deploy/postgres`](../postgres/README.md), compartido por la red externa `estratega_data`.

## Piezas
- **evolution** — gateway de WhatsApp (Evolution API v2.3.7). Solo gateway: el motor de flujos vive en
  la app Estratega (editor React Flow + intérprete propio). Persiste en el Postgres compartido.
- **redis** — caché de Evolution (local a este stack).

## Puesta en marcha (STAGING), en ORDEN
```bash
# 0) El servicio de datos debe estar arriba primero (ver deploy/postgres/README.md):
#    docker network create estratega_data   # una sola vez
#    cd deploy/postgres && docker compose up -d

# 1) Este stack:
cd deploy/whatsapp-stack
cp .env.example .env
#   POSTGRES_USER/PASSWORD = los MISMOS del stack postgres
#   EVOLUTION_API_KEY: openssl rand -base64 32
docker compose up -d
```

## Verificación
```bash
docker compose ps                        # evolution + redis arriba
curl -s https://$EVOLUTION_DOMAIN/ | head # Evolution responde
```

## Notas
- Evolution se conecta a `postgres:5432/evolution` resolviéndolo por la red `estratega_data`.
- No hay `depends_on` cruzado con Postgres (está en otro stack): Evolution reintenta la conexión al
  arrancar, por eso basta con levantar el stack postgres primero.
- Verifica el tag `atendai/evolution-api:v2.3.7` en Docker Hub antes de desplegar.
- Rollback: `docker compose down` (no borra datos: viven en el stack postgres).
