-- Audit entries gain the decision behind them; events gain more types and an order per subject.
-- Existing audit rows keep format 1 and still verify. Adding nullable columns and one constant
-- default rewrites nothing. Forward fix: later migration; format 2 is never reinterpreted.
ALTER TABLE control.audit_events
 ADD COLUMN format smallint NOT NULL DEFAULT 1 CHECK (format IN (1,2)),
 ADD COLUMN actor_type text CHECK (actor_type IN ('user','service','system')),
 ADD COLUMN client_id text CHECK (length(client_id)<=255),
 ADD COLUMN session_ref text CHECK (length(session_ref)<=80),
 ADD COLUMN outcome text CHECK (outcome IN ('allowed','denied')),
 ADD COLUMN reason_code text CHECK (length(reason_code)<=60),
 ADD COLUMN policy_version text CHECK (length(policy_version)<=40),
 ADD COLUMN decision_id text CHECK (length(decision_id)<=40),
 ADD COLUMN target_type text CHECK (length(target_type)<=40),
 ADD COLUMN target text CHECK (length(target)<=200),
 ADD COLUMN details jsonb CHECK (jsonb_typeof(details)='object'),
 ALTER COLUMN target_id DROP NOT NULL,
 ADD CONSTRAINT audit_format CHECK (CASE format
  WHEN 1 THEN target_id IS NOT NULL AND details IS NULL
  ELSE target_id IS NULL AND actor_type IS NOT NULL AND outcome IS NOT NULL
   AND target_type IS NOT NULL AND target IS NOT NULL AND details IS NOT NULL END);
-- The same chain for things a person does outside any organization, such as ending a session.
CREATE TABLE control.account_events (
 user_id uuid NOT NULL REFERENCES control.users,
 seq bigint NOT NULL CHECK (seq>0),
 action text NOT NULL,
 client_id text,
 session_ref text,
 target_type text NOT NULL,
 target text NOT NULL,
 details jsonb NOT NULL CHECK (jsonb_typeof(details)='object'),
 correlation_id text NOT NULL,
 occurred_at timestamptz NOT NULL,
 prev_hash bytea,
 entry_hash bytea NOT NULL CHECK (octet_length(entry_hash)=32),
 CHECK ((seq=1)=(prev_hash IS NULL)),
 PRIMARY KEY (user_id,seq)
);
ALTER TABLE control.account_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.account_events FORCE ROW LEVEL SECURITY;
CREATE POLICY own ON control.account_events TO af_app
 USING (user_id=control.actor()) WITH CHECK (user_id=control.actor());
GRANT SELECT,INSERT ON control.account_events TO af_app;
-- Events about a person belong to no tenant. A row is visible only under the same scope.
ALTER TABLE control.outbox_events ALTER COLUMN tenant_id DROP NOT NULL;
DROP POLICY scoped ON control.outbox_events;
CREATE POLICY scoped ON control.outbox_events TO af_app
 USING (tenant_id IS NOT DISTINCT FROM control.scope())
 WITH CHECK (tenant_id IS NOT DISTINCT FROM control.scope());
-- The next number per subject, taken in the transaction that writes the event, so consumers see
-- neither gaps nor repeats within one subject.
CREATE TABLE control.event_sequences (
 subject text PRIMARY KEY CHECK (length(subject)<=80),
 tenant_id uuid REFERENCES control.tenants,
 last bigint NOT NULL CHECK (last>0)
);
ALTER TABLE control.event_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.event_sequences FORCE ROW LEVEL SECURITY;
CREATE POLICY scoped ON control.event_sequences TO af_app
 USING (tenant_id IS NOT DISTINCT FROM control.scope())
 WITH CHECK (tenant_id IS NOT DISTINCT FROM control.scope());
GRANT SELECT,INSERT,UPDATE(last) ON control.event_sequences TO af_app;
-- The relay process also removes what has expired. It can see nothing else in these tables.
CREATE POLICY purge ON control.idempotency_keys TO af_relay USING (expires_at<=now());
GRANT SELECT(scope_key,idem_key,expires_at),DELETE ON control.idempotency_keys TO af_relay;
CREATE POLICY purge ON control.web_sessions TO af_relay
 USING (least(ended_at,expires_at)<now()-interval '7 days');
GRANT SELECT(id,ended_at,expires_at),DELETE ON control.web_sessions TO af_relay;
