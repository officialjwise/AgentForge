-- A customer whose ways to sign in are reset gets a new account at the identity provider, and the one from
-- before is deleted, together with everything that somebody may still have open or connected there. This keeps
-- which accounts a person had before. A token that still works for one of them must not bring a new person
-- into being, and whoever looks into what happened finds the person behind such an account.
-- The comment of 0023 counts wrong: two constraints are replaced there, and two are added.
-- One new table, new rights of the relay and one of the administration. Forward fix: later migration.

CREATE TABLE control.former_accounts (
 issuer text NOT NULL CHECK (length(issuer) BETWEEN 8 AND 500),
 subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
 user_id uuid NOT NULL REFERENCES control.users,
 -- The work of the relay that replaced it. A repetition of this work goes on from here.
 job_id uuid NOT NULL UNIQUE,
 -- The providers at which the person had connected an account, such as google.
 connected text[] NOT NULL CHECK (cardinality(connected)<=20),
 replaced_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (issuer,subject)
);
CREATE INDEX former_accounts_of ON control.former_accounts (user_id);
CREATE TRIGGER final BEFORE UPDATE OR DELETE ON control.former_accounts
 FOR EACH ROW EXECUTE FUNCTION platform.unchanged();
ALTER TABLE control.former_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.former_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY signing_in ON control.former_accounts FOR SELECT TO af_app
 USING (issuer||' '||subject=control.login());
GRANT SELECT (issuer,subject) ON control.former_accounts TO af_app;
-- A person can belong to several organizations or to none, so there is no tenant here, as in control.users.
-- The policies are narrower than a tenant: one account at a time, for whoever presents it or works on it.
-- Only a reset that the administration has asked for opens these rows to the relay, and only until it is done.
CREATE POLICY replacing ON control.former_accounts TO af_relay
 USING (EXISTS (SELECT 1 FROM platform.provider_jobs j WHERE j.id=job_id AND j.state='queued'))
 WITH CHECK (EXISTS (SELECT 1 FROM platform.provider_jobs j WHERE j.id=job_id AND j.subject_id=user_id
  AND j.realm='customers' AND j.kind='reset_factors' AND j.state='queued'));
GRANT SELECT,INSERT ON control.former_accounts TO af_relay;
CREATE POLICY replacing ON control.users FOR UPDATE TO af_relay
 USING (EXISTS (SELECT 1 FROM platform.provider_jobs j WHERE j.subject_id=users.id
  AND j.realm='customers' AND j.kind='reset_factors' AND j.state='queued'))
 WITH CHECK (true);
-- The address as well, because the new account gets the one that two people have agreed to.
GRANT SELECT (email),UPDATE (subject,sessions_from) ON control.users TO af_relay;

-- The administration could set this moment and not read it. Now it must see that a reset has closed an account,
-- so that no later decision opens it before the relay does.
GRANT SELECT (sessions_from) ON control.users TO af_admin;

COMMENT ON TABLE control.former_accounts IS 'C3. Accounts at the identity provider that people had before a reset.';
