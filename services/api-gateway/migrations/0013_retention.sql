-- What the relay process may remove, and when. The age of a row is decided here and not in the
-- program: whatever runs with the relay's role cannot remove anything younger.
-- Builds four small indexes and replaces policies, each under a short lock on one table. Forward
-- fix: later migration.
--
-- Emails: 30 days after they were delivered, given up or withdrawn. Their content is erased at that
-- moment already; what stays that long says when a message went out and what went wrong.
CREATE INDEX mail_finished ON control.mail_messages (finished_at) WHERE finished_at IS NOT NULL;
DROP POLICY delivery ON control.mail_messages;
CREATE POLICY waiting ON control.mail_messages FOR SELECT TO af_relay USING (true);
CREATE POLICY delivery ON control.mail_messages FOR UPDATE TO af_relay USING (true) WITH CHECK (true);
CREATE POLICY purge ON control.mail_messages FOR DELETE TO af_relay
 USING (finished_at<now()-interval '30 days');
-- Events: 30 days after the stream took them. Events that could not be delivered stay.
CREATE INDEX outbox_published ON control.outbox_events (published_at) WHERE published_at IS NOT NULL;
DROP POLICY delivery ON control.outbox_events;
CREATE POLICY waiting ON control.outbox_events FOR SELECT TO af_relay USING (true);
CREATE POLICY delivery ON control.outbox_events FOR UPDATE TO af_relay USING (true) WITH CHECK (true);
CREATE POLICY purge ON control.outbox_events FOR DELETE TO af_relay
 USING (published_at<now()-interval '30 days');
GRANT DELETE ON control.outbox_events TO af_relay;
-- Provider sessions: 30 days after they were last used. The person's audit trail keeps the
-- reference, the program and the times; the row adds the name of the device.
CREATE INDEX auth_sessions_by_age ON control.auth_sessions (first_seen_at);
CREATE POLICY purge ON control.auth_sessions TO af_relay
 USING (last_seen_at<now()-interval '30 days');
GRANT SELECT (id,first_seen_at,last_seen_at),DELETE ON control.auth_sessions TO af_relay;
-- Removing a session looks for browser sessions on top of it, ended ones included.
CREATE INDEX web_sessions_of_session ON control.web_sessions (session_id);
DROP INDEX control.web_sessions_by_session;
