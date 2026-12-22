\getenv owner_pass PG_OWNER_PASSWORD
\getenv app_pass PG_APP_PASSWORD
\getenv relay_pass PG_RELAY_PASSWORD
CREATE ROLE af_owner LOGIN PASSWORD :'owner_pass';
CREATE ROLE af_app LOGIN PASSWORD :'app_pass';
CREATE ROLE af_relay LOGIN PASSWORD :'relay_pass';
REVOKE ALL ON DATABASE agentforge FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE agentforge TO af_owner;
GRANT CONNECT ON DATABASE agentforge TO af_app, af_relay;
