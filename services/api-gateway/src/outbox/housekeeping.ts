// Removes what nobody needs any more. How old a row has to be is decided by row policies in the
// database (migrations 0007 and 0013); the conditions here repeat them so that indexes are used.
import type { Pool } from "pg";
import type { Logger } from "pino";
const batch = 1000;
// In this order: a provider session goes after the browser sessions on top of it.
const statements = {
  idempotency_keys: `DELETE FROM control.idempotency_keys WHERE (scope_key,idem_key) IN
 (SELECT scope_key,idem_key FROM control.idempotency_keys WHERE expires_at<=now()
  ORDER BY expires_at LIMIT $1)`,
  mail_messages: `DELETE FROM control.mail_messages WHERE id IN
 (SELECT id FROM control.mail_messages WHERE finished_at<now()-interval '30 days'
  ORDER BY finished_at LIMIT $1)`,
  outbox_events: `DELETE FROM control.outbox_events WHERE id IN
 (SELECT id FROM control.outbox_events WHERE published_at<now()-interval '30 days'
  ORDER BY published_at LIMIT $1)`,
  web_sessions: `DELETE FROM control.web_sessions WHERE id IN
 (SELECT id FROM control.web_sessions WHERE expires_at<now()-interval '7 days'
  ORDER BY expires_at LIMIT $1)`,
  auth_sessions: `DELETE FROM control.auth_sessions WHERE id IN
 (SELECT id FROM control.auth_sessions WHERE first_seen_at<now()-interval '30 days'
  AND last_seen_at<now()-interval '30 days' ORDER BY first_seen_at LIMIT $1)`,
} as const;
export async function tidy(db: Pool, log: Logger, stopped = () => false) {
  const removed: Record<string, number> = {};
  for (const [table, statement] of Object.entries(statements)) {
    try {
      for (let more = true; more && !stopped();) {
        const { rowCount } = await db.query(statement, [batch]);
        removed[table] = (removed[table] ?? 0) + (rowCount ?? 0);
        more = rowCount === batch;
      }
    } catch (e) {
      // The others still get their turn, and this one again in an hour.
      log.error({ event: "housekeeping.failed", table, code: (e as { code?: string }).code });
    }
  }
  if (Object.values(removed).some(Boolean)) log.info({ event: "housekeeping.done", removed });
  return removed;
}
