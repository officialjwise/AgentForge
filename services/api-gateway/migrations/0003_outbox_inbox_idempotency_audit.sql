-- Atomic delivery, replay and audit. Locks new tables and tenant FK target.
-- Forward fix additively. Drain pending rows before changing envelope readers.
CREATE TABLE control.outbox_events (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES control.tenants,
 event jsonb NOT NULL CHECK (jsonb_typeof(event)='object'),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 available_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
 last_error_code text, dead_lettered_at timestamptz,
 CHECK (published_at IS NULL OR dead_lettered_at IS NULL)
);
CREATE INDEX outbox_pending ON control.outbox_events(available_at,id)
 WHERE published_at IS NULL AND dead_lettered_at IS NULL;
CREATE TABLE control.inbox_processed (
 tenant_id uuid NOT NULL REFERENCES control.tenants, consumer text NOT NULL,
 event_id uuid NOT NULL, processed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,consumer,event_id)
);
-- Root creation is scoped by the authenticated provisioning principal and route.
CREATE TABLE control.idempotency_keys (
 scope_key text NOT NULL, idem_key text NOT NULL CHECK (length(idem_key) BETWEEN 16 AND 128),
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 response_status integer NOT NULL, response_body jsonb NOT NULL,
 expires_at timestamptz NOT NULL, PRIMARY KEY(scope_key,idem_key)
);
CREATE INDEX replay_expiry ON control.idempotency_keys(expires_at);
CREATE TABLE control.audit_events (
 tenant_id uuid NOT NULL REFERENCES control.tenants, seq bigint NOT NULL CHECK(seq>0),
 actor_id text NOT NULL, action text NOT NULL, target_id uuid NOT NULL,
 correlation_id text NOT NULL, occurred_at timestamptz NOT NULL,
 prev_hash bytea, entry_hash bytea NOT NULL CHECK(octet_length(entry_hash)=32),
 CHECK ((seq=1)=(prev_hash IS NULL)),PRIMARY KEY(tenant_id,seq)
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['outbox_events','audit_events','inbox_processed'] LOOP
   EXECUTE format('ALTER TABLE control.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE control.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON control.%I TO af_app USING(tenant_id=control.scope()) WITH CHECK(tenant_id=control.scope())',tbl);
 END LOOP;
END $$;
ALTER TABLE control.idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.idempotency_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY scoped ON control.idempotency_keys TO af_app
 USING (scope_key=current_setting('app.replay_scope',true)) WITH CHECK (scope_key=current_setting('app.replay_scope',true));
CREATE POLICY delivery ON control.outbox_events TO af_relay USING(true) WITH CHECK(true);
GRANT SELECT,INSERT ON control.audit_events,control.inbox_processed TO af_app;
GRANT INSERT ON control.outbox_events TO af_app;
GRANT SELECT,INSERT,DELETE ON control.idempotency_keys TO af_app;
GRANT SELECT,UPDATE(available_at,published_at,attempts,last_error_code,dead_lettered_at) ON control.outbox_events TO af_relay;
