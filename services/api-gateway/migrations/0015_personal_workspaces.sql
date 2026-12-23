-- Personal workspaces: organizations that one person governs alone, and what becomes of their cases
-- once other people can join. Two new tables, one more role in cases, and rules that hold even if the
-- application is wrong. The new check on role_grants reads that table once and stops writes to it
-- meanwhile; it allows more than the old one, so no row can fail it. Forward fix: later migration.

-- An organization with a row here that has not ended is personal. Every other organization is managed.
-- Both times are whole milliseconds, like every bound of a scope that is compared with them.
CREATE TABLE control.personal_workspaces (
 organization_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 owner_id uuid NOT NULL REFERENCES control.users,
 -- Digest of the address that the owner had confirmed. An account that is deleted and created again
 -- is another account with the same address.
 address_hash bytea NOT NULL CHECK (octet_length(address_hash)=32),
 provisioned_at timestamptz(3) NOT NULL DEFAULT now(),
 -- When it became a managed organization. Nothing leads back.
 ended_at timestamptz(3) CHECK (ended_at>=provisioned_at),
 ended_by uuid REFERENCES control.users,
 CHECK ((ended_at IS NULL)=(ended_by IS NULL)),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
CREATE UNIQUE INDEX one_personal_workspace ON control.personal_workspaces (owner_id)
 WHERE ended_at IS NULL;
CREATE UNIQUE INDEX one_personal_workspace_per_address ON control.personal_workspaces (address_hash)
 WHERE ended_at IS NULL;

-- Somebody asks that a case from the personal time is opened to the organization, and names who is to
-- lead it. Somebody else decides. Only an approved row opens the case, and only for that person.
CREATE TABLE control.case_handovers (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 -- False: the person whose workspace it was asks. True: that person is gone and an owner asks.
 recovery boolean NOT NULL,
 lead_id uuid NOT NULL REFERENCES control.users,
 reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 512),
 -- replaced: the same case was asked for again.
 status text NOT NULL DEFAULT 'pending'
  CHECK (status IN ('pending','approved','rejected','replaced')),
 requested_by uuid NOT NULL REFERENCES control.users,
 requested_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
 decided_by uuid REFERENCES control.users,
 decided_at timestamptz,
 decision_reason text CHECK (length(decision_reason)<=512),
 decision_id text CHECK (length(decision_id)<=40),
 policy_version text CHECK (length(policy_version)<=40),
 CHECK ((status='pending')=(decided_at IS NULL)),
 CHECK ((status='pending')=(decided_by IS NULL)),
 CHECK (status NOT IN ('approved','rejected') OR decided_by<>requested_by),
 CHECK (status<>'approved' OR decided_by<>lead_id),
 FOREIGN KEY (tenant_id,case_id) REFERENCES control.cases (tenant_id,id)
);
CREATE UNIQUE INDEX one_open_handover ON control.case_handovers (case_id) WHERE status='pending';
CREATE UNIQUE INDEX one_handover ON control.case_handovers (case_id) WHERE status='approved';
CREATE INDEX handovers_by_case ON control.case_handovers (case_id,id);

-- The newest scope whose sources the evidence store has found among those of this tenant. Like
-- registered_revision, the application cannot write it.
ALTER TABLE control.cases ADD COLUMN sources_verified_revision integer
 CHECK (sources_verified_revision BETWEEN 1 AND scope_revision);
-- Releases that did not belong to the case. There should be none.
CREATE INDEX releases_outside ON control.evidence_access_outcomes (tenant_id)
 WHERE code='outside_case';

ALTER TABLE control.role_grants DROP CONSTRAINT role_grants_check;
ALTER TABLE control.role_grants ADD CONSTRAINT role_grants_check CHECK (CASE scope_type
 WHEN 'organization' THEN scope_id=organization_id AND role IN
  ('org_owner','org_admin','security_admin','billing_admin','auditor','member')
 WHEN 'project' THEN role IN
  ('project_admin','project_maintainer','project_developer','project_viewer')
 WHEN 'case' THEN role IN ('case_lead','case_investigator','case_viewer','case_personal')
 ELSE false END);

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['personal_workspaces','case_handovers'] LOOP
   EXECUTE format('ALTER TABLE control.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE control.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON control.%I TO af_app USING(tenant_id=control.scope()) WITH CHECK(tenant_id=control.scope())',tbl);
 END LOOP;
END $$;
-- A person sees in the list of their organizations how each of them is governed.
CREATE POLICY joined ON control.personal_workspaces FOR SELECT TO af_app USING (EXISTS (
 SELECT 1 FROM control.role_grants g
 WHERE g.scope_type='organization' AND g.scope_id=personal_workspaces.organization_id
  AND g.principal_id=control.actor() AND g.revoked_at IS NULL));

-- Whether a case is closed to everybody because its scope begins before its organization became a
-- managed one and no handover of it was approved.
CREATE FUNCTION control.sealed(which uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM control.cases c
  JOIN control.personal_workspaces w ON w.organization_id=c.organization_id
  JOIN control.case_scopes s ON s.case_id=c.id AND s.revision=c.scope_revision
  WHERE c.id=which AND w.ended_at IS NOT NULL
   AND (s.ingested_from IS NULL OR s.ingested_from<w.ended_at)
   AND NOT EXISTS (SELECT 1 FROM control.case_handovers h
    WHERE h.case_id=c.id AND h.status='approved')) $$;
REVOKE EXECUTE ON FUNCTION control.sealed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.sealed(uuid) TO af_app;

-- Only an organization in whose tenant nobody has ever had a role can become personal, so none that
-- exists.
CREATE POLICY new_only ON control.personal_workspaces AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (owner_id=control.actor() AND NOT EXISTS (SELECT 1 FROM control.role_grants g
  WHERE g.tenant_id=personal_workspaces.tenant_id));
-- It ends once, now, and by the hand of whoever is acting.
CREATE POLICY once ON control.personal_workspaces AS RESTRICTIVE FOR UPDATE TO af_app
 USING (ended_at IS NULL) WITH CHECK (ended_at>=now() AND ended_by=control.actor());

-- Who can have which role. In a personal workspace only its owner has any, and in its cases only the
-- role made for that. Nobody else ever gets that role, and a closed-off case takes nobody in.
CREATE POLICY governed ON control.role_grants AS RESTRICTIVE FOR INSERT TO af_app WITH CHECK (
 CASE WHEN EXISTS (SELECT 1 FROM control.personal_workspaces w
   WHERE w.organization_id=role_grants.organization_id AND w.ended_at IS NULL)
  THEN EXISTS (SELECT 1 FROM control.personal_workspaces w
    WHERE w.organization_id=role_grants.organization_id AND w.owner_id=principal_id)
   AND role=CASE scope_type WHEN 'organization' THEN 'org_owner' WHEN 'case' THEN 'case_personal'
    ELSE role END
  ELSE role<>'case_personal' END
 AND (scope_type<>'case' OR NOT control.sealed(scope_id)));
-- A role that has ended does not come back. A new one is a new row.
CREATE POLICY ended ON control.role_grants AS RESTRICTIVE FOR UPDATE TO af_app
 USING (true) WITH CHECK (revoked_at IS NOT NULL);
CREATE POLICY governed ON control.invitations AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (NOT EXISTS (SELECT 1 FROM control.personal_workspaces w
  WHERE w.organization_id=invitations.organization_id AND w.ended_at IS NULL));

-- How far back a case may look. In a personal workspace: to its beginning, and at whole sources only,
-- because nobody has checked single records. After the change to a managed organization a scope that
-- begins earlier can only be given to a new case, which is closed off from the start, and it stays as
-- it is: what was approved is what can be read.
CREATE POLICY reach ON control.case_scopes AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (NOT EXISTS (SELECT 1 FROM control.cases c
  JOIN control.personal_workspaces w ON w.organization_id=c.organization_id
  WHERE c.id=case_scopes.case_id AND CASE WHEN w.ended_at IS NULL
   THEN case_scopes.ingested_from IS NULL OR case_scopes.ingested_from<w.provisioned_at
    OR case_scopes.evidence_ranges IS NOT NULL
   ELSE case_scopes.revision>1
    AND (case_scopes.ingested_from IS NULL OR case_scopes.ingested_from<w.ended_at)
    AND NOT EXISTS (SELECT 1 FROM control.case_scopes p
     WHERE p.case_id=case_scopes.case_id AND p.revision=case_scopes.revision-1
      AND p.purpose=case_scopes.purpose AND p.source_ids=case_scopes.source_ids
      AND p.ingested_from IS NOT DISTINCT FROM case_scopes.ingested_from
      AND p.ingested_until IS NOT DISTINCT FROM case_scopes.ingested_until
      AND p.evidence_ranges IS NOT DISTINCT FROM case_scopes.evidence_ranges) END));
CREATE POLICY open_case ON control.evidence_access_records AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (NOT control.sealed(case_id));

-- Only a case that is closed off can be asked for. The person whose workspace it was does not need a
-- recovery, and nobody else can ask without one.
CREATE POLICY asked ON control.case_handovers AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (requested_by=control.actor() AND control.sealed(case_id)
  AND EXISTS (SELECT 1 FROM control.cases c
   JOIN control.personal_workspaces w ON w.organization_id=c.organization_id
   WHERE c.id=case_handovers.case_id
    AND case_handovers.recovery=(w.owner_id<>case_handovers.requested_by)));
-- Decided once, and approved only in time.
CREATE POLICY decided ON control.case_handovers AS RESTRICTIVE FOR UPDATE TO af_app
 USING (status='pending')
 WITH CHECK (decided_by=control.actor() AND (status<>'approved' OR expires_at>now()));

-- The digest of the address can be compared by the index, and by nobody else.
GRANT SELECT (organization_id,tenant_id,owner_id,provisioned_at,ended_at,ended_by)
 ON control.personal_workspaces TO af_app;
GRANT SELECT ON control.case_handovers TO af_app;
GRANT INSERT (organization_id,tenant_id,owner_id,address_hash) ON control.personal_workspaces TO af_app;
GRANT UPDATE (ended_at,ended_by) ON control.personal_workspaces TO af_app;
GRANT INSERT (id,tenant_id,case_id,recovery,lead_id,reason,requested_by) ON control.case_handovers TO af_app;
GRANT UPDATE (status,decided_by,decided_at,decision_reason,decision_id,policy_version)
 ON control.case_handovers TO af_app;
COMMENT ON TABLE control.personal_workspaces IS 'C3. Whose personal workspace an organization is or was.';
COMMENT ON TABLE control.case_handovers IS 'C3. Requests to open a case from the time of a personal workspace, with reason and decision.';
