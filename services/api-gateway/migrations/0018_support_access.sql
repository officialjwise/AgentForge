-- How support reads something of a customer (FR-ADM-012, FR-ADM-013). A member of staff asks, the
-- customer decides, and a short-lived ticket opens exactly what was agreed. In an emergency two members
-- of staff decide instead and the customer is told. The customer's side keeps the agreement, because it
-- belongs to the customer; the ticket stays on the platform's side.
-- New tables only. Forward fix: later migration.
CREATE TABLE control.support_grants (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('consent','emergency')),
 state text NOT NULL CHECK (state IN ('requested','active','declined','withdrawn','ended')),
 scope_type text NOT NULL CHECK (scope_type IN ('organization','project')),
 project_id uuid,
 -- Emergency only: the one kind of content that it opens. What a customer agreed to is the whole scope.
 resource text CHECK (resource IN ('organization','teams','projects')),
 -- The one member of staff it is for, under the name that the customer saw when they decided.
 staff_id uuid NOT NULL REFERENCES platform.users,
 staff_name text NOT NULL CHECK (length(staff_name) BETWEEN 1 AND 200),
 purpose text NOT NULL CHECK (length(purpose) BETWEEN 12 AND 500),
 minutes integer NOT NULL CHECK (minutes BETWEEN 5 AND 4320),
 requested_at timestamptz NOT NULL,
 -- A request that nobody answers is worth nothing after this moment.
 lapses_at timestamptz NOT NULL,
 decided_by uuid REFERENCES control.users,
 decided_at timestamptz,
 expires_at timestamptz,
 ended_at timestamptz,
 ended_by text CHECK (ended_by IN ('customer','staff','platform')),
 -- Emergency only: the decision of the two, and until when the law forbids to tell the customer.
 approval_id uuid UNIQUE REFERENCES platform.approvals,
 tell_at timestamptz,
 delay_reason text CHECK (length(delay_reason) BETWEEN 12 AND 500),
 told_at timestamptz,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id),
 FOREIGN KEY (tenant_id,project_id) REFERENCES control.projects (tenant_id,id),
 CHECK ((scope_type='project')=(project_id IS NOT NULL)),
 CHECK ((kind='emergency')=(resource IS NOT NULL)),
 CHECK (project_id IS NULL OR resource IS NULL OR resource='projects'),
 CHECK ((kind='emergency')=(approval_id IS NOT NULL)),
 CHECK ((kind='emergency')=(tell_at IS NOT NULL)),
 CHECK (kind='emergency' OR delay_reason IS NULL),
 -- Waiting longer than a moment needs a reason, and it always ends.
 CHECK (tell_at<=requested_at+interval '1 minute' OR delay_reason IS NOT NULL),
 CHECK (state<>'active' OR expires_at IS NOT NULL),
 -- Somebody at the customer decided, or nobody could have.
 CHECK (kind='emergency' OR state IN ('requested','withdrawn') OR decided_by IS NOT NULL),
 CHECK (expires_at IS NULL OR expires_at<=coalesce(decided_at,requested_at)+minutes*interval '1 minute'+interval '1 minute'),
 CHECK ((state='ended')=(ended_at IS NOT NULL)),
 CHECK ((ended_at IS NULL)=(ended_by IS NULL))
);
CREATE INDEX support_grants_by_organization ON control.support_grants (organization_id,id);
CREATE INDEX support_grants_by_staff ON control.support_grants (staff_id,id);
CREATE INDEX support_grants_by_project ON control.support_grants (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX support_grants_untold ON control.support_grants (tell_at) WHERE kind='emergency' AND told_at IS NULL;
-- Every use of a ticket, also a refused one. The customer's trail has it at the same moment, or when
-- the delay is over; the relay process copies it into the platform's trail.
CREATE TABLE control.support_reads (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 grant_id uuid NOT NULL,
 ticket_id uuid NOT NULL,
 staff_id uuid NOT NULL REFERENCES platform.users,
 session_ref text NOT NULL CHECK (length(session_ref)<=80),
 operation text NOT NULL CHECK (length(operation)<=60),
 target_type text NOT NULL CHECK (length(target_type)<=40),
 target text NOT NULL CHECK (length(target)<=200),
 outcome text NOT NULL CHECK (outcome IN ('allowed','denied')),
 code text CHECK (length(code)<=60),
 correlation_id text NOT NULL CHECK (length(correlation_id)<=80),
 read_at timestamptz NOT NULL,
 copied_at timestamptz,
 FOREIGN KEY (tenant_id,grant_id) REFERENCES control.support_grants (tenant_id,id)
);
CREATE INDEX support_reads_new ON control.support_reads (read_at,id) WHERE copied_at IS NULL;
CREATE INDEX support_reads_of_grant ON control.support_reads (grant_id,id);
CREATE TABLE platform.support_tickets (
 id uuid PRIMARY KEY,
 token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash)=32),
 grant_id uuid NOT NULL REFERENCES control.support_grants,
 staff_id uuid NOT NULL REFERENCES platform.users,
 -- The browser session in which it was issued. It ends with it.
 session_id uuid NOT NULL,
 session_ref text NOT NULL CHECK (length(session_ref)<=80),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL
);
CREATE INDEX support_tickets_of_grant ON platform.support_tickets (grant_id);
CREATE INDEX support_tickets_expiry ON platform.support_tickets (expires_at);

ALTER TABLE control.support_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.support_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE control.support_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.support_reads FORCE ROW LEVEL SECURITY;
ALTER TABLE platform.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.support_tickets FORCE ROW LEVEL SECURITY;

-- What is over stays over, whoever asks: a new access takes a new decision.
CREATE FUNCTION control.over_is_over() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.state IN ('declined','withdrawn','ended') AND NEW.state<>OLD.state THEN
  RAISE EXCEPTION 'This access is over' USING ERRCODE='AF004';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER over_is_over BEFORE UPDATE ON control.support_grants
 FOR EACH ROW EXECUTE FUNCTION control.over_is_over();

-- The customer sees what concerns them, an emergency once they may know of it, and decides only about
-- what they were asked.
CREATE POLICY scoped ON control.support_grants TO af_app
 USING (tenant_id=control.scope() AND (tell_at IS NULL OR tell_at<=now()))
 WITH CHECK (tenant_id=control.scope());
CREATE POLICY consent ON control.support_grants AS RESTRICTIVE FOR UPDATE TO af_app
 USING (kind='consent') WITH CHECK (kind='consent' AND (
  (state IN ('active','declined') AND decided_by=control.actor()) OR (state='ended' AND ended_by='customer')));
GRANT SELECT (id,tenant_id,organization_id,kind,state,scope_type,project_id,resource,staff_name,purpose,
  minutes,requested_at,lapses_at,decided_by,decided_at,expires_at,ended_at,ended_by,tell_at,revision),
 UPDATE (state,decided_by,decided_at,expires_at,ended_at,ended_by,revision)
 ON control.support_grants TO af_app;
CREATE POLICY scoped ON control.support_reads FOR INSERT TO af_app
 WITH CHECK (tenant_id=control.scope() AND copied_at IS NULL);
GRANT INSERT ON control.support_reads TO af_app;

-- The administration asks, withdraws and ends. It can never give the consent itself.
CREATE POLICY administration ON control.support_grants TO af_admin USING (true) WITH CHECK (true);
CREATE POLICY asking ON control.support_grants AS RESTRICTIVE FOR INSERT TO af_admin
 WITH CHECK (state=CASE kind WHEN 'consent' THEN 'requested' ELSE 'active' END AND decided_by IS NULL);
CREATE POLICY no_consent ON control.support_grants AS RESTRICTIVE FOR UPDATE TO af_admin
 WITH CHECK ((state IN ('withdrawn','ended') AND ended_by IS DISTINCT FROM 'customer') OR kind='emergency');
-- told_at: when the customer was told of an emergency.
GRANT SELECT,INSERT,UPDATE (state,ended_at,ended_by,told_at,revision) ON control.support_grants TO af_admin;
CREATE POLICY administration ON platform.support_tickets TO af_admin USING (true) WITH CHECK (true);
GRANT SELECT (id,grant_id,staff_id,created_at,expires_at),INSERT ON platform.support_tickets TO af_admin;
-- To name the project that a request is about. Nothing else of it is readable.
CREATE FUNCTION control.project_of(which uuid,organization uuid) RETURNS boolean LANGUAGE sql STABLE
 SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS (SELECT 1 FROM control.projects p WHERE p.id=which AND p.organization_id=organization) $$;
REVOKE ALL ON FUNCTION control.project_of(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.project_of(uuid,uuid) TO af_admin;
CREATE POLICY existence ON control.projects FOR SELECT TO af_owner USING (true);

-- What a ticket is worth at this moment. The customer API asks before every single read. It has no
-- right on the platform's tables, so this function is all it can learn from them.
CREATE FUNCTION control.support_ticket(presented bytea) RETURNS TABLE (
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
 WHERE t.token_hash=presented $$;
REVOKE ALL ON FUNCTION control.support_ticket(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.support_ticket(bytea) TO af_app;
-- The function runs as the owner of the tables, whom their policies hold as well.
CREATE POLICY tickets ON control.support_grants FOR SELECT TO af_owner USING (true);
CREATE POLICY tickets ON platform.support_tickets FOR SELECT TO af_owner USING (true);
CREATE POLICY tickets ON platform.web_sessions FOR SELECT TO af_owner USING (true);

-- The relay process copies the reads and removes tickets that ran out long ago. The grant tells it from
-- when on the customer may know.
CREATE POLICY delivery ON control.support_reads TO af_relay USING (true) WITH CHECK (true);
GRANT SELECT,UPDATE (copied_at) ON control.support_reads TO af_relay;
CREATE POLICY delivery ON control.support_grants FOR SELECT TO af_relay USING (true);
GRANT SELECT (id,tenant_id,kind,tell_at) ON control.support_grants TO af_relay;
CREATE POLICY purge ON platform.support_tickets TO af_relay USING (expires_at<now()-interval '30 days');
GRANT SELECT (id,expires_at),DELETE ON platform.support_tickets TO af_relay;

COMMENT ON TABLE control.support_grants IS 'C3. Who of the platform''s support may read what, for how long and why.';
COMMENT ON TABLE control.support_reads IS 'C3. Every read of support, with the member of staff.';
COMMENT ON TABLE platform.support_tickets IS 'C3. Which member of staff works with which access.';
COMMENT ON COLUMN platform.support_tickets.token_hash IS 'C4, hash. The ticket itself.';
