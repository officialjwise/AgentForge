// Who hears of a recovery, and what stays known about the key and the contacts. Both come with the
// settings of whoever runs a command, so somebody with access to the deployment could bring their own,
// and nobody outside would hear of anything. The first command that brings others writes them down and
// tells the staff and the former contacts.
import type { PoolClient } from "pg";
import { uuid } from "../../common/ids";
import { append, type Fact } from "../audit";
import { version } from "../authz/engine";
import type { Message, Messages } from "../mail";
import type { Ceremony } from "./ceremony";
// Every member of staff who can still be reached, whatever they may do, and people outside of the staff.
// Those have no account here, so there is no address that they could open.
export async function tell(
  tx: PoolClient,
  messages: Messages,
  contacts: readonly string[],
  message: Message,
) {
  const { rows } = await tx.query<{ id: string; email: string | null }>(
    "SELECT id,email FROM platform.users WHERE status='active' AND first_signed_in_at IS NOT NULL",
  );
  await messages.staff(
    tx,
    rows.map((r) => r.id),
    { ...message, values: { ...message.values, link: messages.to("recovery") } },
  );
  const known = new Set(rows.map((r) => r.email?.toLowerCase()));
  const others = contacts.filter((a) => !known.has(a.toLowerCase()));
  await messages.contacts(tx, others, message);
}
// Whether anybody is among them who does not work here, or did once. Whoever has taken over the accounts
// of the staff could keep a recovery from everybody else.
export async function outside(tx: PoolClient, contacts: readonly string[]) {
  const { rows } = await tx.query(
    `SELECT 1 FROM unnest($1::text[]) a
 WHERE NOT EXISTS (SELECT 1 FROM platform.users u WHERE lower(u.email)=lower(a)) LIMIT 1`,
    [contacts],
  );
  return rows.length > 0;
}
interface Kept {
  readonly revision: number;
  readonly anchor: string;
  readonly contacts: Buffer;
}
const purpose = "recovery-contacts";
// In one spelling and one order, so only another person makes it another list.
const listed = (addresses: readonly string[]) =>
  [...new Set(addresses.map((a) => a.toLowerCase()))].sort();
// Writes down a key or contacts that differ from the last ones. The caller holds the lock of the
// governance. The trail gets a digest of the addresses that nobody can compute who only guesses them.
export async function keep(
  { vault, messages }: Pick<Ceremony, "vault" | "messages">,
  tx: PoolClient,
  by: Pick<Fact, "actor_type" | "actor_id">,
  given: { readonly anchor: string; readonly contacts: readonly string[] },
  now: Date,
  correlation: string,
) {
  const { rows } = await tx.query<Kept>(
    "SELECT revision,anchor,contacts FROM platform.recovery_settings ORDER BY revision DESC LIMIT 1",
  );
  const last = rows[0],
    contacts = listed(given.contacts);
  // Nothing, when the secret that sealed it is gone. Nobody knows then whether it is the same list, so
  // it counts as another one.
  const former = last && vault.open<string[]>(purpose, String(last.revision), last.contacts);
  const digest = (list: readonly string[]) =>
    "hmac-sha256:" + Buffer.from(vault.mac(purpose, ...list), "base64url").toString("hex");
  const changes = [
    { field: "key", from: last?.anchor ?? null, to: given.anchor },
    { field: "contacts", from: former ? digest(former) : null, to: digest(contacts) },
  ].filter((c) => c.from !== c.to);
  if (!changes.length) return;
  const revision = (last?.revision ?? 0) + 1,
    audit = uuid();
  await tx.query(
    `INSERT INTO platform.recovery_settings (revision,anchor,contacts,adopted_at,audit_id)
 VALUES ($1,$2,$3,$4,$5)`,
    [revision, given.anchor, vault.seal(purpose, String(revision), contacts), now, audit],
  );
  await append(
    tx,
    {
      ...by,
      action: "owner_decision.adopt",
      outcome: "allowed",
      policy_version: version,
      target_type: "owner_decision",
      target: "recovery_settings",
      details: { revision, contacts: contacts.length, changes },
      correlation_id: correlation,
    },
    now,
    audit,
  );
  const names: readonly string[] = changes.map((c) => c.field);
  const change = !last
    ? "The first key and the first contacts"
    : names.length > 1
      ? "Another key and other contacts"
      : names.includes("key")
        ? "Another key"
        : "Other contacts";
  await tell(tx, messages, former ?? [], {
    template: "staff.recovery_changed",
    event: audit,
    values: { change, time: now.toISOString() },
  });
}
