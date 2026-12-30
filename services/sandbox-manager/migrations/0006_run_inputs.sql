-- What a run reads from its standard input (4B-F05). It is content of a customer, so it is kept apart from the
-- run and only for as long as the run can get another attempt. It is no place for secrets. A new table, and two comments.
CREATE TABLE runtime.run_inputs (
 run_id uuid PRIMARY KEY, tenant_id uuid NOT NULL,
 content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 1048576),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id,run_id) REFERENCES runtime.runs(tenant_id,id)
);
COMMENT ON TABLE runtime.run_inputs IS 'C3. Inputs of runs, until no attempt can need them any more. No place for secrets.';
ALTER TABLE runtime.run_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE runtime.run_inputs FORCE ROW LEVEL SECURITY;
CREATE POLICY scoped ON runtime.run_inputs TO af_runtime USING(tenant_id=runtime.scope()) WITH CHECK(tenant_id=runtime.scope());
-- The only table of the runtime from which it deletes. What was approved stays known by its hash in the run.
GRANT SELECT,INSERT,DELETE ON runtime.run_inputs TO af_runtime;
-- The start of a program names its file, and that may be one of a workspace (4B-F15).
COMMENT ON TABLE runtime.run_events IS 'C3. What happened in a run, in order. IDs, states, digests and paths of programs, never output.';
COMMENT ON TABLE runtime.outbox_events IS 'C3. Events to publish. They carry IDs, states, digests and paths, never output.';
