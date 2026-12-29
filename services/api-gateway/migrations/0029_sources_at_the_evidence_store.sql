-- Which sources of a case the evidence store has found among those of its organization. The relay asks once
-- for each revision of a scope that the store has confirmed, and writes down the answer for every source. One
-- more operation, two more columns for what came back with an index, and one more right for the relay. Three
-- older tables are locked meanwhile, and everybody waits: vault_case_requests, vault_case_answers and cases.
-- Every row of the first two is read for the new conditions and the index. Forward fix: later migration.
ALTER TABLE control.vault_case_requests
 DROP CONSTRAINT vault_case_requests_operation_check,
 ADD CONSTRAINT known_operation CHECK (operation IN
  ('case_scope.register','case_scope.get','case_scope.confirm_sources'));
-- Together the sources of the revision that the store holds, each in one of the two. Both null: it was asked
-- something else, or its answer says nothing.
ALTER TABLE control.vault_case_answers
 ADD COLUMN sources_enrolled text[],
 ADD COLUMN sources_missing text[],
 ADD CONSTRAINT answer_for_every_source CHECK ((sources_enrolled IS NULL)=(sources_missing IS NULL)),
 ADD CONSTRAINT sources_of_a_confirmed_scope CHECK (sources_enrolled IS NULL OR result='confirmed');
-- Whether a source that is missing now was once there, for any case of the organization.
CREATE INDEX vault_answers_about_sources ON control.vault_case_answers (tenant_id)
 WHERE sources_enrolled IS NOT NULL;
-- As before for the scope itself. Its sources count only while an answer of the same store is on record that
-- names every one of them as enrolled, for exactly this revision. Taking it back is always possible.
ALTER POLICY confirming ON control.cases
 WITH CHECK (tenant_id=control.scope() AND (registered_revision IS NULL OR EXISTS (
  SELECT 1 FROM control.vault_case_answers a JOIN control.vault_cases v
   ON v.case_id=a.case_id AND v.vault_id=a.vault_id AND v.stopped_at IS NULL
  WHERE a.case_id=cases.id AND a.held_version=cases.registered_revision::text
   AND a.result='confirmed')) AND (sources_verified_revision IS NULL OR EXISTS (
  SELECT 1 FROM control.vault_case_answers a JOIN control.vault_cases v
   ON v.case_id=a.case_id AND v.vault_id=a.vault_id AND v.stopped_at IS NULL
   JOIN control.case_scopes s ON s.case_id=a.case_id AND s.revision=cases.sources_verified_revision
  WHERE a.case_id=cases.id AND a.held_version=cases.sources_verified_revision::text
   AND a.result='confirmed' AND a.sources_enrolled=s.source_ids AND a.sources_missing='{}')));
GRANT SELECT (sources_verified_revision),UPDATE (sources_verified_revision)
 ON control.cases TO af_relay;
