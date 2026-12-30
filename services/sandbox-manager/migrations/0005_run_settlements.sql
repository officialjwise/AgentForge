-- What a person states about a run whose outcome nobody can determine, and what a worker finds later.
-- Rows are only added: the runtime may neither change nor delete them. New tables only.
CREATE TABLE runtime.run_settlements (
 attempt_id uuid PRIMARY KEY REFERENCES runtime.run_attempts,
 tenant_id uuid NOT NULL, run_id uuid NOT NULL,
 decision_id uuid NOT NULL UNIQUE REFERENCES runtime.used_decisions,
 -- The person, from the decision, and the service that passed the statement on.
 principal_id text NOT NULL CHECK (principal_id LIKE 'usr\_%'),
 mode text NOT NULL CHECK (mode IN ('ask','plan','edit')),
 service_id text NOT NULL,
 statement text NOT NULL CHECK (statement IN ('process_ended','machine_restarted','machine_gone')),
 -- The free text stays here and is in no event.
 reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
 -- What was known when the person decided: the last event of the run and the last report about its process.
 seen_seq bigint NOT NULL CHECK (seen_seq>0), seen_cleanup_id uuid,
 -- What the worker could add. With the same records it could not say what became of the process, and starts
 -- nothing beside one that it can still recognize. With other records, or away, the statement stands alone.
 worker text NOT NULL CHECK (worker IN ('away','same_records','other_records')),
 worker_boot_id text CHECK (char_length(worker_boot_id) BETWEEN 1 AND 64),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (worker<>'away' OR worker_boot_id IS NULL),
 UNIQUE (tenant_id,attempt_id),
 FOREIGN KEY (tenant_id,run_id) REFERENCES runtime.runs(tenant_id,id)
);
CREATE INDEX settlements_of_run ON runtime.run_settlements (tenant_id,run_id);
COMMENT ON TABLE runtime.run_settlements IS 'C3. Statements of persons about runs with an unknown outcome.';

CREATE TABLE runtime.settlement_findings (
 tenant_id uuid NOT NULL, attempt_id uuid NOT NULL,
 finding text NOT NULL CHECK (finding IN ('still_running','ended')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (attempt_id,finding),
 FOREIGN KEY (tenant_id,attempt_id) REFERENCES runtime.run_settlements(tenant_id,attempt_id)
);
COMMENT ON TABLE runtime.settlement_findings IS 'C2. What the worker of a settled run found when it was back.';

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['run_settlements','settlement_findings'] LOOP
   EXECUTE format('ALTER TABLE runtime.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE runtime.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON runtime.%I TO af_runtime USING(tenant_id=runtime.scope()) WITH CHECK(tenant_id=runtime.scope())',tbl);
 END LOOP;
END $$;
GRANT SELECT,INSERT ON runtime.run_settlements,runtime.settlement_findings TO af_runtime;
