-- The two ways to a platform role that need no other member of staff (FR-ADM-010, FR-ADM-011). Both are
-- commands for somebody with access to the deployment, which means the owner's database password. No
-- process that answers requests has it. New tables only. Forward fix: later migration.
CREATE TABLE platform.bootstrap_tokens (
 id uuid PRIMARY KEY,
 token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash)=32),
 -- What the ceremony declared: an owner, and the roles that a sole founder needs to start.
 roles text[] NOT NULL CHECK ('platform_owner'=ANY(roles) AND cardinality(roles)<=9),
 reason text NOT NULL CHECK (length(reason) BETWEEN 12 AND 500),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK (expires_at>created_at),
 redeemed_at timestamptz,
 redeemed_by uuid REFERENCES platform.users,
 CHECK ((redeemed_at IS NULL)=(redeemed_by IS NULL))
);
CREATE TABLE platform.recoveries (
 id uuid PRIMARY KEY,
 -- owner: this person becomes an owner. operations: this person becomes a super administrator for a
 -- limited time, because nobody else could propose an appointment. single_operator: this owner may
 -- decide alone again, until there are two. The outcome names the role; nobody can ask for another one.
 outcome text NOT NULL CHECK (outcome IN ('owner','operations','single_operator')),
 role text CHECK (role IS NOT DISTINCT FROM
  CASE outcome WHEN 'owner' THEN 'platform_owner' WHEN 'operations' THEN 'super_administrator' END),
 user_id uuid NOT NULL REFERENCES platform.users,
 -- An owner whose account is lost. It is suspended when the new owner is appointed, and not before.
 replaces uuid REFERENCES platform.users,
 -- Digest of the signed request. The same request counts once.
 request_hash bytea NOT NULL UNIQUE CHECK (octet_length(request_hash)=32),
 -- Which key signed it, as a fingerprint of its public half.
 anchor text NOT NULL CHECK (length(anchor)<=80),
 reason text NOT NULL CHECK (length(reason) BETWEEN 12 AND 500),
 requested_at timestamptz NOT NULL,
 -- Not before this moment, and not for ever after it.
 effective_at timestamptz NOT NULL CHECK (effective_at>requested_at),
 lapses_at timestamptz NOT NULL CHECK (lapses_at>effective_at),
 cancelled_at timestamptz,
 -- The owner who stopped it. Nobody: somebody with access to the deployment did, by command.
 cancelled_by uuid REFERENCES platform.users,
 -- Nobody came in time. The command writes it down when it is asked for the next recovery.
 lapsed_at timestamptz CHECK (lapsed_at>=lapses_at),
 completed_at timestamptz,
 grant_id uuid REFERENCES platform.role_grants,
 CHECK (replaces IS NULL OR (outcome='owner' AND replaces<>user_id)),
 CHECK (cancelled_by IS NULL OR cancelled_at IS NOT NULL),
 CHECK (num_nonnulls(cancelled_at,lapsed_at,completed_at)<=1),
 CHECK (completed_at IS NULL OR completed_at>=effective_at),
 CHECK ((role IS NOT NULL AND completed_at IS NOT NULL)=(grant_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_recovery_at_a_time ON platform.recoveries ((true))
 WHERE cancelled_at IS NULL AND lapsed_at IS NULL AND completed_at IS NULL;
ALTER TABLE platform.single_operator_ends ADD FOREIGN KEY (recovery_id) REFERENCES platform.recoveries;

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['bootstrap_tokens','recoveries'] LOOP
   EXECUTE format('ALTER TABLE platform.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE platform.%I FORCE ROW LEVEL SECURITY',tbl);
 END LOOP;
 -- The commands work as the owner of the tables, whom their policies hold as well.
 FOREACH tbl IN ARRAY ARRAY['bootstrap_tokens','recoveries','users','approvals','single_operator_ends',
  'audit_events','reviews','evidence_submissions','provider_jobs'] LOOP
   EXECUTE format('CREATE POLICY ceremony ON platform.%I TO af_owner USING (true) WITH CHECK (true)',tbl);
 END LOOP;
END $$;
CREATE POLICY ceremony ON platform.role_grants FOR SELECT TO af_owner USING (true);
CREATE POLICY ceremony ON platform.setting_revisions FOR SELECT TO af_owner USING (true);
CREATE POLICY ceremony ON platform.owner_decisions FOR SELECT TO af_owner USING (true);
CREATE POLICY adopting_wait ON platform.owner_decisions FOR INSERT TO af_owner
 WITH CHECK (key='recovery_wait');
-- A command never writes a role that looks like a decision of the staff, and a recovery gives one of two
-- roles: an owner's, or a super administrator's with an end.
CREATE POLICY exception ON platform.role_grants FOR INSERT TO af_owner
 WITH CHECK (origin='bootstrap' OR (origin='recovery' AND
  (role='platform_owner' OR (role='super_administrator' AND expires_at IS NOT NULL))));
-- It takes no role away. One that has run out is closed before the same person gets it again.
CREATE POLICY closing ON platform.role_grants FOR UPDATE TO af_owner
 USING (revoked_at IS NULL AND expires_at<=now()) WITH CHECK (revoke_reason='expired' AND revoked_by IS NULL);
-- Whoever gains a role signs in again, and whoever is replaced loses what they had open.
CREATE POLICY ceremony ON platform.auth_sessions FOR SELECT TO af_owner USING (true);
CREATE POLICY ending ON platform.auth_sessions FOR UPDATE TO af_owner
 USING (revoked_at IS NULL) WITH CHECK (revoked_at IS NOT NULL);
CREATE POLICY ceremony ON platform.web_sessions FOR SELECT TO af_owner USING (true);
CREATE POLICY ending ON platform.web_sessions FOR UPDATE TO af_owner
 USING (ended_at IS NULL) WITH CHECK (ended_at IS NOT NULL);
CREATE POLICY ceremony ON control.support_grants FOR UPDATE TO af_owner
 USING (state IN ('requested','active')) WITH CHECK (state IN ('withdrawn','ended'));
CREATE POLICY ceremony ON platform.trail_records FOR INSERT TO af_owner
 WITH CHECK (kind='tenant' AND action IN ('support.access_withdrawn','support.access_ended'));
CREATE POLICY ceremony ON control.mail_messages FOR INSERT TO af_owner WITH CHECK (tenant_id IS NULL
 AND user_id IS NULL AND control.from_administration(template)
 AND (staff_id IS NOT NULL OR template='staff.recovery'));
-- The administration shows a recovery under way, and an owner can stop it. It cannot start one.
CREATE POLICY administration ON platform.recoveries FOR SELECT TO af_admin USING (true);
CREATE POLICY stopping ON platform.recoveries FOR UPDATE TO af_admin
 USING (cancelled_at IS NULL AND lapsed_at IS NULL AND completed_at IS NULL)
 WITH CHECK (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL);
GRANT SELECT (id,outcome,role,user_id,replaces,anchor,reason,requested_at,effective_at,lapses_at,cancelled_at,
  cancelled_by,lapsed_at,completed_at),UPDATE (cancelled_at,cancelled_by) ON platform.recoveries TO af_admin;
COMMENT ON TABLE platform.bootstrap_tokens IS 'C3. Attempts to appoint the first owner.';
COMMENT ON COLUMN platform.bootstrap_tokens.token_hash IS 'C4, hash. The token of the ceremony.';
COMMENT ON TABLE platform.recoveries IS
 'C3. Attempts to restore an owner, the operational administration or the single-operator mode.';
