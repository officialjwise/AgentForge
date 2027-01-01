-- Asking for a step, requests for an approval, and votes (ADR-0061, ADR-0063). The customer API writes who asked
-- and who said what; the policy process opens requests. No program asks that process yet.
-- Everybody waits for policy.asked and policy.questions meanwhile: the first gets another constraint, the second one
-- a column. Whoever writes to control.tenants, control.projects, control.users, policy.programs or policy.decisions
-- waits while foreign keys to them are added. No row changes. If one of them is in use for longer than a second,
-- this file gives up and changes nothing. Forward fix: later migration.
SET LOCAL lock_timeout='1s';

-- A record can end before its 5 minutes are over: with the browser session in which the person asked.
-- In migration 0030 a comment says that the first question takes the record of a step without an attempt. It is the
-- question that got the permission: only a permission takes that record.
ALTER TABLE policy.asked DROP CONSTRAINT asked_check;
ALTER TABLE policy.asked ADD CONSTRAINT asked_end
 CHECK (expires_at>asked_at AND expires_at<=asked_at+interval '300 seconds');
GRANT INSERT (expires_at) ON policy.asked TO af_app;
-- A person sees their own, so that the API can tell them the end and count how many are open.
CREATE POLICY own ON policy.asked FOR SELECT TO af_app
 USING (tenant_id=control.scope() AND user_id=control.actor());
GRANT SELECT (id,tenant_id,user_id,asked_at,expires_at,used_at) ON policy.asked TO af_app;

-- Which attempt a question named, so that only the program that asked about an attempt can say that it is over.
ALTER TABLE policy.questions ADD COLUMN attempt_id text
 CHECK (attempt_id ~ '^att_[0-7][0-9a-hjkmnp-tv-z]{25}$');
CREATE INDEX questions_of_an_attempt ON policy.questions (attempt_id) WHERE attempt_id IS NOT NULL;

-- What somebody is asked to agree to (approval-request.v1). Only its end can be added later, once.
CREATE TABLE policy.approvals (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 -- Null: the step belongs to the organization and to no project.
 project_id uuid,
 -- The program that asked. Only this one can say that the run is over.
 program_id text NOT NULL REFERENCES policy.programs,
 question_id text NOT NULL,
 decision_id uuid NOT NULL UNIQUE,
 -- A request comes out of a decision that somebody has to agree, and out of no other one.
 effect text NOT NULL DEFAULT 'require_approval' CHECK (effect='require_approval'),
 -- One record that a person asked never gives two requests.
 asked_id uuid NOT NULL UNIQUE,
 action text NOT NULL CHECK (length(action)<=60),
 run_id text,
 attempt_id text,
 call_hash text NOT NULL,
 shown_hash text NOT NULL CHECK (shown_hash ~ '^sha256:[0-9a-f]{64}$'),
 -- The canonical text (RFC 8785) and its fingerprint. A vote names the fingerprint.
 request text NOT NULL CHECK (octet_length(request)<=16384),
 hash text NOT NULL,
 -- Persons and not memberships. None of them can agree.
 asked_by uuid[] NOT NULL CHECK (cardinality(asked_by) BETWEEN 1 AND 10),
 approver_role text[] NOT NULL CHECK (cardinality(approver_role)>0 AND approver_role <@
  ARRAY['project_maintainer','project_admin','security_admin','org_admin','org_owner']),
 approver_count integer NOT NULL CHECK (approver_count BETWEEN 1 AND 10),
 require_mfa_fresh boolean NOT NULL,
 opened_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 -- The three ends that nobody votes for. The others follow from the votes and from the time. Nothing writes 'used'
 -- yet: a permission that relies on a request will.
 closed_as text CHECK (closed_as IN ('outdated','run_ended','used')),
 closed_at timestamptz,
 UNIQUE (tenant_id,id,hash),
 CHECK (hash='sha256:'||encode(sha256(convert_to(request,'UTF8')),'hex')),
 CHECK (expires_at>opened_at AND expires_at<=opened_at+interval '1 day'),
 CHECK ((run_id IS NULL)=(attempt_id IS NULL)),
 CHECK ((closed_as IS NULL)=(closed_at IS NULL)),
 FOREIGN KEY (tenant_id,project_id) REFERENCES control.projects (tenant_id,id),
 FOREIGN KEY (tenant_id,asked_id) REFERENCES policy.asked (tenant_id,id),
 FOREIGN KEY (tenant_id,decision_id,question_id,call_hash,effect)
  REFERENCES policy.decisions (tenant_id,id,question_id,call_hash,effect)
);
CREATE INDEX approvals_of_a_tenant ON policy.approvals (tenant_id,id);
CREATE INDEX approvals_of_an_attempt ON policy.approvals (attempt_id) WHERE closed_as IS NULL;
COMMENT ON TABLE policy.approvals IS 'C3. What somebody is asked to agree to, by whom, and until when.';

-- What the approver sees: the call, its content, the reasons and the notes. Whoever ends a request deletes it in the
-- same transaction. If only its time ends it, the relay does, within a minute while it runs.
CREATE TABLE policy.shown (
 approval_id uuid PRIMARY KEY REFERENCES policy.approvals,
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 -- Sealed with a secret of the two processes (AES-256-GCM) for this request.
 sealed bytea NOT NULL CHECK (octet_length(sealed)<=1048576),
 expires_at timestamptz NOT NULL
);
CREATE INDEX shown_until ON policy.shown (expires_at);
COMMENT ON TABLE policy.shown IS 'C3. What an approver is shown, while the request is open.';
COMMENT ON COLUMN policy.shown.sealed IS 'C4, encrypted. The call, its content, the reasons and the notes.';

-- One row for each thing that a person says about a request. Never changed and never deleted.
CREATE TABLE policy.votes (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 approval_id uuid NOT NULL,
 -- What they saw and agreed to.
 request_hash text NOT NULL,
 -- A person. Programs and agents are in no table to which this points.
 user_id uuid NOT NULL REFERENCES control.users,
 choice text NOT NULL CHECK (choice IN ('agree','refuse','withdraw')),
 reason text CHECK (length(reason) BETWEEN 1 AND 1000),
 session_id uuid NOT NULL,
 session_ref text NOT NULL CHECK (session_ref ~ '^[A-Za-z0-9_-]{43}$'),
 mfa_fresh boolean NOT NULL,
 decision_id uuid NOT NULL,
 policy_version text NOT NULL,
 voted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- One person counts once. Whoever has agreed can still refuse.
 UNIQUE (approval_id,user_id,choice),
 CHECK ((choice='refuse')=(reason IS NOT NULL)),
 FOREIGN KEY (tenant_id,approval_id,request_hash) REFERENCES policy.approvals (tenant_id,id,hash)
);
COMMENT ON TABLE policy.votes IS 'C3. Who agreed, refused or took back a request, and when.';

-- A program said that this attempt to start or to resume a run is over. Its request ends with that, and the attempt
-- gets neither a request nor a permission any more, also if a question about it comes later.
CREATE TABLE policy.endings (
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 attempt_id text NOT NULL CHECK (attempt_id ~ '^att_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
 run_id text NOT NULL CHECK (run_id ~ '^run_[0-7][0-9a-hjkmnp-tv-z]{25}$'),
 program_id text NOT NULL REFERENCES policy.programs,
 ended_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,attempt_id,program_id)
);
COMMENT ON TABLE policy.endings IS 'C2. Attempts that are over, as the program that has them says.';

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['approvals','shown','votes','endings'] LOOP
  EXECUTE format('ALTER TABLE policy.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE policy.%I FORCE ROW LEVEL SECURITY',tbl);
 END LOOP;
END $$;

-- In which state a request is at a moment. An end stays: no vote is taken after it, and closed_as is not written
-- after it. So at most one of the first four lines is ever true. It has the rights of the role that holds, so that
-- it sees every vote and gives everybody the same answer, whatever the row policies of the caller are.
CREATE FUNCTION policy.state_of(which uuid,at timestamptz) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE
  WHEN r.closed_as IS NOT NULL THEN r.closed_as
  WHEN EXISTS (SELECT 1 FROM policy.votes v WHERE v.approval_id=r.id AND v.choice='refuse') THEN 'refused'
  WHEN EXISTS (SELECT 1 FROM policy.votes v WHERE v.approval_id=r.id AND v.choice='withdraw') THEN 'withdrawn'
  WHEN r.expires_at<=at THEN 'ended'
  WHEN (SELECT count(*) FROM policy.votes v WHERE v.approval_id=r.id AND v.choice='agree')>=r.approver_count
   THEN 'agreed'
  ELSE 'open' END
 FROM policy.approvals r WHERE r.id=which
$$;
REVOKE ALL ON FUNCTION policy.state_of(uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION policy.state_of(uuid,timestamptz) TO af_policy,af_app;

-- Holding a row helps only if the next statement sees what others committed meanwhile.
CREATE FUNCTION policy.sees_the_newest() RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'A request is voted on and ended only under read committed' USING ERRCODE='25001';
 END IF;
END $$;
REVOKE ALL ON FUNCTION policy.sees_the_newest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION policy.sees_the_newest() TO af_policy,af_policy_hold;

-- Holds one request, so that two people who vote at the same moment do it one after the other. The customer API
-- cannot change a request, and PostgreSQL lets nobody lock a row who cannot change it. So it is the role of
-- policy.hold that does it, and its policies refuse every new version of the row (migration 0030).
CREATE FUNCTION policy.hold_request(which uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM policy.sees_the_newest();
 PERFORM 1 FROM policy.approvals r WHERE r.id=which AND r.tenant_id=control.scope() FOR UPDATE;
END $$;
REVOKE ALL ON FUNCTION policy.hold_request(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION policy.hold_request(uuid) TO af_app;
GRANT SELECT (id,tenant_id,approver_count,expires_at,closed_as),UPDATE (id) ON policy.approvals TO af_policy_hold;
GRANT SELECT (tenant_id,approval_id,choice) ON policy.votes TO af_policy_hold;
CREATE POLICY held ON policy.votes FOR SELECT TO af_policy_hold USING (tenant_id=control.scope());
CREATE POLICY held ON policy.approvals FOR SELECT TO af_policy_hold USING (tenant_id=control.scope());
CREATE POLICY holding ON policy.approvals FOR UPDATE TO af_policy_hold
 USING (tenant_id=control.scope()) WITH CHECK (false);
GRANT CREATE ON SCHEMA policy TO af_policy_hold;
ALTER FUNCTION policy.hold_request(uuid) OWNER TO af_policy_hold;
ALTER FUNCTION policy.state_of(uuid,timestamptz) OWNER TO af_policy_hold;
REVOKE CREATE ON SCHEMA policy FROM af_policy_hold;

-- A vote counts only while the request is open, and whoever asked can take it back and nothing else. This stands here
-- once more, in case the API makes a mistake. Three things are not checked here, and the API alone vouches for them:
-- that the person has a role that the request names, that their account is active, and that they have just used their
-- second factor. A permission will look at role and account again.
CREATE FUNCTION policy.vote_counts() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE r record;
BEGIN
 PERFORM policy.hold_request(NEW.approval_id);
 -- A statement of its own, so it sees what was committed while this one waited.
 SELECT a.asked_by,a.require_mfa_fresh,policy.state_of(a.id,clock_timestamp()) AS state INTO r
  FROM policy.approvals a WHERE a.id=NEW.approval_id AND a.tenant_id=NEW.tenant_id;
 -- Named one by one, because a comparison with NULL is neither yes nor no, and that would let the vote through.
 IF NOT FOUND OR r.state IS NULL OR r.asked_by IS NULL OR r.require_mfa_fresh IS NULL OR NEW.user_id IS NULL
  OR NEW.choice IS NULL OR NEW.mfa_fresh IS NULL THEN
  RAISE EXCEPTION 'This request cannot be judged' USING ERRCODE='AF008';
 END IF;
 IF r.state NOT IN ('open','agreed') THEN
  RAISE EXCEPTION 'This request is over' USING ERRCODE='AF007';
 END IF;
 -- Not "<>": with a gap in the list that would be NULL, and the vote would pass.
 IF (NEW.user_id=ANY(r.asked_by)) IS DISTINCT FROM (NEW.choice='withdraw') THEN
  RAISE EXCEPTION 'Whoever asked can take the request back and nothing else' USING ERRCODE='AF008';
 END IF;
 IF NEW.choice='agree' AND r.require_mfa_fresh AND NOT NEW.mfa_fresh THEN
  RAISE EXCEPTION 'This request needs a second factor that was just used' USING ERRCODE='AF008';
 END IF;
 NEW.voted_at:=clock_timestamp();
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION policy.vote_counts() FROM PUBLIC;
CREATE TRIGGER vote_counts BEFORE INSERT ON policy.votes
 FOR EACH ROW EXECUTE FUNCTION policy.vote_counts();

-- Only a request that is not over can get one of the three ends, and only one with all its votes can be used.
-- PostgreSQL holds the row before it calls this.
CREATE FUNCTION policy.ends_once() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE state text;
BEGIN
 PERFORM policy.sees_the_newest();
 state:=policy.state_of(OLD.id,clock_timestamp());
 IF state IS NULL OR state NOT IN ('open','agreed') OR (NEW.closed_as='used' AND state<>'agreed') THEN
  RAISE EXCEPTION 'This request is over, or not agreed to' USING ERRCODE='AF007';
 END IF;
 NEW.closed_at:=clock_timestamp();
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION policy.ends_once() FROM PUBLIC;
CREATE TRIGGER ends_once BEFORE UPDATE OF closed_as ON policy.approvals
 FOR EACH ROW EXECUTE FUNCTION policy.ends_once();

-- The policy process opens a request and can end it. It reads the votes and adds none. What it has sealed it cannot
-- read back, and it can delete it only when the request is over.
CREATE POLICY scoped ON policy.approvals FOR SELECT TO af_policy USING (tenant_id=control.scope());
CREATE POLICY ending ON policy.approvals FOR UPDATE TO af_policy
 USING (tenant_id=control.scope()) WITH CHECK (tenant_id=control.scope());
-- A request never outlasts the record that the person asked, and that person stands among those who asked.
CREATE POLICY opening ON policy.approvals FOR INSERT TO af_policy WITH CHECK (
 tenant_id=control.scope() AND closed_as IS NULL
 AND EXISTS (SELECT 1 FROM policy.asked k WHERE k.id=asked_id AND k.tenant_id=control.scope()
  AND k.used_at IS NULL AND k.user_id=ANY(asked_by) AND approvals.expires_at<=k.expires_at));
GRANT SELECT,INSERT,UPDATE (closed_as) ON policy.approvals TO af_policy;
CREATE POLICY scoped ON policy.votes FOR SELECT TO af_policy USING (tenant_id=control.scope());
GRANT SELECT (id,tenant_id,approval_id,request_hash,user_id,choice,mfa_fresh,voted_at) ON policy.votes
 TO af_policy;
CREATE POLICY scoped ON policy.endings TO af_policy
 USING (tenant_id=control.scope()) WITH CHECK (tenant_id=control.scope());
GRANT SELECT,INSERT ON policy.endings TO af_policy;
CREATE POLICY sealing ON policy.shown FOR INSERT TO af_policy WITH CHECK (tenant_id=control.scope());
CREATE POLICY finding ON policy.shown FOR SELECT TO af_policy USING (tenant_id=control.scope());
CREATE POLICY deleting ON policy.shown FOR DELETE TO af_policy,af_app USING (
 tenant_id=control.scope() AND policy.state_of(approval_id,clock_timestamp()) NOT IN ('open','agreed'));
GRANT SELECT (approval_id,tenant_id),INSERT,DELETE ON policy.shown TO af_policy;

-- The customer API reads the requests of one organization and adds what a signed-in person says, in their name and
-- in a session of theirs that is alive. It deletes the content when a refusal or a taking back ends the request.
CREATE POLICY reading ON policy.approvals FOR SELECT TO af_app USING (tenant_id=control.scope());
GRANT SELECT (id,tenant_id,project_id,action,run_id,attempt_id,call_hash,shown_hash,request,hash,asked_by,
 approver_role,approver_count,require_mfa_fresh,opened_at,expires_at,closed_as,closed_at)
 ON policy.approvals TO af_app;
CREATE POLICY reading ON policy.votes FOR SELECT TO af_app USING (tenant_id=control.scope());
CREATE POLICY voting ON policy.votes FOR INSERT TO af_app WITH CHECK (
 tenant_id=control.scope() AND user_id=control.actor()
 AND EXISTS (SELECT 1 FROM control.auth_sessions s
  WHERE s.id=session_id AND s.user_id=control.actor() AND s.revoked_at IS NULL));
GRANT SELECT,INSERT (id,tenant_id,approval_id,request_hash,user_id,choice,reason,session_id,session_ref,mfa_fresh,
 decision_id,policy_version) ON policy.votes TO af_app;
CREATE POLICY showing ON policy.shown FOR SELECT TO af_app USING (tenant_id=control.scope());
GRANT SELECT,DELETE ON policy.shown TO af_app;

-- The relay deletes the content of requests whose time is over. It sees when, and not what.
GRANT USAGE ON SCHEMA policy TO af_relay;
CREATE POLICY purge ON policy.shown TO af_relay USING (expires_at<=now());
GRANT SELECT (approval_id,expires_at),DELETE ON policy.shown TO af_relay;
