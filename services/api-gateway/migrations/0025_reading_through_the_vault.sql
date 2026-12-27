-- What this service has to remember when the evidence store is another process: which one an attempt was
-- meant for, how the call ended, and what the store still has to be told. New columns without a value on
-- two append-only tables and two new tables. The new checks read the two tables once under an exclusive
-- lock. Forward fix: later migration.
ALTER TABLE control.evidence_access_records
 -- Null: no evidence store was connected.
 ADD COLUMN vault_id text CHECK (vault_id ~ '^[A-Za-z0-9._:-]{1,128}$');
-- custody_id stays what it was: the store's record of an answer that arrived whole. The record of a
-- refusal has a column of its own, so nobody can take one for the other.
ALTER TABLE control.evidence_access_outcomes
 -- How the client program of the store ended. Null: no store was connected, or nobody asked it.
 ADD COLUMN process_end text CHECK (process_end IN ('exited','signal','our_limit','not_started')),
 ADD COLUMN process_exit smallint CHECK (process_exit BETWEEN 0 AND 255),
 ADD COLUMN duration_ms integer CHECK (duration_ms>=0),
 ADD COLUMN refusal_custody_id text CHECK (length(refusal_custody_id)<=40),
 ADD CONSTRAINT exit_of_a_process
  CHECK ((process_end IS NOT DISTINCT FROM 'exited')=(process_exit IS NOT NULL)),
 ADD CONSTRAINT duration_of_a_process CHECK ((process_end IS NULL)=(duration_ms IS NULL)),
 ADD CONSTRAINT one_custody_record CHECK (custody_id IS NULL OR refusal_custody_id IS NULL),
 ADD CONSTRAINT refused_by_the_store CHECK (refusal_custody_id IS NULL OR outcome<>'completed'),
 -- Only a program that ended well can have delivered an answer. One that was stopped has no exit code, and
 -- a check that comes out as unknown would let it pass.
 ADD CONSTRAINT delivered_whole
  CHECK (process_end IS NULL OR (custody_id IS NULL AND outcome<>'completed')
   OR process_exit IS NOT DISTINCT FROM 0);
-- What the store has to be told: that nobody knows how an access of this service ended. A row comes in the
-- transaction that writes the unknown outcome and leaves in the one that writes how the last try ended.
CREATE TABLE control.vault_statements_due (
 tenant_id uuid NOT NULL,
 access_id uuid NOT NULL,
 attempt integer NOT NULL,
 -- The statement is a request of its own. It keeps this ID when it is tried again.
 statement_id uuid NOT NULL UNIQUE,
 code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
 observed_at timestamptz NOT NULL DEFAULT now(),
 -- Not before the store has certainly finished with the access itself.
 due_at timestamptz NOT NULL,
 -- Counted before a try begins, so a stop in the middle uses it up. Given back when it reached nobody.
 tries integer NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 3),
 PRIMARY KEY (access_id,attempt),
 FOREIGN KEY (tenant_id,access_id,attempt)
  REFERENCES control.evidence_access_records (tenant_id,access_id,attempt)
);
CREATE INDEX statements_by_time ON control.vault_statements_due (due_at);
-- Append-only. How each try to tell the store ended. recorded: it wrote it down. stood: it knew the outcome
-- already, and that one stands. absent: it has no such access, so it released nothing. failed: it was not
-- told, as far as this service knows.
CREATE TABLE control.vault_statements (
 tenant_id uuid NOT NULL,
 access_id uuid NOT NULL,
 attempt integer NOT NULL,
 try integer NOT NULL CHECK (try BETWEEN 1 AND 3),
 statement_id uuid NOT NULL,
 vault_id text NOT NULL,
 result text NOT NULL CHECK (result IN ('recorded','stood','absent','failed')),
 code text CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
 -- The store's record that says how the access ended.
 custody_id text CHECK (length(custody_id)<=40),
 process_end text NOT NULL CHECK (process_end IN ('exited','signal','our_limit','not_started')),
 process_exit smallint CHECK (process_exit BETWEEN 0 AND 255),
 duration_ms integer NOT NULL CHECK (duration_ms>=0),
 finished_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (access_id,attempt,try),
 CHECK ((result='failed')=(code IS NOT NULL)),
 CHECK ((result IN ('recorded','stood'))=(custody_id IS NOT NULL)),
 CHECK ((process_end='exited')=(process_exit IS NOT NULL)),
 FOREIGN KEY (tenant_id,access_id,attempt)
  REFERENCES control.evidence_access_records (tenant_id,access_id,attempt)
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['vault_statements_due','vault_statements'] LOOP
   EXECUTE format('ALTER TABLE control.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE control.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON control.%I TO af_app USING(tenant_id=control.scope()) WITH CHECK(tenant_id=control.scope())',tbl);
 END LOOP;
END $$;
-- For the job that tells the store, which acts for no tenant until it has found one.
CREATE POLICY due ON control.vault_statements_due FOR SELECT TO af_app
 USING (control.scope() IS NULL AND due_at<=now());
GRANT SELECT,DELETE ON control.vault_statements_due TO af_app;
GRANT INSERT (tenant_id,access_id,attempt,statement_id,code,due_at)
 ON control.vault_statements_due TO af_app;
GRANT UPDATE (due_at,tries) ON control.vault_statements_due TO af_app;
GRANT SELECT,INSERT ON control.vault_statements TO af_app;
COMMENT ON TABLE control.vault_statements_due IS 'C3. Accesses of which the evidence store still has to be told that nobody knows how they ended.';
COMMENT ON TABLE control.vault_statements IS 'C3. How each try to tell the evidence store ended.';
