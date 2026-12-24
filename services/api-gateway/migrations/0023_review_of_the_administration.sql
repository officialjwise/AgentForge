-- What an independent security review of the platform administration asked of the tables:
--  - A passkey of a member of staff comes from a link, or from the console with one that was there
--    before. The relay process compares every new one with what was asked for. So the work says when its
--    link went out, and a passkey says from which work it came.
--  - A ticket of support ends with a staff session that nobody uses any more.
--  - An emergency access is the one that was approved, in every part. A customer whom no message can
--    reach stays a finding until somebody there was told.
--  - The commands of a recovery write down which key and which contacts they were given.
--  - The first owner has a name from the beginning.
-- The checks of approvals here and in 0022 stop a mistake in the code. They do not stop a process that was
-- taken over, because the administration's role may write the approvals on which they rest.
-- One new table. Three constraints are replaced, each under a short lock. Forward fix: later migration.

-- A second link waits until the first one is over, so that nobody has two of them.
ALTER TABLE platform.provider_jobs ADD COLUMN sent_at timestamptz,ADD COLUMN held_until timestamptz;
ALTER TABLE platform.provider_jobs ADD CONSTRAINT only_a_link_is_sent
 CHECK (kind='set_up' OR (sent_at IS NULL AND held_until IS NULL));
-- No foreign key: finished work is removed after a while, and the passkey stays.
ALTER TABLE platform.authenticators ADD COLUMN explained_by uuid UNIQUE;
GRANT UPDATE (sent_at,held_until) ON platform.provider_jobs TO af_relay;
GRANT SELECT (created_at) ON platform.users TO af_relay;
-- Links that went out before this migration count as well.
UPDATE platform.provider_jobs SET sent_at=finished_at WHERE kind='set_up' AND state='done';
-- The same as before, except that a link which has to wait is not late before its time.
CREATE OR REPLACE FUNCTION control.queues() RETURNS TABLE (queue text,waiting integer,since timestamptz,failed integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT 'events',count(*)::int,min(occurred_at),
  (SELECT count(*)::int FROM control.outbox_events WHERE dead_lettered_at IS NOT NULL)
  FROM control.outbox_events WHERE published_at IS NULL AND dead_lettered_at IS NULL
 UNION ALL SELECT 'mail',count(*)::int,min(created_at),
  (SELECT count(*)::int FROM control.mail_messages WHERE status='failed')
  FROM control.mail_messages WHERE status='queued'
 -- A record that has to wait for a date is not late before it.
 UNION ALL SELECT 'trail_records',count(*)::int,
  min(CASE WHEN attempts=0 THEN available_at ELSE created_at END),0
  FROM platform.trail_records WHERE delivered_at IS NULL AND (attempts>0 OR available_at<=now())
 UNION ALL SELECT 'support_reads',count(*)::int,min(read_at),0
  FROM control.support_reads WHERE copied_at IS NULL
 UNION ALL SELECT 'identity_work',count(*)::int,min(coalesce(held_until,created_at)),
  (SELECT count(*)::int FROM platform.provider_jobs WHERE state='failed')
  FROM platform.provider_jobs WHERE state='queued' AND (held_until IS NULL OR held_until<=now()) $$;

-- The same as before, and the staff session has to be one that is in use. Reading with a ticket does not
-- count as use: the customer API can change nothing on the platform's side.
CREATE OR REPLACE FUNCTION control.support_ticket(presented bytea) RETURNS TABLE (
 ticket_id uuid,grant_id uuid,kind text,tenant_id uuid,organization_id uuid,scope_type text,project_id uuid,
 resource text,staff_id uuid,staff_name text,purpose text,session_ref text,expires_at timestamptz,tell_at timestamptz,
 standing text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT t.id,g.id,g.kind,g.tenant_id,g.organization_id,g.scope_type,g.project_id,g.resource,t.staff_id,
  g.staff_name,g.purpose,t.session_ref,least(t.expires_at,g.expires_at),g.tell_at,
  CASE WHEN g.state<>'active' THEN 'grant_ended'
   WHEN g.expires_at<=now() THEN 'grant_expired'
   WHEN t.expires_at<=now() OR u.status<>'active' OR w.id IS NULL THEN 'ticket_over'
   ELSE 'live' END
 FROM platform.support_tickets t
 JOIN control.support_grants g ON g.id=t.grant_id
 JOIN platform.users u ON u.id=t.staff_id
 LEFT JOIN platform.web_sessions w ON w.id=t.session_id AND w.ended_at IS NULL AND w.expires_at>now()
  AND w.last_used_at>now()-w.idle_seconds*interval '1 second'
 WHERE t.token_hash=presented $$;

-- A public ID as every other part of the platform writes it: the parameters of an approval hold these.
CREATE FUNCTION control.wire_id(prefix text,id uuid) RETURNS text LANGUAGE sql IMMUTABLE STRICT
 SET search_path=pg_catalog AS $$
 SELECT prefix||'_'||string_agg(substr('0123456789abcdefghjkmnpqrstvwxyz',
   substring(B'00'||('x'||replace(id::text,'-',''))::bit(128) FROM i*5+1 FOR 5)::bit(5)::int+1,1),'' ORDER BY i)
 FROM generate_series(0,25) i $$;
REVOKE ALL ON FUNCTION control.wire_id(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.wire_id(text,uuid) TO af_admin;
CREATE OR REPLACE FUNCTION control.approved_emergency() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform.approvals a WHERE a.id=NEW.approval_id
   AND a.kind='support.emergency' AND a.class='C' AND a.state='approved'
   AND a.requested_by=NEW.staff_id AND a.decided_by<>a.requested_by AND a.tenant_id=NEW.tenant_id
   AND a.reason=NEW.purpose AND a.parameters->>'grant_id'=control.wire_id('sup',NEW.id)
   AND a.parameters->>'organization_id'=control.wire_id('org',NEW.organization_id)
   -- What was approved for one project opens neither another one nor the whole organization.
   AND a.parameters->>'project_id' IS NOT DISTINCT FROM control.wire_id('prj',NEW.project_id)
   AND a.parameters->>'resource'=NEW.resource AND a.parameters->>'minutes'=NEW.minutes::text
   -- The customer is told at once, or when the approved delay is over, and for the approved reason.
   AND NEW.tell_at<=greatest(NEW.requested_at,(a.parameters#>>'{delay,until}')::timestamptz)
   AND (NEW.delay_reason IS NULL OR NEW.delay_reason=a.parameters#>>'{delay,obligation}')) THEN
  RAISE EXCEPTION 'Nobody approved this access' USING ERRCODE='AF005';
 END IF;
 RETURN NULL;
END $$;

-- When somebody last tried in vain to tell the customer of an emergency. It is tried again, and the ones
-- that wait longest come first.
ALTER TABLE control.support_grants ADD COLUMN told_tried_at timestamptz;
GRANT UPDATE (told_tried_at) ON control.support_grants TO af_admin;
ALTER TABLE platform.findings DROP CONSTRAINT findings_kind_check;
ALTER TABLE platform.findings ADD CONSTRAINT findings_kind_check CHECK (kind IN ('chain_broken',
 'anchor_differs','anchor_overdue','record_missing','record_overdue','factor_unknown','provider_work_failed',
 'customer_not_told'));
-- The administration tells the customers, so it is the one that finds this. It reports nothing else.
GRANT INSERT ON platform.findings TO af_admin;
CREATE POLICY telling ON platform.findings AS RESTRICTIVE FOR INSERT TO af_admin
 WITH CHECK (kind='customer_not_told' AND resolved_at IS NULL);

-- What a recovery rests on besides its waiting period. Both come with the settings of whoever runs the
-- command, so somebody with access to the deployment could bring a key and contacts of their own. A
-- command that brings others than the last one writes them down and tells the staff and the former
-- contacts. Only the commands read it.
CREATE TABLE platform.recovery_settings (
 revision integer PRIMARY KEY CHECK (revision>0),
 -- Fingerprint of the public half of the key.
 anchor text NOT NULL CHECK (length(anchor)<=80),
 -- The addresses outside of the staff.
 contacts bytea NOT NULL,
 adopted_at timestamptz NOT NULL,
 audit_id uuid NOT NULL REFERENCES platform.audit_events (id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TRIGGER final BEFORE UPDATE OR DELETE ON platform.recovery_settings
 FOR EACH ROW EXECUTE FUNCTION platform.unchanged();
ALTER TABLE platform.recovery_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.recovery_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY ceremony ON platform.recovery_settings TO af_owner USING (true) WITH CHECK (true);
COMMENT ON TABLE platform.recovery_settings IS 'C3. With which key and which contacts a recovery was possible, and since when.';
COMMENT ON COLUMN platform.recovery_settings.contacts IS 'C4, encrypted. The addresses of the contacts.';
-- The contacts are no members of staff, so these two messages are the only ones without a person.
ALTER TABLE control.mail_messages DROP CONSTRAINT mail_somebody;
ALTER TABLE control.mail_messages ADD CONSTRAINT mail_somebody CHECK
 (CASE WHEN staff_id IS NULL THEN tenant_id IS NOT NULL OR user_id IS NOT NULL
   OR template IN ('staff.recovery','staff.recovery_changed')
  ELSE tenant_id IS NULL AND user_id IS NULL END);
ALTER POLICY ceremony ON control.mail_messages WITH CHECK (tenant_id IS NULL AND user_id IS NULL
 AND control.from_administration(template)
 AND (staff_id IS NOT NULL OR template IN ('staff.recovery','staff.recovery_changed')));

-- Whom the token is for. One that was prepared before this and not used names nobody, so it is worth
-- nothing any more; preparing another one takes a moment.
DELETE FROM platform.bootstrap_tokens WHERE redeemed_at IS NULL;
ALTER TABLE platform.bootstrap_tokens ADD COLUMN person text CHECK (length(person) BETWEEN 3 AND 254);
ALTER TABLE platform.bootstrap_tokens ADD CONSTRAINT for_somebody
 CHECK (person IS NOT NULL OR redeemed_at IS NOT NULL);
