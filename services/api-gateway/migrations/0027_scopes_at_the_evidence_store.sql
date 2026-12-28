-- Which scopes the evidence store has confirmed. The relay process tells it about every revision of the
-- scope of a case, in order, and writes down what it answered. Two new tables with three indexes, narrow
-- rights, one row for each case there is, and one more key on the scopes. The cases and their scopes are
-- locked meanwhile: at most a thousand cases for each organization. Forward fix: later migration.
CREATE TABLE control.vault_cases (
 case_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 -- Which store this is about. What another one has confirmed says nothing about this one. Null: nobody has
 -- been asked yet.
 vault_id text CHECK (vault_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
 -- When both sides last had the same scope. Null: this store has not confirmed one yet.
 compared_at timestamptz,
 -- When there is something to do again: at once after a change, later after a try that failed, and in a day
 -- when both sides agree.
 due_at timestamptz NOT NULL DEFAULT now(),
 -- Since both sides last agreed. Counted before a try begins.
 tries integer NOT NULL DEFAULT 0 CHECK (tries>=0),
 -- The two sides disagree. Nothing is read for this case and nothing is sent until a person has decided.
 stopped_at timestamptz,
 stopped_code text CHECK (stopped_code ~ '^[a-z][a-z0-9_]{0,63}$'),
 CHECK ((stopped_at IS NULL)=(stopped_code IS NULL)),
 CHECK (vault_id IS NOT NULL OR (compared_at IS NULL AND stopped_at IS NULL)),
 FOREIGN KEY (tenant_id,case_id) REFERENCES control.cases (tenant_id,id)
);
CREATE INDEX vault_cases_due ON control.vault_cases (due_at) WHERE stopped_at IS NULL;
CREATE INDEX vault_cases_by_comparison ON control.vault_cases (compared_at)
 WHERE stopped_at IS NULL AND tries=0;
-- So that an answer below can name the organization of the scope that it is about.
ALTER TABLE control.case_scopes ADD CONSTRAINT scope_of_an_organization
 UNIQUE (tenant_id,case_id,revision);
-- Append-only. Each answer of the store that changed what this side knows, and each try that ended without
-- one: the store may keep no record of its own when it refuses. A comparison that found nothing new leaves
-- only its time, in the table above.
CREATE TABLE control.vault_case_answers (
 -- The access ID of the signed request, by which the store has it too.
 request_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 vault_id text NOT NULL,
 operation text NOT NULL CHECK (operation IN ('case_scope.register','case_scope.get')),
 -- The number of the try since both sides last agreed. Where one is missing before the next, the process
 -- was stopped before it could write down how that try ended, or could not prepare it. Then its log says so.
 try integer NOT NULL CHECK (try>=1),
 -- The revision that this side sent, or held when it asked, and its digest.
 revision integer NOT NULL,
 digest text NOT NULL CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
 -- failed: the store did not deal with the request, or nobody knows. The code says which: one of the
 -- store, or one of this service.
 result text NOT NULL CHECK (result IN ('confirmed','differs','failed')),
 code text CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
 -- What the store holds, as far as it said so. Its number may be larger than any here.
 held_version text CHECK (held_version ~ '^[1-9][0-9]{0,19}$'),
 held_digest text CHECK (held_digest ~ '^sha256:[0-9a-f]{64}$'),
 conflict_id text CHECK (length(conflict_id)<=40),
 custody_id text CHECK (length(custody_id)<=40),
 answered_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((result='confirmed')=(code IS NULL)),
 CHECK (result<>'confirmed' OR (held_version IS NOT NULL AND held_digest IS NOT NULL)),
 FOREIGN KEY (tenant_id,case_id) REFERENCES control.cases (tenant_id,id),
 FOREIGN KEY (tenant_id,case_id,revision) REFERENCES control.case_scopes (tenant_id,case_id,revision)
);
CREATE INDEX vault_answers_by_case ON control.vault_case_answers (case_id,held_version);
-- The owner of the tables is subject to their policies as well and would find no case. Nobody else sees
-- this state: it begins and ends within the transaction.
ALTER TABLE control.cases NO FORCE ROW LEVEL SECURITY;
INSERT INTO control.vault_cases (case_id,tenant_id) SELECT id,tenant_id FROM control.cases;
ALTER TABLE control.cases FORCE ROW LEVEL SECURITY;
ALTER TABLE control.vault_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.vault_cases FORCE ROW LEVEL SECURITY;
ALTER TABLE control.vault_case_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.vault_case_answers FORCE ROW LEVEL SECURITY;
-- The application says that there is something to do. It learns nothing about how that went.
CREATE POLICY scoped ON control.vault_cases TO af_app
 USING (tenant_id=control.scope()) WITH CHECK (tenant_id=control.scope());
GRANT SELECT (case_id),INSERT (case_id,tenant_id),UPDATE (due_at) ON control.vault_cases TO af_app;
-- The relay acts for no tenant until it has found a case. Then it sees and changes that tenant alone.
CREATE POLICY looking ON control.vault_cases FOR SELECT TO af_relay USING (true);
CREATE POLICY working ON control.vault_cases FOR UPDATE TO af_relay
 USING (tenant_id=control.scope()) WITH CHECK (tenant_id=control.scope());
CREATE POLICY recording ON control.vault_case_answers TO af_relay
 USING (tenant_id=control.scope()) WITH CHECK (tenant_id=control.scope());
CREATE POLICY sending ON control.case_scopes FOR SELECT TO af_relay USING (tenant_id=control.scope());
CREATE POLICY sending ON control.cases FOR SELECT TO af_relay USING (tenant_id=control.scope());
-- A revision counts as confirmed only while an answer of this store that says so is on record, whatever
-- the code of the relay believes. Taking a confirmation back is always possible.
CREATE POLICY confirming ON control.cases FOR UPDATE TO af_relay USING (tenant_id=control.scope())
 WITH CHECK (tenant_id=control.scope() AND (registered_revision IS NULL OR EXISTS (
  SELECT 1 FROM control.vault_case_answers a JOIN control.vault_cases v
   ON v.case_id=a.case_id AND v.vault_id=a.vault_id AND v.stopped_at IS NULL
  WHERE a.case_id=cases.id AND a.held_version=cases.registered_revision::text
   AND a.result='confirmed')));
-- Neither the title nor the description of a case, nor who changed its scope and why.
GRANT SELECT (id,tenant_id,scope_revision,registered_revision),UPDATE (registered_revision)
 ON control.cases TO af_relay;
GRANT SELECT (tenant_id,case_id,revision,status,purpose,source_ids,ingested_from,ingested_until,
 evidence_ranges,decision_id,policy_version) ON control.case_scopes TO af_relay;
GRANT SELECT,UPDATE (vault_id,compared_at,due_at,tries,stopped_at,stopped_code)
 ON control.vault_cases TO af_relay;
GRANT SELECT,INSERT ON control.vault_case_answers TO af_relay;
COMMENT ON TABLE control.vault_cases IS 'C3. How each case stands with the evidence store.';
COMMENT ON TABLE control.vault_case_answers IS 'C3. What the evidence store answered about the scopes of the cases, and which tries failed.';
