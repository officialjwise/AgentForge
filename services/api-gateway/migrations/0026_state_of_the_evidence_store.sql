-- What the staff can see about the evidence store: how it said it was when the customer API last asked, and
-- how many questions about evidence it left without an answer. One new table with one row and one partial
-- index on an existing table, under a short lock. Forward fix: later migration.
CREATE TABLE control.evidence_store_state (
 -- There is one store for everybody. No row: none is connected.
 one boolean PRIMARY KEY DEFAULT true CHECK (one),
 vault_id text NOT NULL CHECK (vault_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
 -- When the customer API last looked at it, whether it answered or not.
 looked_at timestamptz NOT NULL DEFAULT now(),
 -- Whether it answers, is the one that the settings name and leaves the API enough time.
 usable boolean NOT NULL,
 -- Whether it also takes what the API has to tell it.
 listens boolean NOT NULL,
 -- How many organizations nobody has verified lately. Nothing is read for them.
 unverified integer CHECK (unverified>=0),
 -- When the organization that waits longest for the next full verification had its last one. Null as long as
 -- one of them had none since the store was started, or when it holds nothing.
 verified_at timestamptz,
 CHECK (usable=(unverified IS NOT NULL)),
 CHECK (usable OR (NOT listens AND verified_at IS NULL))
);
ALTER TABLE control.evidence_store_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.evidence_store_state FORCE ROW LEVEL SECURITY;
CREATE POLICY customer_api ON control.evidence_store_state TO af_app USING (true) WITH CHECK (true);
CREATE POLICY overview ON control.evidence_store_state FOR SELECT TO af_admin USING (true);
GRANT SELECT (one),INSERT,UPDATE (vault_id,looked_at,usable,listens,unverified,verified_at),DELETE
 ON control.evidence_store_state TO af_app;
-- Not its name: nobody needs that to see how it is.
GRANT SELECT (one,looked_at,usable,listens,unverified,verified_at) ON control.evidence_store_state TO af_admin;
-- A number and nothing else: the administration has no right to look at who asked for which evidence. What
-- was refused by the store has an answer. What failed without a call had no store to ask. An attempt that was
-- interrupted counts, although nobody can say how its call ended, and so does one that found the store busy.
CREATE INDEX outcomes_unanswered ON control.evidence_access_outcomes (finished_at)
 WHERE outcome='unknown' OR code='vault_busy' OR (outcome='failed' AND process_end IS NOT NULL);
CREATE FUNCTION control.unanswered_evidence_questions() RETURNS integer
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT count(*)::int FROM control.evidence_access_outcomes
 WHERE (outcome='unknown' OR code='vault_busy' OR (outcome='failed' AND process_end IS NOT NULL))
  AND finished_at>now()-interval '1 day' $$;
REVOKE ALL ON FUNCTION control.unanswered_evidence_questions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.unanswered_evidence_questions() TO af_admin;
-- The function runs as the owner of the tables, whom their policies hold as well.
CREATE POLICY counting ON control.evidence_access_outcomes FOR SELECT TO af_owner
 USING (outcome IN ('failed','unknown') OR code='vault_busy');
COMMENT ON TABLE control.evidence_store_state IS 'C1. How the evidence store said it was, without the name of a customer.';
