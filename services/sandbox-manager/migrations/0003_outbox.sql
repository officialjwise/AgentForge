-- Events to publish, in the form of control.outbox_events (ADR-0028, ADR-0051 decision 10). New table only.
CREATE TABLE runtime.outbox_events (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES runtime.tenant_scopes,
 event jsonb NOT NULL CHECK (jsonb_typeof(event)='object'),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 available_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
 last_error_code text, dead_lettered_at timestamptz,
 CHECK (published_at IS NULL OR dead_lettered_at IS NULL)
);
-- UUIDv7 IDs, so that events which became available together go out in the order they were made.
CREATE INDEX outbox_pending ON runtime.outbox_events(available_at,id)
 WHERE published_at IS NULL AND dead_lettered_at IS NULL;
ALTER TABLE runtime.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE runtime.outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY scoped ON runtime.outbox_events FOR INSERT TO af_runtime WITH CHECK (tenant_id=runtime.scope());
CREATE POLICY waiting ON runtime.outbox_events FOR SELECT TO af_runtime_relay USING (true);
CREATE POLICY delivery ON runtime.outbox_events FOR UPDATE TO af_runtime_relay USING (true) WITH CHECK (true);
GRANT INSERT ON runtime.outbox_events TO af_runtime;
GRANT SELECT,UPDATE(available_at,published_at,attempts,last_error_code,dead_lettered_at)
 ON runtime.outbox_events TO af_runtime_relay;
COMMENT ON TABLE runtime.outbox_events IS 'C2. Events to publish. They carry IDs, states and digests, never output.';
