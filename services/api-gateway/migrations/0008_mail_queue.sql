-- Outgoing mail. A row is written in the transaction of the change it announces and delivered by
-- the relay process. New table only. Forward fix: later migration.
CREATE TABLE control.mail_messages (
 id uuid PRIMARY KEY,
 template text NOT NULL CHECK (template ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$' AND length(template)<=80),
 tenant_id uuid REFERENCES control.tenants,
 user_id uuid REFERENCES control.users,
 -- A keyed digest of the address: enough to count messages, useless for finding the person.
 recipient_hash bytea NOT NULL CHECK (octet_length(recipient_hash)=32),
 -- One message per recipient and business event.
 dedupe_key text NOT NULL UNIQUE CHECK (length(dedupe_key) BETWEEN 1 AND 200),
 -- Sealed: the address, the name and every value, links included. Erased once no attempt remains.
 payload bytea,
 status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','cancelled')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
 available_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 last_error_code text CHECK (length(last_error_code)<=60),
 created_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz,
 CHECK ((status='queued')=(payload IS NOT NULL)),
 CHECK ((status='queued')=(finished_at IS NULL)),
 CHECK (tenant_id IS NOT NULL OR user_id IS NOT NULL)
);
CREATE INDEX mail_due ON control.mail_messages (available_at,id) WHERE status='queued';
CREATE INDEX mail_by_recipient ON control.mail_messages (recipient_hash,created_at);
ALTER TABLE control.mail_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.mail_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY scoped ON control.mail_messages TO af_app
 USING (tenant_id=control.scope() OR (tenant_id IS NULL AND user_id=control.actor()))
 WITH CHECK (tenant_id=control.scope() OR (tenant_id IS NULL AND user_id=control.actor()));
-- For the limit per address, which counts messages from every organization.
CREATE POLICY counted ON control.mail_messages FOR SELECT TO af_app
 USING (encode(recipient_hash,'hex')=control.handle());
CREATE POLICY delivery ON control.mail_messages TO af_relay USING (true) WITH CHECK (true);
-- The application can queue and withdraw a message and never read its content again.
GRANT INSERT,
 SELECT (id,template,tenant_id,user_id,recipient_hash,dedupe_key,status,created_at,finished_at),
 UPDATE (status,payload,finished_at) ON control.mail_messages TO af_app;
GRANT SELECT,DELETE,
 UPDATE (status,payload,attempts,available_at,last_error_code,finished_at)
 ON control.mail_messages TO af_relay;
