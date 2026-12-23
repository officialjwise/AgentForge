-- The administration plane: people who work for the platform, what they may do, how decisions are made
-- and the record of all of it. It lives in a schema of its own. The administration process (af_admin)
-- works here and the customer API (af_app) has no way in: it gets no right on the schema at all.
-- New schema and new tables only, so nothing waits. The role af_admin has to exist before: the start of
-- the local database creates it (infrastructure/docker/roles.sql). Forward fix: later migration.
--
-- Nothing here creates a person, a role or a credential. The first owner comes from the bootstrap
-- ceremony (FR-ADM-010).
CREATE SCHEMA platform;
GRANT USAGE ON SCHEMA platform TO af_admin,af_relay;
-- The administration process checks at its start that the database fits its release.
GRANT USAGE ON SCHEMA control TO af_admin;
GRANT SELECT ON control.migrations TO af_admin;

-- Staff. The columns that the sign-in code reads have the names they have in control.users, because
-- both processes run the same code against their own tables.
CREATE TABLE platform.users (
 id uuid PRIMARY KEY,
 issuer text NOT NULL CHECK (length(issuer) BETWEEN 8 AND 500),
 -- Unknown until the identity provider has made the account of somebody who was invited.
 subject text CHECK (length(subject) BETWEEN 1 AND 255),
 email text CHECK (length(email) BETWEEN 3 AND 254),
 email_verified boolean NOT NULL DEFAULT false,
 name text CHECK (length(name) BETWEEN 1 AND 200),
 display_name text CHECK (length(display_name) BETWEEN 1 AND 100),
 time_zone text CHECK (length(time_zone) BETWEEN 1 AND 64),
 -- disabled: suspended. The person keeps their roles and none of them counts.
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 invited_by uuid REFERENCES platform.users,
 first_signed_in_at timestamptz,
 last_signed_in_at timestamptz,
 -- Nothing that began before this moment counts any more, also a session that nobody here has seen.
 sessions_from timestamptz,
 -- When somebody last wanted to know from the identity provider which second factors there are.
 factors_asked_at timestamptz NOT NULL DEFAULT 'epoch',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (issuer,subject),
 CHECK (first_signed_in_at IS NULL OR subject IS NOT NULL)
);
-- One invitation per address. Accounts that the identity provider knows are told apart by it.
CREATE UNIQUE INDEX staff_invited_by_address ON platform.users (lower(email)) WHERE subject IS NULL;
CREATE INDEX staff_by_address ON platform.users (lower(email),id);
CREATE INDEX staff_factors_due ON platform.users (factors_asked_at)
 WHERE status='active' AND subject IS NOT NULL;
CREATE TABLE platform.auth_sessions (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES platform.users,
 issuer text NOT NULL,
 sid_hash bytea NOT NULL CHECK (octet_length(sid_hash)=32),
 client_id text NOT NULL CHECK (length(client_id)<=64),
 clients text[] NOT NULL DEFAULT '{}' CHECK (cardinality(clients)<=8),
 device text CHECK (length(device)<=80),
 mfa_at timestamptz,
 auth_time timestamptz NOT NULL DEFAULT 'epoch',
 first_seen_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 not_before timestamptz,
 revoked_at timestamptz,
 revoke_reason text CHECK (revoke_reason IN
  ('signed_out','user_revoked','provider_logout','refresh_refused','account_disabled','administrator')),
 CHECK ((revoked_at IS NULL)=(revoke_reason IS NULL)),
 UNIQUE (issuer,sid_hash)
);
CREATE INDEX staff_sessions_by_user ON platform.auth_sessions (user_id,id);
CREATE INDEX staff_sessions_by_age ON platform.auth_sessions (first_seen_at);
CREATE TABLE platform.web_sessions (
 id uuid PRIMARY KEY,
 token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash)=32),
 session_id uuid NOT NULL REFERENCES platform.auth_sessions,
 user_id uuid NOT NULL REFERENCES platform.users,
 tokens bytea,
 access_expires_at timestamptz NOT NULL,
 auth_time timestamptz NOT NULL,
 mfa_at timestamptz,
 acr text CHECK (length(acr)<=32),
 idle_seconds integer NOT NULL CHECK (idle_seconds BETWEEN 60 AND 86400),
 created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 refreshing_until timestamptz,
 ended_at timestamptz,
 end_reason text CHECK (length(end_reason)<=40),
 CHECK ((ended_at IS NULL)=(end_reason IS NULL)),
 CHECK (ended_at IS NULL OR tokens IS NULL)
);
CREATE INDEX staff_web_sessions_of_session ON platform.web_sessions (session_id);
CREATE INDEX staff_web_sessions_expiry ON platform.web_sessions (expires_at);

-- Something that needs a second person, or that waits. The parameters are kept as they were asked for
-- and are applied exactly so, or not at all.
CREATE TABLE platform.approvals (
 id uuid PRIMARY KEY,
 -- What to do, and which action of the platform matrix that is, with its class when it was asked for.
 kind text NOT NULL CHECK (kind ~ '^[a-z_]+(\.[a-z_]+)*$' AND length(kind)<=60),
 action text NOT NULL CHECK (action ~ '^[a-z_]+(\.[a-z_]+)*$' AND length(action)<=60),
 class text NOT NULL CHECK (class IN ('routine','A','B','C')),
 mode text NOT NULL DEFAULT 'dual' CHECK (mode IN ('dual','single_operator')),
 state text NOT NULL CHECK (state IN ('proposed','cooling_off','approved','executed','cancelled',
  'rejected','expired','refused_no_independent_approver')),
 parameters jsonb NOT NULL CHECK (jsonb_typeof(parameters)='object'),
 parameters_digest bytea NOT NULL CHECK (octet_length(parameters_digest)=32),
 -- What the decision is about, for the person who decides: field, before and after. Never content.
 changes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(changes)='array'),
 target_type text NOT NULL CHECK (length(target_type)<=40),
 target text NOT NULL CHECK (length(target)<=200),
 target_label text CHECK (length(target_label)<=200),
 -- What the target looked like. A decision about something that has changed since is worth nothing.
 target_state text NOT NULL CHECK (length(target_state)<=200),
 tenant_id uuid REFERENCES control.tenants,
 -- The member of staff who would gain something, if any. An invitation names the account that it is
 -- going to create, so this is no reference.
 subject_id uuid,
 reason text NOT NULL CHECK (length(reason) BETWEEN 12 AND 500),
 requested_by uuid NOT NULL REFERENCES platform.users,
 requested_role text NOT NULL,
 requested_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 cooling_off_until timestamptz,
 decided_by uuid REFERENCES platform.users,
 decided_role text,
 decided_at timestamptz,
 decision_reason text CHECK (length(decision_reason)<=500),
 closed_at timestamptz,
 close_reason text CHECK (length(close_reason)<=60),
 executed_at timestamptz,
 correlation_id text NOT NULL CHECK (length(correlation_id)<=80),
 -- Nobody approves their own request, except in the recorded single-operator mode of class B.
 CHECK (decided_by<>requested_by OR mode='single_operator' OR state IN ('cancelled','rejected')),
 CHECK (mode='dual' OR class='B'),
 CHECK (decided_by<>subject_id),
 CHECK (requested_by<>subject_id),
 CHECK ((state='cooling_off')<=(mode='single_operator' AND cooling_off_until IS NOT NULL)),
 CHECK (state NOT IN ('approved','executed') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
 CHECK ((state='executed')=(executed_at IS NOT NULL)),
 CHECK ((state IN ('proposed','cooling_off','approved'))=(closed_at IS NULL))
);
CREATE INDEX approvals_waiting ON platform.approvals (state,id) WHERE closed_at IS NULL;
CREATE INDEX approvals_by_requester ON platform.approvals (requested_by,id);
CREATE INDEX approvals_by_target ON platform.approvals (target,id);

-- Every platform role a person holds or held. A change ends the row and adds another.
CREATE TABLE platform.role_grants (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES platform.users,
 role text NOT NULL CHECK (role IN ('platform_owner','super_administrator',
  'infrastructure_administrator','security_administrator','finance_administrator',
  'ai_operations_administrator','release_manager','customer_support_agent','platform_auditor')),
 -- api: asked for and approved here. The other two are the only ways to a role without an independent
 -- grantor, and the application can write neither (FR-ADM-005).
 origin text NOT NULL CHECK (origin IN ('api','bootstrap','recovery')),
 granted_by uuid REFERENCES platform.users,
 approved_by uuid REFERENCES platform.users,
 approval_id uuid REFERENCES platform.approvals,
 reason text NOT NULL CHECK (length(reason) BETWEEN 12 AND 500),
 granted_at timestamptz NOT NULL,
 expires_at timestamptz,
 revoked_at timestamptz,
 revoked_by uuid REFERENCES platform.users,
 revoke_reason text CHECK (length(revoke_reason)<=500),
 CHECK ((origin='api')=(granted_by IS NOT NULL AND approved_by IS NOT NULL AND approval_id IS NOT NULL)),
 CHECK (granted_by<>user_id),
 CHECK (approved_by<>user_id),
 CHECK (expires_at>granted_at),
 -- An owner whose role runs out by itself could leave the platform without one.
 CHECK (role<>'platform_owner' OR expires_at IS NULL),
 CHECK ((revoked_at IS NULL)=(revoke_reason IS NULL))
);
CREATE UNIQUE INDEX one_grant_per_role ON platform.role_grants (user_id,role) WHERE revoked_at IS NULL;
CREATE INDEX grants_by_role ON platform.role_grants (role,user_id) WHERE revoked_at IS NULL;
CREATE INDEX grants_of_person ON platform.role_grants (user_id,id);

-- One change of grants at a time, and the rules that hold whatever the application thinks.
CREATE FUNCTION platform.keep_grants_apart() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('agentforge.platform.grants'));
 IF EXISTS (SELECT 1 FROM platform.role_grants g WHERE g.user_id=NEW.user_id AND g.id<>NEW.id
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>now())
   AND (g.role='platform_auditor')<>(NEW.role='platform_auditor')) THEN
  RAISE EXCEPTION 'The auditor holds no other role' USING ERRCODE='AF001';
 END IF;
 IF NEW.origin<>'bootstrap' AND NEW.role IN ('finance_administrator','super_administrator')
  AND EXISTS (SELECT 1 FROM platform.role_grants g WHERE g.user_id=NEW.user_id AND g.id<>NEW.id
   AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>now())
   AND g.role IN ('finance_administrator','super_administrator') AND g.role<>NEW.role) THEN
  RAISE EXCEPTION 'Finance and super administration are held apart' USING ERRCODE='AF001';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER keep_apart BEFORE INSERT ON platform.role_grants
 FOR EACH ROW EXECUTE FUNCTION platform.keep_grants_apart();
CREATE FUNCTION platform.keep_an_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 -- Somebody who owns nothing can be suspended at any time.
 IF TG_TABLE_NAME='users' AND NOT EXISTS (SELECT 1 FROM platform.role_grants g
   WHERE g.user_id=NEW.id AND g.role='platform_owner' AND g.revoked_at IS NULL) THEN
  RETURN NULL;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('agentforge.platform.grants'));
 -- An owner who was only invited cannot act yet.
 IF NOT EXISTS (SELECT 1 FROM platform.role_grants g JOIN platform.users u ON u.id=g.user_id
  WHERE g.role='platform_owner' AND g.revoked_at IS NULL AND u.status='active'
   AND u.first_signed_in_at IS NOT NULL) THEN
  RAISE EXCEPTION 'The platform keeps at least one owner' USING ERRCODE='AF002';
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER keep_an_owner AFTER UPDATE OF revoked_at ON platform.role_grants
 FOR EACH ROW WHEN (OLD.role='platform_owner' AND NEW.revoked_at IS NOT NULL)
 EXECUTE FUNCTION platform.keep_an_owner();
CREATE TRIGGER keep_an_owner AFTER UPDATE OF status ON platform.users
 FOR EACH ROW WHEN (OLD.status='active' AND NEW.status<>'active')
 EXECUTE FUNCTION platform.keep_an_owner();
-- What a grant says never changes. It can only end.
CREATE FUNCTION platform.unchanged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'This record is final' USING ERRCODE='AF003';
END $$;
CREATE TRIGGER ends_once BEFORE UPDATE ON platform.role_grants
 FOR EACH ROW WHEN (OLD.revoked_at IS NOT NULL) EXECUTE FUNCTION platform.unchanged();

-- Single-operator mode ends for an action once two people could approve it, and does not come back by
-- itself when one of them leaves. Only a recovery restores it (FR-ADM-007, FR-ADM-011).
CREATE TABLE platform.single_operator_ends (
 id uuid PRIMARY KEY,
 action text NOT NULL,
 ended_at timestamptz NOT NULL,
 restored_at timestamptz,
 recovery_id uuid,
 CHECK ((restored_at IS NULL)=(recovery_id IS NULL))
);
CREATE UNIQUE INDEX one_end_per_action ON platform.single_operator_ends (action)
 WHERE restored_at IS NULL;

-- Every decision about the platform, allowed or denied, in one chain. The digest covers the reason and
-- the details through digests of their own, so an export without them can still be checked.
CREATE TABLE platform.audit_events (
 seq bigint PRIMARY KEY CHECK (seq>0),
 id uuid NOT NULL UNIQUE,
 occurred_at timestamptz NOT NULL,
 -- ceremony: a command that somebody with access to the deployment ran.
 actor_type text NOT NULL CHECK (actor_type IN ('staff','system','ceremony','unknown')),
 actor_id text NOT NULL CHECK (length(actor_id)<=80),
 -- The role that allowed it. None for a refusal, and for what somebody does with their own account.
 role text CHECK (length(role)<=40),
 session_ref text CHECK (length(session_ref)<=80),
 authenticated_at timestamptz,
 acr text CHECK (length(acr)<=32),
 action text NOT NULL CHECK (length(action)<=80),
 class text CHECK (length(class)<=10),
 outcome text NOT NULL CHECK (outcome IN
  ('allowed','denied','proposed','held','approved','rejected','cancelled','expired','failed')),
 code text CHECK (length(code)<=60),
 policy_version text CHECK (length(policy_version)<=40),
 target_type text NOT NULL CHECK (length(target_type)<=40),
 target text NOT NULL CHECK (length(target)<=200),
 tenant_id uuid REFERENCES control.tenants,
 -- The approval or the access grant behind it.
 authority text CHECK (length(authority)<=60),
 reason text CHECK (length(reason)<=500),
 details jsonb NOT NULL CHECK (jsonb_typeof(details)='object'),
 correlation_id text NOT NULL CHECK (length(correlation_id)<=80),
 prev_hash bytea,
 entry_hash bytea NOT NULL CHECK (octet_length(entry_hash)=32),
 CHECK ((seq=1)=(prev_hash IS NULL))
);
CREATE INDEX platform_audit_by_actor ON platform.audit_events (actor_id,seq);
CREATE INDEX platform_audit_by_target ON platform.audit_events (target,seq);
CREATE INDEX platform_audit_by_tenant ON platform.audit_events (tenant_id,seq) WHERE tenant_id IS NOT NULL;
CREATE INDEX platform_audit_by_action ON platform.audit_events (action,seq);
CREATE TRIGGER final BEFORE UPDATE OR DELETE ON platform.audit_events
 FOR EACH ROW EXECUTE FUNCTION platform.unchanged();
CREATE TRIGGER final_all BEFORE TRUNCATE ON platform.audit_events
 FOR EACH STATEMENT EXECUTE FUNCTION platform.unchanged();

-- What the affected tenant or person has to find in their own trail. Written with the platform's
-- entry; the relay process copies it over and says so here (FR-ADM-009). The references to an entry
-- are checked at the commit, because the entry is written last: its chain has one writer at a time.
CREATE TABLE platform.trail_records (
 audit_id uuid NOT NULL REFERENCES platform.audit_events (id) DEFERRABLE INITIALLY DEFERRED,
 kind text NOT NULL CHECK (kind IN ('tenant','account')),
 subject_id uuid NOT NULL,
 action text NOT NULL CHECK (length(action)<=80),
 target_type text NOT NULL CHECK (length(target_type)<=40),
 target text NOT NULL CHECK (length(target)<=200),
 details jsonb NOT NULL CHECK (jsonb_typeof(details)='object'),
 created_at timestamptz NOT NULL,
 delivered_at timestamptz,
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
 available_at timestamptz NOT NULL,
 last_error_code text CHECK (length(last_error_code)<=60),
 PRIMARY KEY (audit_id,kind,subject_id)
);
CREATE INDEX trail_records_due ON platform.trail_records (available_at) WHERE delivered_at IS NULL;

-- What somebody else has to look at afterwards.
CREATE TABLE platform.reviews (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('protective_action','single_operator','emergency_access',
  'legal_delay','exception','recovery')),
 action text NOT NULL,
 audit_id uuid NOT NULL REFERENCES platform.audit_events (id) DEFERRABLE INITIALLY DEFERRED,
 approval_id uuid REFERENCES platform.approvals,
 target_type text NOT NULL,
 target text NOT NULL,
 tenant_id uuid REFERENCES control.tenants,
 -- Whose action it was. After a ceremony it is the person who gained by it.
 actor_id uuid REFERENCES platform.users,
 created_at timestamptz NOT NULL,
 reviewed_by uuid REFERENCES platform.users,
 reviewed_at timestamptz,
 result text CHECK (result IN ('in_order','follow_up')),
 note text CHECK (length(note)<=500),
 CHECK (reviewed_by<>actor_id),
 CHECK ((reviewed_at IS NULL)=(reviewed_by IS NULL)),
 CHECK ((reviewed_at IS NULL)=(result IS NULL)),
 CHECK ((reviewed_at IS NULL)=(note IS NULL))
);
CREATE INDEX reviews_open ON platform.reviews (id) WHERE reviewed_at IS NULL;
CREATE INDEX reviews_of_audit ON platform.reviews (audit_id);
CREATE TRIGGER final BEFORE UPDATE ON platform.reviews
 FOR EACH ROW WHEN (OLD.reviewed_at IS NOT NULL) EXECUTE FUNCTION platform.unchanged();

-- Ceremonies, grants and emergency access also become evidence. No evidence store exists on this side
-- yet, so they wait here, and the console says how many wait.
CREATE TABLE platform.evidence_submissions (
 audit_id uuid PRIMARY KEY REFERENCES platform.audit_events (id) DEFERRABLE INITIALLY DEFERRED,
 kind text NOT NULL CHECK (kind IN ('bootstrap','recovery','grant','emergency_access')),
 created_at timestamptz NOT NULL,
 submitted_at timestamptz
);
CREATE INDEX evidence_submissions_waiting ON platform.evidence_submissions (created_at)
 WHERE submitted_at IS NULL;

-- Every value a setting ever had. A rollback adds the former value as a new revision.
CREATE TABLE platform.setting_revisions (
 key text NOT NULL CHECK (key ~ '^[a-z_]+(\.[a-z_]+)*$' AND length(key)<=80),
 -- 1 is the built-in value and is not stored.
 revision integer NOT NULL CHECK (revision>1),
 value jsonb NOT NULL CHECK (jsonb_typeof(value) IN ('number','boolean','string')),
 action text NOT NULL CHECK (length(action)<=60),
 restored_from integer CHECK (restored_from BETWEEN 1 AND revision-1),
 changed_by uuid NOT NULL REFERENCES platform.users,
 approved_by uuid REFERENCES platform.users,
 approval_id uuid REFERENCES platform.approvals,
 reason text NOT NULL CHECK (length(reason) BETWEEN 12 AND 500),
 changed_at timestamptz NOT NULL,
 PRIMARY KEY (key,revision)
);
CREATE TRIGGER final BEFORE UPDATE OR DELETE ON platform.setting_revisions
 FOR EACH ROW EXECUTE FUNCTION platform.unchanged();

-- The periods that only the owner of the platform decides: how long somebody who acts alone waits, how
-- long a recovery waits, and how long an emergency access lasts at most. They come with the deployment
-- and cannot be changed here. A process writes down what it was given before anything relies on it, so it
-- is known which period counted when. No minutes: the value was taken away, and what needs it is refused.
-- The type holds any period there could be. It says nothing about which one is right.
CREATE TABLE platform.owner_decisions (
 key text NOT NULL CHECK (key IN ('cooling_off','emergency_access','recovery_wait')),
 revision integer NOT NULL CHECK (revision>0),
 minutes smallint CHECK (minutes>0),
 adopted_at timestamptz NOT NULL,
 audit_id uuid NOT NULL REFERENCES platform.audit_events (id) DEFERRABLE INITIALLY DEFERRED,
 PRIMARY KEY (key,revision),
 CHECK (revision>1 OR minutes IS NOT NULL)
);
CREATE TRIGGER final BEFORE UPDATE OR DELETE ON platform.owner_decisions
 FOR EACH ROW EXECUTE FUNCTION platform.unchanged();

CREATE TABLE platform.idempotency_keys (
 scope_key text NOT NULL,
 idem_key text NOT NULL CHECK (length(idem_key) BETWEEN 16 AND 128),
 request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
 response_status integer NOT NULL,
 response_body jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY (scope_key,idem_key)
);
CREATE INDEX staff_replay_expiry ON platform.idempotency_keys (expires_at);

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['users','auth_sessions','web_sessions','approvals','role_grants',
  'single_operator_ends','audit_events','trail_records','reviews','evidence_submissions',
  'setting_revisions','owner_decisions','idempotency_keys'] LOOP
   EXECUTE format('ALTER TABLE platform.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE platform.%I FORCE ROW LEVEL SECURITY',tbl);
 END LOOP;
 -- The administration process sees whole tables. What it may do with them is in the grants below.
 FOREACH tbl IN ARRAY ARRAY['users','auth_sessions','web_sessions','approvals','single_operator_ends',
  'audit_events','trail_records','reviews','evidence_submissions','setting_revisions',
  'idempotency_keys'] LOOP
   EXECUTE format('CREATE POLICY administration ON platform.%I TO af_admin USING (true) WITH CHECK (true)',tbl);
 END LOOP;
END $$;
CREATE POLICY reading ON platform.role_grants FOR SELECT TO af_admin USING (true);
CREATE POLICY ending ON platform.role_grants FOR UPDATE TO af_admin USING (true) WITH CHECK (true);
-- The two exceptions are out of reach for the application.
CREATE POLICY granting ON platform.role_grants FOR INSERT TO af_admin WITH CHECK (origin='api');
-- How long a recovery waits is known to the command that starts one, which writes it down itself.
CREATE POLICY reading ON platform.owner_decisions FOR SELECT TO af_admin USING (true);
CREATE POLICY adopting ON platform.owner_decisions FOR INSERT TO af_admin
 WITH CHECK (key IN ('cooling_off','emergency_access'));
GRANT SELECT,INSERT ON platform.users,platform.auth_sessions,platform.web_sessions,platform.approvals,
 platform.role_grants,platform.single_operator_ends,platform.audit_events,platform.trail_records,
 platform.reviews,platform.evidence_submissions,platform.setting_revisions,platform.owner_decisions,
 platform.idempotency_keys TO af_admin;
GRANT DELETE ON platform.idempotency_keys TO af_admin;
GRANT UPDATE (email,email_verified,name,status,revision,first_signed_in_at,last_signed_in_at,sessions_from,
 updated_at) ON platform.users TO af_admin;
GRANT UPDATE (clients,device,mfa_at,auth_time,last_seen_at,not_before,revoked_at,revoke_reason)
 ON platform.auth_sessions TO af_admin;
GRANT UPDATE (tokens,access_expires_at,auth_time,mfa_at,acr,idle_seconds,last_used_at,expires_at,
 refreshing_until,ended_at,end_reason) ON platform.web_sessions TO af_admin;
GRANT UPDATE (state,mode,cooling_off_until,decided_by,decided_role,decided_at,decision_reason,closed_at,
 close_reason,executed_at) ON platform.approvals TO af_admin;
GRANT UPDATE (revoked_at,revoked_by,revoke_reason) ON platform.role_grants TO af_admin;
GRANT UPDATE (reviewed_by,reviewed_at,result,note) ON platform.reviews TO af_admin;

-- The relay process carries records to the customers' trails and removes what has run out.
CREATE POLICY delivering ON platform.trail_records FOR SELECT TO af_relay USING (true);
CREATE POLICY delivered ON platform.trail_records FOR UPDATE TO af_relay USING (true) WITH CHECK (true);
-- A read of support of which the customer may not know yet reaches them later, like the rest.
CREATE POLICY postponing ON platform.trail_records FOR INSERT TO af_relay
 WITH CHECK (kind='tenant' AND action='support.read');
GRANT SELECT,INSERT,UPDATE (delivered_at,attempts,available_at,last_error_code)
 ON platform.trail_records TO af_relay;
CREATE POLICY delivery ON platform.audit_events TO af_relay USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON platform.audit_events TO af_relay;
CREATE POLICY purge ON platform.idempotency_keys TO af_relay USING (expires_at<=now());
GRANT SELECT (scope_key,idem_key,expires_at),DELETE ON platform.idempotency_keys TO af_relay;
CREATE POLICY purge ON platform.web_sessions TO af_relay
 USING (least(ended_at,expires_at)<now()-interval '7 days');
GRANT SELECT (id,ended_at,expires_at),DELETE ON platform.web_sessions TO af_relay;
CREATE POLICY purge ON platform.auth_sessions TO af_relay
 USING (last_seen_at<now()-interval '30 days');
GRANT SELECT (id,first_seen_at,last_seen_at),DELETE ON platform.auth_sessions TO af_relay;

COMMENT ON SCHEMA platform IS 'Administration of the platform. The customer API has no right here.';
COMMENT ON TABLE platform.users IS 'C3. Names and addresses of staff.';
COMMENT ON TABLE platform.auth_sessions IS 'C3. When a member of staff signed in and with which kind of device.';
COMMENT ON COLUMN platform.auth_sessions.sid_hash IS 'C4, hash. The ID of the session at the identity provider.';
COMMENT ON TABLE platform.web_sessions IS 'C3. Browser sessions of staff, with their times and second factor.';
COMMENT ON COLUMN platform.web_sessions.token_hash IS 'C4, hash. The value in the browser''s cookie.';
COMMENT ON COLUMN platform.web_sessions.tokens IS 'C4, encrypted. The tokens of the identity provider.';
COMMENT ON TABLE platform.approvals IS 'C3. What was asked for, by whom, why, and what was decided.';
COMMENT ON TABLE platform.role_grants IS 'C3. Who has or had which platform role, from whom and why.';
COMMENT ON TABLE platform.single_operator_ends IS 'C1. For which actions one person can no longer decide alone.';
COMMENT ON TABLE platform.audit_events IS 'C3. The audit trail of the platform.';
COMMENT ON TABLE platform.trail_records IS 'C3. Records on their way to the trail of a tenant or a person.';
COMMENT ON TABLE platform.reviews IS 'C3. Actions that somebody else has to look at afterwards.';
COMMENT ON TABLE platform.evidence_submissions IS 'C2. Records that are to become evidence.';
COMMENT ON TABLE platform.setting_revisions IS 'C3. The platform''s settings, every value they had, and who changed them.';
COMMENT ON TABLE platform.owner_decisions IS 'C2. The periods that the owner of the platform decided on, and since when each counts.';
COMMENT ON TABLE platform.idempotency_keys IS 'C3. Answers kept for a repeated request, without values that are shown only once.';
