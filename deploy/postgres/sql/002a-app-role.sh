#!/bin/bash
# Crea el ROL DE APLICACION no-superusuario `wa_app` (sujeto a RLS).
# El password viene de APP_DB_PASSWORD (env del contenedor Postgres). Debe ser
# HEX (0-9a-f), sin comillas ni caracteres especiales, para no romper el SQL.
#
# Corre en el PRIMER arranque (volumen vacio), DESPUES de 001-init.sql. Separado
# del DDL de RLS (002b) para no mezclar el secreto con el SQL versionado.
(
  set -euo pipefail
  : "${APP_DB_PASSWORD:?Falta APP_DB_PASSWORD para crear el rol wa_app}"
  # CREATE tolerante (si el rol ya existia) + ALTER para asegurar el password.
  # `:'pw'` lo cita psql de forma segura al enviarlo.
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v ON_ERROR_STOP=0 -v pw="$APP_DB_PASSWORD" \
    -c "CREATE ROLE wa_app LOGIN PASSWORD :'pw'" || true
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" \
    -c "ALTER ROLE wa_app LOGIN PASSWORD :'pw'"
  echo "[002a] rol wa_app listo."
)
