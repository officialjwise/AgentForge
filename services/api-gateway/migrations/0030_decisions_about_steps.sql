-- Whether a step of the runtime may happen: programs that ask, active rules, the record that a person asked,
-- questions with their answers, decisions and permissions (ADR-0061, ADR-0062). A schema of its own, for a
-- process of its own. Nothing asks it yet.
-- Nine older tables get row policies for the new role, so everybody waits for them meanwhile: tenants,
-- organizations, projects, project_environments, users, auth_sessions, role_grants, personal_workspaces and
-- audit_events. No row and no column of them changes, no older policy either. If one of them is in use for
-- longer than a second, this file gives up and changes nothing. Forward fix: later migration.
SET LOCAL lock_timeout='1s';
CREATE SCHEMA policy;
GRANT USAGE ON SCHEMA policy TO af_policy,af_app;
GRANT USAGE ON SCHEMA control TO af_policy;
GRANT EXECUTE ON FUNCTION control.scope(),control.actor(),control.handle() TO af_policy;
GRANT SELECT ON control.migrations TO af_policy;

-- Only somebody with access to the deployment adds a program or ends it.
CREATE TABLE policy.programs (
 id text PRIMARY KEY CHECK (id ~ '^svc_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
 name text NOT NULL UNIQUE CHECK (name ~ '^[a-z][a-z0-9-]{1,62}$'),
 -- Ed25519, 32 bytes, base64url. The program keeps the other half.
 public_key text NOT NULL UNIQUE CHECK (public_key ~ '^[A-Za-z0-9_-]{43}$'),
 -- What it can ask about. Everything else does not exist for it.
 actions text[] NOT NULL CHECK (cardinality(actions)>0 AND actions <@
  ARRAY['run.create','run.resume','run.settle','workspace.create','folder.open']),
 -- Whether it may ask in its own name, for nobody. The runtime broker may not.
 for_itself boolean NOT NULL DEFAULT false,
 added_at timestamptz NOT NULL DEFAULT now(),
 ended_at timestamptz
);
COMMENT ON TABLE policy.programs IS 'C2. Programs that may ask, with their public keys.';
-- A version never changes, and its hash is that of its text.
CREATE TABLE policy.rule_versions (
 id uuid PRIMARY KEY,
 -- Null: the rules of the platform.
 tenant_id uuid REFERENCES control.tenants,
 bundle_id text NOT NULL CHECK (length(bundle_id) BETWEEN 1 AND 100),
 version integer NOT NULL CHECK (version>0),
 hash text NOT NULL,
 -- The canonical text (RFC 8785).
 bundle text NOT NULL CHECK (octet_length(bundle)<=1048576),
 added_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE NULLS NOT DISTINCT (tenant_id,bundle_id,version),
 CHECK (hash='sha256:'||encode(sha256(convert_to(bundle,'UTF8')),'hex'))
);
COMMENT ON TABLE policy.rule_versions IS 'C2. Reviewed rules of the platform and of an organization.';
CREATE TABLE policy.active_rules (
 tenant_id uuid REFERENCES control.tenants,
 rule_id uuid NOT NULL REFERENCES policy.rule_versions,
 activated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE NULLS NOT DISTINCT (tenant_id)
);
COMMENT ON TABLE policy.active_rules IS 'C2. Which version of the rules counts now.';
-- A person asked for one step (asked.v1). The customer API writes it. The database sets both times.
CREATE TABLE policy.asked (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 user_id uuid NOT NULL REFERENCES control.users,
 -- No foreign key for these two: an environment can be deleted, and so are old sessions. The record is worth
 -- nothing then.
 environment_id uuid,
 session_id uuid NOT NULL,
 session_ref text NOT NULL CHECK (session_ref ~ '^[A-Za-z0-9_-]{43}$'),
 mfa_fresh boolean NOT NULL,
 asked_hash text NOT NULL CHECK (asked_hash ~ '^sha256:[0-9a-f]{64}$'),
 asked_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '300 seconds',
 -- The first run and attempt that ask with it, or the first question if the step has none.
 taken_by text CHECK (length(taken_by) BETWEEN 1 AND 100),
 used_at timestamptz,
 UNIQUE (tenant_id,id),
 CHECK (expires_at=asked_at+interval '300 seconds'),
 CHECK (used_at IS NULL OR taken_by IS NOT NULL)
);
COMMENT ON TABLE policy.asked IS 'C3. Who asked for which step, when, and in which session.';
-- Which organization and project a run, a workspace or a backend belongs to, by the first question about it.
-- The records of the runtime are in another database.
CREATE TABLE policy.things (
 id text PRIMARY KEY CHECK (id ~ '^(run|att|wsp|bke)_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 project_id uuid,
 -- For an attempt: its run.
 part_of text REFERENCES policy.things,
 seen_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((id LIKE 'att_%')=(part_of IS NOT NULL)),
 CHECK ((id LIKE 'bke_%')=(project_id IS NULL)),
 FOREIGN KEY (tenant_id,project_id) REFERENCES control.projects (tenant_id,id)
);
COMMENT ON TABLE policy.things IS 'C2. Runs, attempts, workspaces and backends that questions have named.';
-- Each question once, with its answer. Its content is not kept, only the hash of the whole question.
CREATE TABLE policy.questions (
 id text PRIMARY KEY CHECK (id ~ '^qst_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 program_id text NOT NULL REFERENCES policy.programs,
 question_hash text NOT NULL CHECK (question_hash ~ '^sha256:[0-9a-f]{64}$'),
 ask text NOT NULL CHECK (ask IN ('may_this_be','now')),
 action text NOT NULL CHECK (length(action)<=60),
 outcome text NOT NULL
  CHECK (outcome IN ('allowed','needs_approval','denied','refused','permission')),
 code text CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
 answer jsonb NOT NULL,
 answered_at timestamptz NOT NULL,
 UNIQUE (tenant_id,id),
 CHECK ((outcome='refused')=(code IS NOT NULL)),
 CHECK (ask='now' OR outcome<>'permission'),
 CHECK (ask='may_this_be' OR outcome NOT IN ('allowed','needs_approval'))
);
COMMENT ON TABLE policy.questions IS 'C3. What a program asked, and what it was told.';
CREATE TABLE policy.decisions (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 question_id text NOT NULL UNIQUE,
 call_hash text NOT NULL CHECK (call_hash ~ '^sha256:[0-9a-f]{64}$'),
 effect text NOT NULL CHECK (effect IN ('allow','require_approval','deny')),
 -- What the engine said, with the hashes of the rules (decision.v1).
 decision jsonb NOT NULL,
 decided_at timestamptz NOT NULL,
 UNIQUE (tenant_id,id,question_id,call_hash,effect),
 FOREIGN KEY (tenant_id,question_id) REFERENCES policy.questions (tenant_id,id)
);
COMMENT ON TABLE policy.decisions IS 'C3. What the rules said about one call, and which rules they were.';
-- One question, one decision and one record that a person asked never give a second one.
CREATE TABLE policy.permissions (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 question_id text NOT NULL,
 decision_id uuid NOT NULL UNIQUE,
 -- Null: a program asked for itself.
 asked_id uuid UNIQUE,
 call_hash text NOT NULL,
 effect text NOT NULL DEFAULT 'allow' CHECK (effect='allow'),
 given_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 CHECK (expires_at>given_at AND expires_at<=given_at+interval '60 seconds'),
 -- A question has one decision, so this also names the question, and only once.
 CONSTRAINT permissions_decision_fkey FOREIGN KEY (tenant_id,decision_id,question_id,call_hash,effect)
  REFERENCES policy.decisions (tenant_id,id,question_id,call_hash,effect),
 FOREIGN KEY (tenant_id,asked_id) REFERENCES policy.asked (tenant_id,id)
);
COMMENT ON TABLE policy.permissions IS 'C3. Permissions for one step, once.';
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['programs','rule_versions','active_rules','asked','things','questions',
  'decisions','permissions'] LOOP
  EXECUTE format('ALTER TABLE policy.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE policy.%I FORCE ROW LEVEL SECURITY',tbl);
 END LOOP;
 -- Added and read by the role for programs, never changed and never deleted.
 FOREACH tbl IN ARRAY ARRAY['things','decisions','permissions'] LOOP
  EXECUTE format('CREATE POLICY scoped ON policy.%I TO af_policy USING (tenant_id=control.scope())
   WITH CHECK (tenant_id=control.scope())',tbl);
  EXECUTE format('GRANT SELECT,INSERT ON policy.%I TO af_policy',tbl);
 END LOOP;
 -- The commands of whoever runs the deployment.
 FOREACH tbl IN ARRAY ARRAY['programs','rule_versions','active_rules'] LOOP
  EXECUTE format('CREATE POLICY deployment ON policy.%I TO af_owner USING (true) WITH CHECK (true)',tbl);
 END LOOP;
END $$;
-- Programs belong to the platform and not to an organization, and the list holds no secret.
CREATE POLICY signing_in ON policy.programs FOR SELECT TO af_policy USING (true);
GRANT SELECT (id,public_key,actions,for_itself,ended_at) ON policy.programs TO af_policy;
CREATE POLICY counting ON policy.rule_versions FOR SELECT TO af_policy
 USING (tenant_id IS NULL OR tenant_id=control.scope());
CREATE POLICY counting ON policy.active_rules FOR SELECT TO af_policy
 USING (tenant_id IS NULL OR tenant_id=control.scope());
GRANT SELECT ON policy.rule_versions,policy.active_rules TO af_policy;
-- Also a question of another organization, by its ID, so that no ID is good for two questions.
CREATE POLICY scoped ON policy.questions TO af_policy
 USING (tenant_id=control.scope() OR id=control.handle()) WITH CHECK (tenant_id=control.scope());
GRANT SELECT,INSERT ON policy.questions TO af_policy;
-- A person writes it down for themselves, in a session of theirs that is alive. The API cannot set the times.
CREATE POLICY asking ON policy.asked FOR INSERT TO af_app WITH CHECK (
 tenant_id=control.scope() AND user_id=control.actor() AND taken_by IS NULL AND used_at IS NULL
 AND EXISTS (SELECT 1 FROM control.auth_sessions s
  WHERE s.id=session_id AND s.user_id=control.actor() AND s.revoked_at IS NULL));
GRANT INSERT (id,tenant_id,user_id,environment_id,session_id,session_ref,mfa_fresh,asked_hash)
 ON policy.asked TO af_app;
CREATE POLICY scoped ON policy.asked TO af_policy
 USING (tenant_id=control.scope()) WITH CHECK (tenant_id=control.scope());
GRANT SELECT,UPDATE (taken_by,used_at) ON policy.asked TO af_policy;
-- What has been taken stays with whoever took it, and what is used up stays used up.
CREATE FUNCTION policy.taken_once() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.used_at IS NOT NULL OR NEW.taken_by IS DISTINCT FROM coalesce(OLD.taken_by,NEW.taken_by) THEN
  RAISE EXCEPTION 'This record belongs to another step' USING ERRCODE='AF006';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER taken_once BEFORE UPDATE ON policy.asked
 FOR EACH ROW EXECUTE FUNCTION policy.taken_once();

-- What a decision depends on, for reading only and only for one organization and one person: no address, no
-- name, no token, no digest.
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['organizations','projects','project_environments','role_grants',
  'personal_workspaces'] LOOP
  EXECUTE format('CREATE POLICY judging ON control.%I FOR SELECT TO af_policy
   USING (tenant_id=control.scope())',tbl);
 END LOOP;
END $$;
CREATE POLICY judging ON control.tenants FOR SELECT TO af_policy USING (id=control.scope());
CREATE POLICY judging ON control.users FOR SELECT TO af_policy USING (id=control.actor());
CREATE POLICY judging ON control.auth_sessions FOR SELECT TO af_policy USING (user_id=control.actor());
GRANT SELECT (id,status) ON control.tenants TO af_policy;
GRANT SELECT (id,tenant_id,status) ON control.organizations TO af_policy;
GRANT SELECT (id,tenant_id,status) ON control.projects TO af_policy;
GRANT SELECT (id,tenant_id,project_id,class) ON control.project_environments TO af_policy;
GRANT SELECT (id,status,sessions_from) ON control.users TO af_policy;
GRANT SELECT (id,user_id,auth_time,not_before,revoked_at) ON control.auth_sessions TO af_policy;
GRANT SELECT (tenant_id,principal_id,role,scope_type,scope_id,valid_from,valid_until,revoked_at)
 ON control.role_grants TO af_policy;
GRANT SELECT (organization_id,tenant_id,ended_at) ON control.personal_workspaces TO af_policy;
-- It adds what it decided to the trail of the organization, in its own name and about nothing else.
CREATE POLICY judging ON control.audit_events FOR SELECT TO af_policy USING (tenant_id=control.scope());
CREATE POLICY decided ON control.audit_events FOR INSERT TO af_policy
 WITH CHECK (tenant_id=control.scope() AND actor_type='service' AND action LIKE 'policy.%');
GRANT SELECT (tenant_id,seq,entry_hash),INSERT ON control.audit_events TO af_policy;

-- Holds what a permission relies on until the transaction ends, in the order of exchange-v1.md, section 7.
-- PostgreSQL locks a row only for somebody who can change it, and the role for programs can change none of
-- these. So this function does it and does nothing else, with the rights of a role of its own: nobody signs in
-- as that role, it sees only the columns named below and only of one organization and one person, and no change
-- of it to any row is accepted. The rights of all other roles on these tables stay as they were.
CREATE FUNCTION policy.hold(project uuid,environment uuid,persons uuid[],session uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM 1 FROM control.tenants t WHERE t.id=control.scope() FOR SHARE;
 PERFORM 1 FROM control.organizations o WHERE o.tenant_id=control.scope() ORDER BY o.id FOR SHARE;
 PERFORM 1 FROM control.projects p WHERE p.tenant_id=control.scope() AND p.id=project FOR SHARE;
 PERFORM 1 FROM control.project_environments e
  WHERE e.tenant_id=control.scope() AND e.id=environment FOR SHARE;
 PERFORM 1 FROM control.users u WHERE u.id=ANY(persons) ORDER BY u.id FOR SHARE;
 PERFORM 1 FROM control.auth_sessions s WHERE s.id=session FOR SHARE;
 PERFORM 1 FROM control.role_grants g WHERE g.tenant_id=control.scope() AND g.principal_id=ANY(persons)
  AND g.revoked_at IS NULL AND (g.scope_type='organization' OR g.scope_id=project)
  ORDER BY g.id FOR SHARE;
 PERFORM 1 FROM policy.active_rules r WHERE r.tenant_id IS NULL OR r.tenant_id=control.scope()
  ORDER BY r.tenant_id NULLS FIRST FOR SHARE;
END $$;
REVOKE ALL ON FUNCTION policy.hold(uuid,uuid,uuid[],uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION policy.hold(uuid,uuid,uuid[],uuid) TO af_policy;
GRANT USAGE ON SCHEMA control,policy TO af_policy_hold;
GRANT EXECUTE ON FUNCTION control.scope(),control.actor() TO af_policy_hold;
-- The right to change one column is what a lock needs. The policies below refuse the change itself.
GRANT SELECT (id),UPDATE (id) ON control.tenants,control.users TO af_policy_hold;
GRANT SELECT (id,user_id),UPDATE (id) ON control.auth_sessions TO af_policy_hold;
GRANT SELECT (id,tenant_id),UPDATE (id)
 ON control.organizations,control.projects,control.project_environments TO af_policy_hold;
GRANT SELECT (id,tenant_id,principal_id,scope_type,scope_id,revoked_at),UPDATE (id)
 ON control.role_grants TO af_policy_hold;
GRANT SELECT (tenant_id),UPDATE (tenant_id) ON policy.active_rules TO af_policy_hold;
DO $$
DECLARE of_table record;
BEGIN
 FOR of_table IN SELECT * FROM (VALUES
  ('control.tenants','id=control.scope()'),
  ('control.organizations','tenant_id=control.scope()'),
  ('control.projects','tenant_id=control.scope()'),
  ('control.project_environments','tenant_id=control.scope()'),
  ('control.role_grants','tenant_id=control.scope()'),
  ('control.users','id=control.actor()'),
  ('control.auth_sessions','user_id=control.actor()'),
  ('policy.active_rules','tenant_id IS NULL OR tenant_id=control.scope()')) AS t(name,seen) LOOP
  EXECUTE format('CREATE POLICY held ON %s FOR SELECT TO af_policy_hold USING (%s)',
   of_table.name,of_table.seen);
  EXECUTE format('CREATE POLICY holding ON %s FOR UPDATE TO af_policy_hold USING (%s) WITH CHECK (false)',
   of_table.name,of_table.seen);
 END LOOP;
END $$;
-- A function can be given only to a role that may create one there. It may do so until the next line but one.
GRANT CREATE ON SCHEMA policy TO af_policy_hold;
ALTER FUNCTION policy.hold(uuid,uuid,uuid[],uuid) OWNER TO af_policy_hold;
REVOKE CREATE ON SCHEMA policy FROM af_policy_hold;
