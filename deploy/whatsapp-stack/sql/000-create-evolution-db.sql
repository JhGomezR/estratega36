-- Crea la base de datos que usa Evolution API (separada de la del módulo).
-- Corre durante el PRIMER arranque del contenedor Postgres, conectado a POSTGRES_DB
-- (= estratega_wa). `CREATE DATABASE` desde aquí crea una BD hermana.
CREATE DATABASE evolution;
