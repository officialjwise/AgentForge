-- What this service asks the evidence store on its own behalf is on record before it asks. Two new tables,
-- one for what the relay asks about the scopes of the cases, one for what the API says about the end of a
-- release. The questions move there from the two append-only tables that say what came back. A request
-- without an end is one of which nobody knows how it ended. Everything asked before becomes a row, with the
-- time of its answer: nobody wrote down when it was asked, and what was lost stays lost. The two older tables
-- are locked meanwhile, and one of them is written anew. Both are small, because no store has been connected
-- outside tests. The API and the relay of the release before this one cannot write down an answer any more,
-- so both have to be stopped first. Forward fix: later migration.
CREATE TABLE control.vault_case_requests (
 -- The access ID of the signed request, by which the store has it too.
 request_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 vault_id text NOT NULL CHECK (vault_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
 operation text NOT NULL CHECK (operation IN ('case_scope.register','case_scope.get')),
 -- The number of the try since both sides last agreed. Where one is missing before the next, the relay could
 -- not prepare it and asked nothing. Its log says so.
 try integer NOT NULL CHECK (try>=1),
 -- The revision that this side sent, or held when it asked, and its digest.
 revision integer NOT NULL,
 digest text NOT NULL CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
 asked_at timestamptz NOT NULL DEFAULT now(),
 -- So that an answer below cannot name another case, organization or store than its question.
 UNIQUE (case_id,tenant_id,vault_id,request_id),
 FOREIGN KEY (tenant_id,case_id,revision) REFERENCES control.case_scopes (tenant_id,case_id,revision)
);
-- The owner of the table is subject to its policies as well and would find nothing. Nobody else sees this
-- state: it begins and ends within the transaction.
ALTER TABLE control.vault_case_answers NO FORCE ROW LEVEL SECURITY;
INSERT INTO control.vault_case_requests
 (request_id,tenant_id,case_id,vault_id,operation,try,revision,digest,asked_at)
 SELECT request_id,tenant_id,case_id,vault_id,operation,try,revision,digest,answered_at
 FROM control.vault_case_answers;
-- Append-only like before. From now on every answer is here, also one that brought nothing new or came too
-- late to count.
ALTER TABLE control.vault_case_answers
 DROP COLUMN operation, DROP COLUMN try, DROP COLUMN revision, DROP COLUMN digest,
 ADD CONSTRAINT answer_to_a_question FOREIGN KEY (case_id,tenant_id,vault_id,request_id)
  REFERENCES control.vault_case_requests (case_id,tenant_id,vault_id,request_id);
ALTER TABLE control.vault_case_answers FORCE ROW LEVEL SECURITY;
ALTER TABLE control.vault_case_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.vault_case_requests FORCE ROW LEVEL SECURITY;
-- The relay adds rows for one tenant at a time. It cannot read, change or delete one, nor say when it asked.
CREATE POLICY asking ON control.vault_case_requests FOR INSERT TO af_relay
 WITH CHECK (tenant_id=control.scope());
GRANT INSERT (request_id,tenant_id,case_id,vault_id,operation,try,revision,digest)
 ON control.vault_case_requests TO af_relay;
CREATE TABLE control.vault_statement_requests (
 request_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 access_id uuid NOT NULL,
 attempt integer NOT NULL,
 -- The same number comes again when the store heard nothing the time before.
 try integer NOT NULL CHECK (try BETWEEN 1 AND 3),
 -- By these two the store has it, if it heard of it: the ID stays the same for every try.
 statement_id uuid NOT NULL,
 vault_id text NOT NULL CHECK (vault_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
 asked_at timestamptz NOT NULL DEFAULT now(),
 -- So that an end below cannot name another access or organization than its request.
 UNIQUE (access_id,attempt,tenant_id,request_id),
 FOREIGN KEY (tenant_id,access_id,attempt)
  REFERENCES control.evidence_access_records (tenant_id,access_id,attempt)
);
ALTER TABLE control.vault_statements NO FORCE ROW LEVEL SECURITY;
ALTER TABLE control.vault_statements ADD COLUMN request_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE control.vault_statements ALTER COLUMN request_id DROP DEFAULT;
INSERT INTO control.vault_statement_requests
 (request_id,tenant_id,access_id,attempt,try,statement_id,vault_id,asked_at)
 SELECT request_id,tenant_id,access_id,attempt,try,statement_id,vault_id,finished_at
 FROM control.vault_statements;
-- Append-only like before. unsent is new: the store has certainly heard nothing, and the code says why. The
-- rows from before keep what they say. There such a try stands as failed, or not at all.
ALTER TABLE control.vault_statements
 DROP CONSTRAINT vault_statements_pkey,
 DROP CONSTRAINT vault_statements_result_check,
 DROP CONSTRAINT vault_statements_check,
 DROP COLUMN try, DROP COLUMN statement_id, DROP COLUMN vault_id,
 ADD PRIMARY KEY (request_id),
 ADD CONSTRAINT known_result CHECK (result IN ('recorded','stood','absent','failed','unsent')),
 ADD CONSTRAINT code_of_a_failure CHECK ((result IN ('failed','unsent'))=(code IS NOT NULL)),
 ADD CONSTRAINT end_of_a_request FOREIGN KEY (access_id,attempt,tenant_id,request_id)
  REFERENCES control.vault_statement_requests (access_id,attempt,tenant_id,request_id);
ALTER TABLE control.vault_statements FORCE ROW LEVEL SECURITY;
ALTER TABLE control.vault_statement_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.vault_statement_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY asking ON control.vault_statement_requests FOR INSERT TO af_app
 WITH CHECK (tenant_id=control.scope());
GRANT INSERT (request_id,tenant_id,access_id,attempt,try,statement_id,vault_id)
 ON control.vault_statement_requests TO af_app;
COMMENT ON TABLE control.vault_case_requests IS 'C3. What the evidence store was asked about the scopes of the cases, written down before it was asked.';
COMMENT ON TABLE control.vault_statement_requests IS 'C3. Each try to tell the evidence store that nobody knows how an access ended, written down before it began.';
