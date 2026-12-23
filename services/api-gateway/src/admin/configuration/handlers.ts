// How a setting changes and what customers are told. Every value a setting ever had stays, and going
// back to one adds it again as the newest.
import { invalidField, Problem, refuse } from "../../common/errors/problem";
import { external, internal } from "../../common/ids";
import { instant } from "../../common/time";
import { published, type PublishedKey } from "../../settings/platform";
import type { Handler, Work } from "../governance";
import * as port from "../ports/settings";
import {
  actionFor,
  definition,
  direction,
  effective,
  fits,
  isKey,
  type Key,
  type Value,
} from "../settings";
interface Change {
  readonly setting_key: string;
  // The revision that whoever asked has seen.
  readonly seen: number;
  readonly value?: Value;
  // Brings back the value of this one.
  readonly former?: number;
}
export function keyOf(text: string): Key {
  if (!isKey(text)) throw new Problem("resource.not_found");
  return text;
}
async function wanted(w: Work, key: Key, p: Change): Promise<Value> {
  if (p.former === undefined) {
    if (!fits(key, p.value)) throw invalidField("/value");
    return p.value;
  }
  if (p.former === 1) return definition(key).default_value;
  const { rows } = await w.tx.query<{ value: unknown }>(
    "SELECT value FROM platform.setting_revisions WHERE key=$1 AND revision=$2",
    [key, p.former],
  );
  // A release can narrow the bounds, and then an old value is no choice any more.
  if (!rows[0] || !fits(key, rows[0].value)) throw invalidField("/revision");
  return rows[0].value;
}
const setting = (kind: string, title: string): Handler<Change> => ({
  kind,
  title,
  action: "policy.broaden",
  async prepare(w, p) {
    const key = keyOf(p.setting_key);
    const now = (await effective(w.tx)).get(key)!;
    if (now.revision !== p.seen) throw new Problem("precondition.failed");
    const value = await wanted(w, key, p);
    const way = direction(key, now.value, value);
    if (!way) throw refuse("resource.conflict", "already_done");
    return {
      target: { type: "setting", id: key, label: definition(key).title },
      action: actionFor(key, way),
      state: [now.revision, value],
      changes: [{ field: "value", from: String(now.value), to: String(value) }],
    };
  },
  async apply(w, p, plan) {
    const key = keyOf(p.setting_key);
    const value = await wanted(w, key, p),
      revision = p.seen + 1;
    await w.tx.query(
      `INSERT INTO platform.setting_revisions (key,revision,value,action,restored_from,changed_by,
 approved_by,approval_id,reason,changed_at) VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10)`,
      [
        key,
        revision,
        JSON.stringify(value),
        plan.action,
        p.former ?? null,
        w.requester,
        w.approver ?? null,
        w.approval ?? null,
        w.reason,
        w.now,
      ],
    );
    if (Object.hasOwn(published, key))
      await port.publish(w.tx, key as PublishedKey, revision, value, w.now);
    return { details: { revision, restored_from: p.former ?? null } };
  },
});
interface Announcement {
  readonly notice_id: string;
  readonly kind: port.Notice["kind"];
  readonly title: string;
  readonly message: string;
  readonly starts_at?: string;
  readonly ends_at?: string;
}
const publish: Handler<Announcement> = {
  kind: "notice.publish",
  title: "Publish an announcement",
  action: "notice.publish",
  adds: ["notice_id"],
  async prepare(w, p) {
    const from = p.starts_at ? instant(p.starts_at, "/starts_at") : w.now,
      until = p.ends_at && instant(p.ends_at, "/ends_at");
    if (until && (until <= from || until <= w.now)) throw invalidField("/ends_at");
    return {
      target: { type: "notice", id: p.notice_id, label: p.title },
      state: [],
      changes: [
        { field: "message", from: null, to: p.message.slice(0, 500) },
        ...(p.starts_at ? [{ field: "starts_at", from: null, to: p.starts_at }] : []),
        ...(p.ends_at ? [{ field: "ends_at", from: null, to: p.ends_at }] : []),
      ],
    };
  },
  async apply(w, p) {
    await port.announce(w.tx, {
      id: internal("ntc", p.notice_id)!,
      kind: p.kind,
      title: p.title,
      message: p.message,
      starts_at: p.starts_at ? new Date(p.starts_at) : w.now,
      ends_at: p.ends_at ? new Date(p.ends_at) : null,
      created_at: w.now,
    });
    return { details: { notice: p.kind } };
  },
};
const withdraw: Handler<{ notice_id: string }> = {
  kind: "notice.withdraw",
  title: "Withdraw an announcement",
  action: "notice.withdraw",
  async prepare(w, p) {
    const id = internal("ntc", p.notice_id);
    const found = id && (await port.notice(w.tx, id));
    if (!found) throw new Problem("resource.not_found");
    if (found.withdrawn_at) throw refuse("resource.conflict", "already_done");
    return {
      target: { type: "notice", id: external("ntc", found.id), label: found.title },
      state: [],
      changes: [{ field: "state", from: "published", to: "withdrawn" }],
    };
  },
  async apply(w, p) {
    await port.withdraw(w.tx, internal("ntc", p.notice_id)!, w.now);
    return {};
  },
};
export const configurationHandlers = [
  setting("configuration.change", "Change a platform setting"),
  setting("configuration.rollback", "Bring back a former platform setting"),
  publish,
  withdraw,
] as Handler<never>[];
