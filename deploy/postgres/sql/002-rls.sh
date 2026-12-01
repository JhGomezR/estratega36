#!/bin/bash
# Defensa en profundidad OPCIONAL: rol de aplicacion no-superusuario `wa_app` +
# Row-Level Security por tenant en el schema `whatsapp`.
#
# Si APP_DB_PASSWORD NO esta definido -> se OMITE (la app sigue conectando como
# el superusuario, exactamente como hoy). Si esta definido, crea el rol wa_app y
# habilita RLS. Corre solo en el PRIMER arranque (volumen vacio), tras 001-init.
#
# Nota: en un volumen YA existente los scripts de init no se re-ejecutan; para
# aplicar RLS a una BD existente, corre este bloque a mano (ver README).
(
  set -euo pipefail

  if [ -z "${APP_DB_PASSWORD:-}" ]; then
    echo "[002-rls] APP_DB_PASSWORD no definido: se omite rol wa_app y RLS (opcional)."
    exit 0
  fi

  # 1) Rol de aplicacion (no-superusuario). Password HEX (sin caracteres raros).
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v ON_ERROR_STOP=0 -v pw="$APP_DB_PASSWORD" \
    -c "CREATE ROLE wa_app LOGIN PASSWORD :'pw'" || true
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" \
    -c "ALTER ROLE wa_app LOGIN PASSWORD :'pw'"

  # 2) Permisos minimos (solo DML) + RLS por tenant.
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v ON_ERROR_STOP=1 <<'SQL'
SET search_path TO whatsapp, public;

GRANT USAGE ON SCHEMA whatsapp TO wa_app;
GRANT USAGE ON SCHEMA public  TO wa_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA whatsapp TO wa_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA whatsapp
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wa_app;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'wa_flow','wa_tenant_config','wa_session','wa_kb','wa_messages','wa_usage'
  ] LOOP
    EXECUTE format('ALTER TABLE whatsapp.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE whatsapp.%I FORCE  ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON whatsapp.%I', t);
    EXECUTE format($pol$
      CREATE POLICY tenant_isolation ON whatsapp.%I
        USING (
          tenant_id = current_setting('app.tenant_id', true)
          OR current_setting('app.bypass_rls', true) = 'on'
        )
        WITH CHECK (
          tenant_id = current_setting('app.tenant_id', true)
          OR current_setting('app.bypass_rls', true) = 'on'
        )
    $pol$, t);
  END LOOP;
END
$$;
SQL

  echo "[002-rls] rol wa_app + RLS configurados."
)
