-- Backends, workspaces, runs and attempts with their events (4A-F01 to 4A-F16). New tables only.
CREATE TABLE runtime.backends (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES runtime.tenant_scopes,
 kind text NOT NULL CHECK (kind IN ('local','docker','remote_vm','managed_sandbox','fake')),
 name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
 status text NOT NULL CHECK (status IN ('healthy','degraded','unavailable')),
 reason_codes text[] NOT NULL DEFAULT '{}',
 last_heartbeat_at timestamptz,
 connected boolean NOT NULL DEFAULT false,
 capability_report jsonb NOT NULL CHECK (jsonb_typeof(capability_report)='object'),
 isolation_level text NOT NULL GENERATED ALWAYS AS (capability_report->'isolation_level'->>'value') STORED,
 journal_id text NOT NULL,
 worker_build text NOT NULL,
 registered_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 version bigint NOT NULL DEFAULT 1,
 UNIQUE (tenant_id,name), UNIQUE (tenant_id,id)
);
COMMENT ON TABLE runtime.backends IS 'C2. Execution backends and what they reported about themselves.';

-- One decision permits one action.
CREATE TABLE runtime.used_decisions (
 decision_id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES runtime.tenant_scopes,
 used_for uuid NOT NULL, used_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE runtime.used_decisions IS 'C2. Policy decisions that were acted on, and by what.';

CREATE TABLE runtime.local_authorizations (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, backend_id uuid NOT NULL,
 principal_id text NOT NULL, root_path text NOT NULL CHECK (root_path LIKE '/_%'),
 created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, revoked_by text,
 CHECK ((revoked_at IS NULL)=(revoked_by IS NULL)),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,backend_id) REFERENCES runtime.backends(tenant_id,id)
);
COMMENT ON TABLE runtime.local_authorizations IS 'C3. Directories of a machine that a person allowed for local workspaces.';

CREATE TABLE runtime.workspaces (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, project_id uuid NOT NULL, backend_id uuid NOT NULL,
 state text NOT NULL CHECK (state IN ('requested','provisioning','ready','in_use','idle','terminating',
  'terminated','failed','quarantined')),
 trust text NOT NULL CHECK (trust IN ('trusted','untrusted')),
 idle_ttl_seconds bigint NOT NULL CHECK (idle_ttl_seconds BETWEEN 1 AND 2592000),
 last_activity_at timestamptz NOT NULL DEFAULT now(),
 hold_reason text CHECK (length(hold_reason) BETWEEN 1 AND 500), held_by text,
 local_authorization_id uuid,
 -- The journal of the worker that was asked first to make it.
 journal_id text,
 -- The state before the hold. The release depends on it.
 held_from text,
 created_by text NOT NULL,
 idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
 request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
 correlation_id text NOT NULL, traceparent text NOT NULL,
 -- The number of its last event.
 last_seq bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 version bigint NOT NULL DEFAULT 1,
 CHECK (state<>'quarantined' OR (hold_reason IS NOT NULL AND held_by IS NOT NULL AND held_from IS NOT NULL)),
 UNIQUE (tenant_id,idempotency_key), UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,backend_id) REFERENCES runtime.backends(tenant_id,id),
 FOREIGN KEY (tenant_id,local_authorization_id) REFERENCES runtime.local_authorizations(tenant_id,id)
);
CREATE INDEX workspaces_unfinished ON runtime.workspaces (tenant_id,state)
 WHERE state IN ('requested','provisioning','idle','terminating');
COMMENT ON TABLE runtime.workspaces IS 'C2. Workspaces and their state. Their files are not here.';

-- Who held or released a workspace, and why. The free text stays here and is in no event.
CREATE TABLE runtime.workspace_holds (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, workspace_id uuid NOT NULL,
 action text NOT NULL CHECK (action IN ('hold','release')),
 reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500), actor text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id,workspace_id) REFERENCES runtime.workspaces(tenant_id,id)
);
CREATE INDEX holds_of_workspace ON runtime.workspace_holds (tenant_id,workspace_id,created_at);
COMMENT ON TABLE runtime.workspace_holds IS 'C3. Security holds of workspaces and their releases.';

CREATE TABLE runtime.runs (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, project_id uuid NOT NULL, workspace_id uuid NOT NULL,
 backend_id uuid NOT NULL,
 principal_id text NOT NULL, mode text NOT NULL,
 idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
 spec_hash bytea NOT NULL CHECK (octet_length(spec_hash)=32),
 -- The canonical form that the hash is about, byte for byte.
 spec text NOT NULL,
 state text NOT NULL CHECK (state IN ('accepted','provisioning','ready','running','stopping','exited','lost',
  'reconciling','unknown_outcome','failed','cleaning_up','closed')),
 result text CHECK (result IN ('succeeded','failed','cancelled','timed_out','killed')),
 reason_code text,
 cancel_mode text CHECK (cancel_mode IN ('graceful','terminate')), cancelled_by text,
 correlation_id text NOT NULL, traceparent text NOT NULL,
 last_seq bigint NOT NULL DEFAULT 0,
 -- When the run came into its present state.
 state_since timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 version bigint NOT NULL DEFAULT 1,
 CHECK (state<>'exited' OR result IS NOT NULL),
 UNIQUE (tenant_id,idempotency_key), UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,workspace_id) REFERENCES runtime.workspaces(tenant_id,id),
 FOREIGN KEY (tenant_id,backend_id) REFERENCES runtime.backends(tenant_id,id)
);
CREATE INDEX runs_unfinished ON runtime.runs (tenant_id,backend_id,state) WHERE state<>'closed';
CREATE INDEX runs_of_workspace ON runtime.runs (tenant_id,workspace_id) WHERE state<>'closed';
COMMENT ON TABLE runtime.runs IS 'C3. Runs with their command and environment, which may hold customer content.';

CREATE TABLE runtime.run_attempts (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, run_id uuid NOT NULL,
 attempt_no integer NOT NULL CHECK (attempt_no>0), parent_attempt_id uuid REFERENCES runtime.run_attempts,
 backend_id uuid NOT NULL,
 state text NOT NULL CHECK (state IN ('created','dispatched','started','finished','lost','unknown_outcome',
  'not_started')),
 fencing_token bigint NOT NULL CHECK (fencing_token>0),
 -- The number of the last event of the adapter that is stored.
 source_seq bigint NOT NULL DEFAULT 0 CHECK (source_seq>=0),
 -- The journal of the worker at the time of the dispatch.
 journal_id text,
 decision_id uuid NOT NULL UNIQUE REFERENCES runtime.used_decisions,
 grant_id text,
 -- When the decision expires or its grant ends. Nothing starts after it.
 valid_until timestamptz,
 started_at timestamptz, ended_at timestamptz,
 exit jsonb CHECK (jsonb_typeof(exit)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((attempt_no=1)=(parent_attempt_id IS NULL)),
 CHECK (state<>'finished' OR exit IS NOT NULL),
 UNIQUE (run_id,attempt_no), UNIQUE (run_id,fencing_token),
 FOREIGN KEY (tenant_id,run_id) REFERENCES runtime.runs(tenant_id,id)
);
CREATE UNIQUE INDEX one_open_attempt ON runtime.run_attempts (run_id)
 WHERE state IN ('created','dispatched','started','lost');
COMMENT ON TABLE runtime.run_attempts IS 'C2. Attempts of runs with their fencing tokens and exits.';

CREATE TABLE runtime.run_events (
 tenant_id uuid NOT NULL, run_id uuid NOT NULL, seq bigint NOT NULL CHECK (seq>0),
 event_id uuid NOT NULL UNIQUE, attempt_id uuid NOT NULL REFERENCES runtime.run_attempts,
 type text NOT NULL, payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
 occurred_at timestamptz NOT NULL,
 PRIMARY KEY (run_id,seq),
 FOREIGN KEY (tenant_id,run_id) REFERENCES runtime.runs(tenant_id,id)
);
COMMENT ON TABLE runtime.run_events IS 'C2. What happened in a run, in order. IDs, states and digests, never output.';

CREATE TABLE runtime.artifacts (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, run_id uuid NOT NULL,
 attempt_id uuid NOT NULL REFERENCES runtime.run_attempts,
 kind text NOT NULL, sha256 bytea NOT NULL CHECK (octet_length(sha256)=32),
 size_bytes bigint NOT NULL CHECK (size_bytes>=0), media_type text NOT NULL,
 storage_ref text NOT NULL,
 redaction_state text NOT NULL DEFAULT 'not_reviewed' CHECK (redaction_state IN ('not_reviewed','redacted','clean')),
 retention_class text NOT NULL DEFAULT 'standard' CHECK (retention_class IN ('standard','case','legal_hold')),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id,run_id) REFERENCES runtime.runs(tenant_id,id)
);
CREATE INDEX artifacts_of_run ON runtime.artifacts (tenant_id,run_id,created_at,id);
COMMENT ON TABLE runtime.artifacts IS 'C2. References to stored output. The content stays with the worker.';

CREATE TABLE runtime.cleanup_reports (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES runtime.tenant_scopes,
 scope_type text NOT NULL CHECK (scope_type IN ('run','workspace')), scope_id uuid NOT NULL,
 report jsonb NOT NULL CHECK (jsonb_typeof(report)='object'), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cleanup_of_scope ON runtime.cleanup_reports (tenant_id,scope_id,created_at);
COMMENT ON TABLE runtime.cleanup_reports IS 'C2. What cleanups removed, kept and could not remove.';

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['backends','used_decisions','local_authorizations','workspaces','workspace_holds','runs','run_attempts',
  'run_events','artifacts','cleanup_reports'] LOOP
   EXECUTE format('ALTER TABLE runtime.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE runtime.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON runtime.%I TO af_runtime USING(tenant_id=runtime.scope()) WITH CHECK(tenant_id=runtime.scope())',tbl);
 END LOOP;
END $$;
-- Nothing is deleted. Events, reports, artifacts and used decisions are not changed either.
GRANT SELECT,INSERT ON runtime.backends,runtime.used_decisions,runtime.local_authorizations,runtime.workspaces,
 runtime.workspace_holds,runtime.runs,runtime.run_attempts,runtime.run_events,runtime.artifacts,runtime.cleanup_reports TO af_runtime;
GRANT UPDATE(status,reason_codes,last_heartbeat_at,connected,capability_report,journal_id,worker_build,
 registered_by,updated_at,version) ON runtime.backends TO af_runtime;
GRANT UPDATE(revoked_at,revoked_by) ON runtime.local_authorizations TO af_runtime;
GRANT UPDATE(state,last_activity_at,hold_reason,held_by,held_from,journal_id,last_seq,updated_at,version) ON runtime.workspaces TO af_runtime;
GRANT UPDATE(state,result,reason_code,cancel_mode,cancelled_by,last_seq,state_since,updated_at,version)
 ON runtime.runs TO af_runtime;
GRANT UPDATE(state,source_seq,journal_id,started_at,ended_at,exit) ON runtime.run_attempts TO af_runtime;
