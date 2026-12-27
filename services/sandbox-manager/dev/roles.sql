-- The two roles of the broker, for a disposable development or test database only. In the shared
-- database they come from infrastructure/docker/roles.sql, once the owning session adds them.
-- Their rights come from the migrations. Passwords are set by whoever starts the database.
DO $$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['af_runtime','af_runtime_relay'] LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS',r);
  END IF;
 END LOOP;
END $$;
