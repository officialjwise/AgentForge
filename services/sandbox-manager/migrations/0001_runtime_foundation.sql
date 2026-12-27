-- The schema of ForgeRuntime (Phase 4A). Catalog locks only. Forward fix by a later file.
-- It has no foreign key into another schema: tenant, project and principal come from verified decisions.
CREATE FUNCTION runtime.scope() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id',true),'')::uuid $$;
REVOKE EXECUTE ON FUNCTION runtime.scope() FROM PUBLIC;
GRANT USAGE ON SCHEMA runtime TO af_runtime, af_runtime_relay;
GRANT EXECUTE ON FUNCTION runtime.scope() TO af_runtime;
GRANT SELECT ON runtime.migrations TO af_runtime, af_runtime_relay;
COMMENT ON TABLE runtime.migrations IS 'C1. Which migrations were applied, with their digests.';
-- The one table without row-level security. The broker goes through the tenants one by one when it
-- looks for work after a restart, and each step has the scope of one tenant.
CREATE TABLE runtime.tenant_scopes (
 tenant_id uuid PRIMARY KEY, first_seen_at timestamptz NOT NULL DEFAULT now(),
 -- Locked while the active runs of a tenant are counted.
 locked_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT,INSERT(tenant_id),UPDATE(locked_at) ON runtime.tenant_scopes TO af_runtime;
COMMENT ON TABLE runtime.tenant_scopes IS 'C1. The tenants that have used the runtime.';
