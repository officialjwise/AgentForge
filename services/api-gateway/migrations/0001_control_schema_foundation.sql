-- Create transaction-local isolation helper. Catalog locks only. Forward fix by replacing function.
CREATE FUNCTION control.scope() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id',true),'')::uuid $$;
REVOKE EXECUTE ON FUNCTION control.scope() FROM PUBLIC;
GRANT USAGE ON SCHEMA control TO af_app, af_relay;
GRANT EXECUTE ON FUNCTION control.scope() TO af_app;
GRANT SELECT ON control.migrations TO af_app;
