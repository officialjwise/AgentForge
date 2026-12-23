-- What the overview of the platform counts besides the tables that the administration can read: which
-- processes run, and how much waits in the queues. One new table, and two small partial indexes on
-- existing ones, each under a short lock. Forward fix: later migration.

-- Every process of the control plane says here twice a minute that it runs, so the overview shows what is
-- there and not what ought to be there. A process can only speak for its own kind.
CREATE TABLE control.processes (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('customer_api','administration','relay')),
 started_at timestamptz NOT NULL DEFAULT now(),
 seen_at timestamptz NOT NULL DEFAULT now(),
 stopped_at timestamptz
);
CREATE INDEX processes_seen ON control.processes (seen_at);
ALTER TABLE control.processes ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.processes FORCE ROW LEVEL SECURITY;
CREATE POLICY customer_api ON control.processes TO af_app
 USING (kind='customer_api') WITH CHECK (kind='customer_api');
CREATE POLICY administration ON control.processes TO af_admin
 USING (kind='administration') WITH CHECK (kind='administration');
CREATE POLICY relay_begins ON control.processes FOR INSERT TO af_relay WITH CHECK (kind='relay');
CREATE POLICY relay_runs ON control.processes FOR UPDATE TO af_relay
 USING (kind='relay') WITH CHECK (kind='relay');
CREATE POLICY overview ON control.processes FOR SELECT TO af_admin,af_relay USING (true);
CREATE POLICY purge ON control.processes FOR DELETE TO af_relay USING (seen_at<now()-interval '7 days');
GRANT SELECT,INSERT,UPDATE (seen_at,stopped_at) ON control.processes TO af_app,af_admin,af_relay;
GRANT DELETE ON control.processes TO af_relay;

-- How much waits, since when, and what was given up. Numbers only: the queues hold addresses and letters,
-- and the administration has no right to look into them.
CREATE INDEX outbox_given_up ON control.outbox_events (dead_lettered_at) WHERE dead_lettered_at IS NOT NULL;
CREATE INDEX mail_given_up ON control.mail_messages (finished_at) WHERE status='failed';
CREATE FUNCTION control.queues() RETURNS TABLE (queue text,waiting integer,since timestamptz,failed integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT 'events',count(*)::int,min(occurred_at),
  (SELECT count(*)::int FROM control.outbox_events WHERE dead_lettered_at IS NOT NULL)
  FROM control.outbox_events WHERE published_at IS NULL AND dead_lettered_at IS NULL
 UNION ALL SELECT 'mail',count(*)::int,min(created_at),
  (SELECT count(*)::int FROM control.mail_messages WHERE status='failed')
  FROM control.mail_messages WHERE status='queued'
 -- A record that has to wait for a date is not late before it.
 UNION ALL SELECT 'trail_records',count(*)::int,
  min(CASE WHEN attempts=0 THEN available_at ELSE created_at END),0
  FROM platform.trail_records WHERE delivered_at IS NULL AND (attempts>0 OR available_at<=now())
 UNION ALL SELECT 'support_reads',count(*)::int,min(read_at),0
  FROM control.support_reads WHERE copied_at IS NULL
 UNION ALL SELECT 'identity_work',count(*)::int,min(created_at),
  (SELECT count(*)::int FROM platform.provider_jobs WHERE state='failed')
  FROM platform.provider_jobs WHERE state='queued' $$;
REVOKE ALL ON FUNCTION control.queues() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.queues() TO af_admin;
-- The function runs as the owner of the tables, whom their policies hold as well.
CREATE POLICY counting ON control.outbox_events FOR SELECT TO af_owner USING (true);
CREATE POLICY counting ON control.mail_messages FOR SELECT TO af_owner USING (true);
CREATE POLICY counting ON control.support_reads FOR SELECT TO af_owner USING (true);
CREATE POLICY counting ON platform.trail_records FOR SELECT TO af_owner USING (true);
COMMENT ON TABLE control.processes IS 'C1. Which processes run, without a name or an address of the machine.';
