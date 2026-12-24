-- An emergency access and a role given by colleagues rest on an approval. The administration checks it
-- before it acts, and the tables check it once more: an approval of this kind that is being carried out,
-- decided by the people whom the row names, for the same person, customer, content and time or for the
-- same role, and used once. A mistake in the code then opens nothing and makes nobody powerful. The
-- checks run after the row is there, so that the older rules answer first.
-- Forward fix: later migration.
CREATE FUNCTION control.approved_emergency() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform.approvals a WHERE a.id=NEW.approval_id
   AND a.kind='support.emergency' AND a.class='C' AND a.state='approved'
   AND a.requested_by=NEW.staff_id AND a.decided_by<>a.requested_by AND a.tenant_id=NEW.tenant_id
   AND a.parameters->>'resource'=NEW.resource AND a.parameters->>'minutes'=NEW.minutes::text
   -- What was approved for one project never opens the whole organization.
   AND (a.parameters->>'project_id' IS NULL)=(NEW.project_id IS NULL)) THEN
  RAISE EXCEPTION 'Nobody approved this access' USING ERRCODE='AF005';
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER approved AFTER INSERT ON control.support_grants
 FOR EACH ROW WHEN (NEW.kind='emergency') EXECUTE FUNCTION control.approved_emergency();
-- It is open from the moment of the decision, and all that can happen to it is its end.
ALTER TABLE control.support_grants ADD CONSTRAINT emergency_is_open_or_over
 CHECK (kind='consent' OR state IN ('active','ended'));

CREATE FUNCTION platform.approved_grant() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform.approvals a WHERE a.id=NEW.approval_id
   AND a.kind IN ('staff.grant','staff.invite') AND a.state='approved'
   AND a.requested_by=NEW.granted_by AND a.decided_by=NEW.approved_by AND a.subject_id=NEW.user_id
   AND a.parameters->>'role'=NEW.role
   -- Nobody ever gives an elevated role alone, also not in single-operator mode.
   AND (a.class='C' OR NEW.role NOT IN
    ('platform_owner','super_administrator','security_administrator'))) THEN
  RAISE EXCEPTION 'Nobody approved this role' USING ERRCODE='AF005';
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER approved AFTER INSERT ON platform.role_grants
 FOR EACH ROW WHEN (NEW.origin='api') EXECUTE FUNCTION platform.approved_grant();
CREATE UNIQUE INDEX one_grant_per_approval ON platform.role_grants (approval_id)
 WHERE approval_id IS NOT NULL;
