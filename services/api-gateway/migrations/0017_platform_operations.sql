-- What the administration works with besides its own staff: the directory of customers, settings,
-- notices, work at the identity provider, anchors of the audit trail, exports and data requests.
-- One constraint is replaced and two small partial indexes are built on existing tables, each under a
-- short lock. Everything else is new. Forward fix: later migration.

-- The directory (row 2 of the matrix). Column by column, so that a column added later is not readable
-- until somebody decides that it is. There is no right at all on projects, teams, environments,
-- service identities, invitations, settings, cases, evidence or the customers' audit trails.
GRANT SELECT (id,slug,display_name,status,created_at,updated_at),UPDATE (status,updated_at)
 ON control.tenants TO af_admin;
GRANT SELECT (id,tenant_id,slug,name,status,created_at) ON control.organizations TO af_admin;
GRANT SELECT (tenant_id,organization_id,principal_id,role,scope_type,since,valid_until,revoked_at)
 ON control.role_grants TO af_admin;
-- Nothing that began before this moment counts any more, also a session that nobody here has seen. The
-- customer API reads it at every request and cannot change it.
ALTER TABLE control.users ADD COLUMN sessions_from timestamptz;
GRANT SELECT (id,email,email_verified,name,display_name,time_zone,status,revision,created_at,updated_at),
 UPDATE (status,revision,sessions_from,updated_at) ON control.users TO af_admin;
GRANT SELECT (id,user_id,client_id,first_seen_at,last_seen_at,revoked_at),
 UPDATE (revoked_at,revoke_reason) ON control.auth_sessions TO af_admin;
GRANT SELECT (id,user_id,session_id,ended_at),UPDATE (ended_at,end_reason,tokens,refreshing_until)
 ON control.web_sessions TO af_admin;
GRANT SELECT (tenant_id,plan_code,seat_limit,valid_until) ON control.tenant_entitlements TO af_admin;
GRANT SELECT (organization_id,tenant_id,ended_at) ON control.personal_workspaces TO af_admin;
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['tenants','organizations','users','auth_sessions','web_sessions',
  'tenant_entitlements','personal_workspaces'] LOOP
   EXECUTE format('CREATE POLICY administration ON control.%I TO af_admin USING (true) WITH CHECK (true)',tbl);
 END LOOP;
END $$;
-- Who belongs to an organization. Roles in projects and cases stay out of sight.
CREATE POLICY administration ON control.role_grants FOR SELECT TO af_admin
 USING (scope_type='organization');
CREATE INDEX organizations_by_name ON control.organizations (lower(name),id);

-- An administration that ends sessions or suspends somebody announces it like the customer API does.
GRANT SELECT,INSERT,UPDATE (last) ON control.event_sequences TO af_admin;
GRANT INSERT ON control.outbox_events TO af_admin;
CREATE POLICY administration ON control.event_sequences TO af_admin
 USING (subject LIKE 'tnt\_%' OR subject LIKE 'usr\_%')
 WITH CHECK (subject LIKE 'tnt\_%' OR subject LIKE 'usr\_%');
CREATE POLICY administration ON control.outbox_events FOR INSERT TO af_admin
 WITH CHECK (event->>'event_type' IN ('tenant.suspended','tenant.reinstated','session.revoked'));

-- The email queue is shared. A message now goes to a customer or to a member of staff. Only news of a
-- recovery also goes to somebody who is neither: a contact whom the owner of the platform registered.
ALTER TABLE control.mail_messages ADD COLUMN staff_id uuid REFERENCES platform.users;
ALTER TABLE control.mail_messages DROP CONSTRAINT mail_messages_check2;
ALTER TABLE control.mail_messages ADD CONSTRAINT mail_somebody CHECK
 (CASE WHEN staff_id IS NULL THEN tenant_id IS NOT NULL OR user_id IS NOT NULL OR template='staff.recovery'
  ELSE tenant_id IS NULL AND user_id IS NULL END);
GRANT INSERT,SELECT (id,template,tenant_id,user_id,staff_id,recipient_hash,dedupe_key,status,created_at,
 finished_at),UPDATE (status,payload,finished_at) ON control.mail_messages TO af_admin;
-- Only the messages that the administration sends, and whatever counts towards the limit of an address.
CREATE FUNCTION control.from_administration(template text) RETURNS boolean LANGUAGE sql IMMUTABLE
 AS $$ SELECT template ~ '^(staff|approval|access)\.' OR template IN ('organization.suspended',
  'organization.reinstated','account.security_intervention','member.security_intervention') $$;
REVOKE EXECUTE ON FUNCTION control.from_administration(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.from_administration(text) TO af_app,af_admin,af_relay;
GRANT EXECUTE ON FUNCTION control.handle() TO af_admin;
CREATE POLICY administration ON control.mail_messages TO af_admin
 USING (control.from_administration(template)) WITH CHECK (control.from_administration(template));
CREATE POLICY counted_by_administration ON control.mail_messages FOR SELECT TO af_admin
 USING (encode(recipient_hash,'hex')=control.handle());
-- The customer API sends one of them: it tells an organization that support access began or ended when
-- its own members decided so.
CREATE POLICY customers_only ON control.mail_messages AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (staff_id IS NULL AND
  (template='access.privileged' OR NOT control.from_administration(template)));

-- What the platform did appears in the trail of whom it concerned. The relay process writes it there
-- and can write nothing else. The unique index makes a second delivery harmless.
ALTER TABLE control.audit_events DROP CONSTRAINT audit_events_actor_type_check;
ALTER TABLE control.audit_events ADD CONSTRAINT audit_events_actor_type_check
 CHECK (actor_type IN ('user','service','system','platform'));
CREATE UNIQUE INDEX one_platform_record ON control.audit_events (tenant_id,(details->>'platform_record'))
 WHERE actor_type='platform';
CREATE UNIQUE INDEX one_platform_record_of_person
 ON control.account_events (user_id,(details->>'platform_record')) WHERE details ? 'platform_record';
GRANT EXECUTE ON FUNCTION control.scope(),control.actor() TO af_relay;
GRANT SELECT (tenant_id,seq,entry_hash,actor_type,details),INSERT ON control.audit_events TO af_relay;
CREATE POLICY platform_reading ON control.audit_events FOR SELECT TO af_relay
 USING (tenant_id=control.scope());
CREATE POLICY platform_records ON control.audit_events FOR INSERT TO af_relay
 WITH CHECK (tenant_id=control.scope() AND actor_type='platform');
GRANT SELECT (user_id,seq,entry_hash,details),INSERT ON control.account_events TO af_relay;
CREATE POLICY platform_reading ON control.account_events FOR SELECT TO af_relay
 USING (user_id=control.actor());
CREATE POLICY platform_records ON control.account_events FOR INSERT TO af_relay
 WITH CHECK (user_id=control.actor() AND details ? 'platform_record');
CREATE POLICY no_platform_records ON control.audit_events AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (actor_type IS DISTINCT FROM 'platform' OR action='support.read');

-- The settings that the customer API reads, as they are now. Their history is in
-- platform.setting_revisions. A key without a row has its built-in value.
CREATE TABLE control.platform_settings (
 key text PRIMARY KEY CHECK (length(key)<=80),
 revision integer NOT NULL CHECK (revision>1),
 value jsonb NOT NULL CHECK (jsonb_typeof(value) IN ('number','boolean','string')),
 updated_at timestamptz NOT NULL
);
GRANT SELECT ON control.platform_settings TO af_app,af_relay;
GRANT SELECT,INSERT,UPDATE (revision,value,updated_at) ON control.platform_settings TO af_admin;
-- What customers are told. Who published it stands in the platform's trail, not here.
CREATE TABLE control.notices (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('announcement','maintenance','incident')),
 title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
 message text NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
 starts_at timestamptz NOT NULL,
 ends_at timestamptz CHECK (ends_at>starts_at),
 withdrawn_at timestamptz,
 created_at timestamptz NOT NULL
);
CREATE INDEX notices_shown ON control.notices (starts_at) WHERE withdrawn_at IS NULL;
GRANT SELECT ON control.notices TO af_app;
GRANT SELECT,INSERT,UPDATE (withdrawn_at) ON control.notices TO af_admin;

-- Work at the identity provider. The administration process has no credential for it: it writes down
-- what was decided, and the relay process does it with a client of its own.
CREATE TABLE platform.provider_jobs (
 id uuid PRIMARY KEY,
 realm text NOT NULL CHECK (realm IN ('staff','customers')),
 -- set_up: a link with which somebody chooses a password and registers a passkey.
 kind text NOT NULL CHECK (kind IN ('create','enable','disable','end_sessions','reset_factors','set_up',
  'remove_factor','read_factors')),
 subject_id uuid NOT NULL,
 -- Never an address, a link or a secret.
 parameters jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(parameters)='object'),
 approval_id uuid REFERENCES platform.approvals,
 correlation_id text NOT NULL CHECK (length(correlation_id)<=80),
 created_at timestamptz NOT NULL,
 available_at timestamptz NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','done','failed')),
 finished_at timestamptz,
 last_error_code text CHECK (length(last_error_code)<=60),
 CHECK ((state='queued')=(finished_at IS NULL))
);
CREATE INDEX provider_jobs_due ON platform.provider_jobs (available_at,id) WHERE state='queued';
CREATE INDEX provider_jobs_waiting ON platform.provider_jobs (subject_id,id) WHERE state='queued';
CREATE INDEX provider_jobs_of ON platform.provider_jobs (subject_id,id);
CREATE INDEX provider_jobs_by_approval ON platform.provider_jobs (approval_id) WHERE approval_id IS NOT NULL;
CREATE INDEX provider_jobs_finished ON platform.provider_jobs (finished_at) WHERE finished_at IS NOT NULL;
-- The second factors of staff as the identity provider reports them. It owns them; this is a copy.
CREATE TABLE platform.authenticators (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES platform.users,
 provider_ref text NOT NULL CHECK (length(provider_ref) BETWEEN 1 AND 64),
 kind text NOT NULL CHECK (kind IN ('passkey','authenticator_app')),
 label text CHECK (length(label)<=100),
 added_at timestamptz NOT NULL,
 seen_at timestamptz NOT NULL,
 removal_asked_at timestamptz,
 removed_at timestamptz,
 UNIQUE (user_id,provider_ref)
);

-- The heads of the audit chain that were written outside of this database.
CREATE TABLE platform.audit_anchors (
 seq bigint PRIMARY KEY CHECK (seq>0),
 entry_hash bytea NOT NULL CHECK (octet_length(entry_hash)=32),
 anchored_at timestamptz NOT NULL
);
-- What does not fit together: an entry that was changed, a record that never arrived, a factor nobody
-- asked for. It stays open until the check finds it in order again or somebody has looked at it.
CREATE TABLE platform.findings (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('chain_broken','anchor_differs','anchor_overdue','record_missing',
  'record_overdue','factor_unknown','provider_work_failed')),
 target text NOT NULL CHECK (length(target)<=200),
 found_at timestamptz NOT NULL,
 resolved_at timestamptz,
 details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details)='object')
);
CREATE UNIQUE INDEX one_open_finding ON platform.findings (kind,target) WHERE resolved_at IS NULL;
CREATE INDEX findings_of ON platform.findings (kind,target);

-- An approved export. The file is made when it is fetched, from the trail as it is then.
CREATE TABLE platform.audit_exports (
 id uuid PRIMARY KEY,
 approval_id uuid NOT NULL UNIQUE REFERENCES platform.approvals,
 first_seq bigint NOT NULL CHECK (first_seq>0),
 last_seq bigint NOT NULL CHECK (last_seq>=first_seq AND last_seq-first_seq<10000),
 with_reasons boolean NOT NULL,
 requested_by uuid NOT NULL REFERENCES platform.users,
 approved_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL
);
-- Requests of customers to receive or to delete their data (FR-ADM-015).
CREATE TABLE platform.data_requests (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('export','deletion')),
 tenant_id uuid REFERENCES control.tenants,
 user_id uuid REFERENCES control.users,
 -- accepted: decided and waiting for the service that carries it out. blocked: nothing may happen yet.
 state text NOT NULL CHECK (state IN ('accepted','blocked')),
 blocked_by text CHECK (blocked_by IN ('legal_hold','legal_hold_unchecked')),
 approval_id uuid NOT NULL UNIQUE REFERENCES platform.approvals,
 requested_by uuid NOT NULL REFERENCES platform.users,
 created_at timestamptz NOT NULL,
 CHECK ((tenant_id IS NULL)<>(user_id IS NULL)),
 CHECK ((state='blocked')=(blocked_by IS NOT NULL))
);

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['provider_jobs','authenticators','audit_anchors','findings','audit_exports',
  'data_requests'] LOOP
   EXECUTE format('ALTER TABLE platform.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE platform.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY administration ON platform.%I TO af_admin USING (true) WITH CHECK (true)',tbl);
 END LOOP;
END $$;
GRANT SELECT,INSERT ON platform.provider_jobs,platform.audit_exports,platform.data_requests TO af_admin;
GRANT SELECT,UPDATE (removal_asked_at) ON platform.authenticators TO af_admin;
GRANT SELECT ON platform.audit_anchors TO af_admin;
GRANT SELECT,UPDATE (resolved_at) ON platform.findings TO af_admin;

-- The relay process: it works at the identity provider, copies records, writes anchors and compares.
CREATE POLICY working ON platform.provider_jobs FOR SELECT TO af_relay USING (true);
CREATE POLICY finishing ON platform.provider_jobs FOR UPDATE TO af_relay USING (true) WITH CHECK (true);
CREATE POLICY asking ON platform.provider_jobs FOR INSERT TO af_relay
 WITH CHECK (realm='staff' AND kind IN ('set_up','read_factors'));
CREATE POLICY purge ON platform.provider_jobs FOR DELETE TO af_relay
 USING (state='done' AND finished_at<now()-interval '30 days');
GRANT SELECT,INSERT,DELETE,UPDATE (attempts,available_at,state,finished_at,last_error_code)
 ON platform.provider_jobs TO af_relay;
CREATE POLICY mirror ON platform.authenticators TO af_relay USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE (label,seen_at,removal_asked_at,removed_at) ON platform.authenticators TO af_relay;
CREATE POLICY anchoring ON platform.audit_anchors TO af_relay USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON platform.audit_anchors TO af_relay;
CREATE POLICY comparing ON platform.findings TO af_relay USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE (resolved_at,details) ON platform.findings TO af_relay;
-- Whom the work concerns, and whether the decision behind it still stands.
CREATE POLICY working ON platform.users TO af_relay USING (true) WITH CHECK (true);
GRANT SELECT (id,issuer,subject,email,email_verified,name,display_name,time_zone,status,factors_asked_at),
 UPDATE (subject,factors_asked_at,updated_at) ON platform.users TO af_relay;
CREATE POLICY working ON platform.approvals TO af_relay USING (true)
 WITH CHECK (state='executed');
GRANT SELECT (id,state,kind,target),UPDATE (state,executed_at,closed_at) ON platform.approvals TO af_relay;
CREATE POLICY working ON control.users FOR SELECT TO af_relay USING (EXISTS (
 SELECT 1 FROM platform.provider_jobs j
 WHERE j.subject_id=users.id AND j.realm='customers' AND j.state='queued'));
GRANT SELECT (id,issuer,subject,status) ON control.users TO af_relay;
GRANT INSERT ON control.mail_messages TO af_relay;
CREATE POLICY telling_staff ON control.mail_messages FOR INSERT TO af_relay
 WITH CHECK (staff_id IS NOT NULL AND template='staff.authenticator_changed');

COMMENT ON TABLE control.platform_settings IS 'C1. Limits and switches of the whole platform.';
COMMENT ON TABLE control.notices IS 'C1. Announcements to customers.';
COMMENT ON TABLE platform.provider_jobs IS 'C3. Work at the identity provider about one person.';
COMMENT ON TABLE platform.authenticators IS 'C3. Which second factors a member of staff has, without any key.';
COMMENT ON TABLE platform.audit_anchors IS 'C2. Heads of the audit chain that were written outside.';
COMMENT ON TABLE platform.findings IS 'C2. What the checks of the trails and accounts found.';
COMMENT ON TABLE platform.audit_exports IS 'C3. Approved exports of the audit trail, without their content.';
COMMENT ON TABLE platform.data_requests IS 'C3. Requests of customers about their own data.';
