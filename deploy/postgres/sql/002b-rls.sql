-- Defensa en profundidad: Row-Level Security por tenant en el schema `whatsapp`.
-- Corre en el PRIMER arranque DESPUES de 001-init.sql y 002a (que crea wa_app).
--
-- Efecto: la app, conectada como `wa_app` (NO superusuario), solo puede ver y
-- escribir filas del tenant actual, fijado por el GUC `app.tenant_id` que la
-- capa de conexion pone con SET LOCAL en cada transaccion. Aunque una query
-- olvide el `WHERE tenant_id`, la BD no deja cruzar datos de otro tenant.
--
-- Rutas de PLATAFORMA (resolver tenant por instancia en el webhook, vistas de
-- admin cross-tenant) marcan `app.bypass_rls='on'` y la politica las permite.
-- El superusuario (POSTGRES_USER) SIEMPRE hace bypass de RLS (migraciones/admin),
-- por eso mientras DATABASE_URL use el superusuario todo funciona igual que hoy
-- y la proteccion se "activa" al cambiar DATABASE_URL al rol wa_app.

SET search_path TO whatsapp, public;

-- Permisos MINIMOS del rol de aplicacion (solo DML; nada de DDL).
GRANT USAGE ON SCHEMA whatsapp TO wa_app;
GRANT USAGE ON SCHEMA public  TO wa_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA whatsapp TO wa_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA whatsapp
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wa_app;

-- RLS + politica de aislamiento por tenant en cada tabla del modulo.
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
