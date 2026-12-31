-- The database roles of the control plane. This runs when a volume is created and again whenever the
-- services start, so a volume from before a role was added gets it as well. A role that exists keeps
-- its password.
\getenv owner_pass PG_OWNER_PASSWORD
\getenv app_pass PG_APP_PASSWORD
\getenv relay_pass PG_RELAY_PASSWORD
\getenv admin_pass PG_ADMIN_PASSWORD
\getenv policy_pass PG_POLICY_PASSWORD
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L',r.name,r.password)
FROM (VALUES ('af_owner',:'owner_pass'),('af_app',:'app_pass'),('af_relay',:'relay_pass'),
 ('af_admin',:'admin_pass'),('af_policy',:'policy_pass')) AS r(name,password)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r.name) \gexec
-- Nobody signs in as this one. It owns the one function that holds rows while a step is decided (migration
-- 0030). The migrations may hand that function to it, and get none of its rights by that.
SELECT 'CREATE ROLE af_policy_hold NOLOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='af_policy_hold') \gexec
GRANT af_policy_hold TO af_owner WITH INHERIT FALSE, SET TRUE;
REVOKE ALL ON DATABASE agentforge FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE agentforge TO af_owner;
GRANT CONNECT ON DATABASE agentforge TO af_app, af_relay, af_admin, af_policy;
