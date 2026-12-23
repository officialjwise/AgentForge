-- No copy of evidence leaves an organization that began as somebody's personal workspace. A bundle would
-- have to leave out what was recorded in the personal time and arrived later. The evidence store cannot
-- do that yet, and cannot tell such an organization from another one, so the rule stands here. It goes
-- once the store knows the limit. Forward fix: later migration.
CREATE FUNCTION control.converted(which uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM control.cases c
  JOIN control.personal_workspaces w ON w.organization_id=c.organization_id
  WHERE c.id=which AND w.ended_at IS NOT NULL) $$;
REVOKE EXECUTE ON FUNCTION control.converted(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.converted(uuid) TO af_app;

CREATE POLICY not_asked ON control.evidence_export_requests AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (NOT control.converted(case_id));
-- Rejecting it or taking it back stays possible.
CREATE POLICY not_approved ON control.evidence_export_requests AS RESTRICTIVE FOR UPDATE TO af_app
 USING (true) WITH CHECK (status<>'approved' OR NOT control.converted(case_id));
