-- People, their provider sessions and their browser sessions. None of these belongs to a tenant:
-- a person can be a member of several organizations. New tables only, so no lock on existing data.
-- Forward fix: add columns or replace policies in a later migration.
CREATE FUNCTION control.actor() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.actor_id',true),'')::uuid $$;
CREATE FUNCTION control.login() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.login',true),'') $$;
CREATE FUNCTION control.handle() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.handle',true),'') $$;
REVOKE EXECUTE ON FUNCTION control.actor(), control.login(), control.handle() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.actor(), control.login(), control.handle() TO af_app;
-- The identity provider owns name and email. The rest is the person's own choice.
CREATE TABLE control.users (
 id uuid PRIMARY KEY,
 issuer text NOT NULL CHECK (length(issuer) BETWEEN 8 AND 500),
 subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
 email text CHECK (length(email) BETWEEN 3 AND 254),
 email_verified boolean NOT NULL DEFAULT false,
 name text CHECK (length(name) BETWEEN 1 AND 200),
 display_name text CHECK (length(display_name) BETWEEN 1 AND 100),
 title text CHECK (length(title) BETWEEN 1 AND 100),
 time_zone text CHECK (length(time_zone) BETWEEN 1 AND 64),
 last_organization_id uuid,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (issuer,subject)
);
CREATE INDEX users_by_email ON control.users (lower(email)) WHERE email_verified;
-- One row per session at the identity provider. The provider's session ID is stored as a digest.
CREATE TABLE control.auth_sessions (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES control.users,
 issuer text NOT NULL,
 sid_hash bytea NOT NULL CHECK (octet_length(sid_hash)=32),
 client_id text NOT NULL CHECK (length(client_id)<=64),
 device text CHECK (length(device)<=80),
 mfa_at timestamptz,
 first_seen_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 -- Tokens issued before this moment are refused. It moves when a person signs in again after a
 -- revocation and the provider keeps the same session.
 not_before timestamptz,
 revoked_at timestamptz,
 revoke_reason text CHECK (revoke_reason IN
  ('signed_out','user_revoked','provider_logout','refresh_refused','account_disabled','administrator')),
 CHECK ((revoked_at IS NULL)=(revoke_reason IS NULL)),
 UNIQUE (issuer,sid_hash)
);
CREATE INDEX auth_sessions_by_user ON control.auth_sessions (user_id,id);
-- The browser holds a random value; only its digest is stored. The provider's tokens are sealed.
CREATE TABLE control.web_sessions (
 id uuid PRIMARY KEY,
 token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash)=32),
 session_id uuid NOT NULL REFERENCES control.auth_sessions,
 user_id uuid NOT NULL REFERENCES control.users,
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
CREATE INDEX web_sessions_by_session ON control.web_sessions (session_id) WHERE ended_at IS NULL;
CREATE INDEX web_sessions_expiry ON control.web_sessions (expires_at);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['users','auth_sessions','web_sessions'] LOOP
   EXECUTE format('ALTER TABLE control.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE control.%I FORCE ROW LEVEL SECURITY',tbl);
 END LOOP;
END $$;
CREATE POLICY own ON control.users TO af_app
 USING (id=control.actor()) WITH CHECK (id=control.actor());
CREATE POLICY signing_in ON control.users TO af_app
 USING (issuer||' '||subject=control.login()) WITH CHECK (issuer||' '||subject=control.login());
CREATE POLICY own ON control.auth_sessions TO af_app
 USING (user_id=control.actor()) WITH CHECK (user_id=control.actor());
CREATE POLICY presented ON control.auth_sessions FOR SELECT TO af_app
 USING (encode(sid_hash,'hex')=control.handle());
CREATE POLICY own ON control.web_sessions TO af_app
 USING (user_id=control.actor()) WITH CHECK (user_id=control.actor());
CREATE POLICY presented ON control.web_sessions FOR SELECT TO af_app
 USING (encode(token_hash,'hex')=control.handle());
-- The application cannot change who a person is, or disable or enable an account.
GRANT SELECT,INSERT ON control.users TO af_app;
GRANT UPDATE (email,email_verified,name,display_name,title,time_zone,last_organization_id,revision,updated_at)
 ON control.users TO af_app;
GRANT SELECT,INSERT ON control.auth_sessions,control.web_sessions TO af_app;
GRANT UPDATE (device,mfa_at,last_seen_at,not_before,revoked_at,revoke_reason) ON control.auth_sessions TO af_app;
GRANT UPDATE (tokens,access_expires_at,auth_time,mfa_at,acr,idle_seconds,last_used_at,expires_at,refreshing_until,ended_at,end_reason)
 ON control.web_sessions TO af_app;
