# Stack WhatsApp — Fase A

Stack **aislado** del módulo WhatsApp. **Levántalo primero en STAGING.** No comparte datos con la app
principal ni con Firestore.

## Piezas
- **evolution** — gateway de WhatsApp (Evolution API v2.3.7). Solo gateway: el motor de flujos vive en
  la app Estratega (editor React Flow + intérprete propio).
- **redis** — caché de Evolution.
- **postgres** — una instancia `pgvector/pgvector:pg16` con dos bases:
  - `evolution` — la usa Evolution (la crea `sql/000-create-evolution-db.sql`).
  - `estratega_wa` — datastore del módulo (schema `whatsapp` + pgvector), para la app (Fase B).

## Puesta en marcha (staging)
```bash
cd deploy/whatsapp-stack
cp .env.example .env
# Genera y pega POSTGRES_PASSWORD y EVOLUTION_API_KEY:
#   openssl rand -base64 32
docker compose up -d
```

## Verificación
```bash
# pgvector activo en la BD del módulo:
docker compose exec postgres psql -U estratega -d estratega_wa -c "SELECT extname FROM pg_extension WHERE extname='vector';"
# tablas creadas:
docker compose exec postgres psql -U estratega -d estratega_wa -c "\dt whatsapp.*"
# Evolution responde:
curl -s https://$EVOLUTION_DOMAIN/ | head
```

## Notas
- Los scripts `sql/` corren **solo en el primer arranque** (volumen vacío). Si cambias el schema
  después, aplica migraciones manualmente (no se re-ejecutan).
- Postgres **no** se expone a internet (sin `ports:`); solo accesible dentro de las redes Docker.
- La app (Fase B) se conectará a `estratega_wa` vía `DATABASE_URL`.
- Verifica el tag `atendai/evolution-api:v2.3.7` en Docker Hub antes de desplegar.
- Rollback: `docker compose down` (añade `-v` para borrar también los volúmenes de datos).
