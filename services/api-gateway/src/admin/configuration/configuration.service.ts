import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { invalidField } from "../../common/errors/problem";
import { external, uuid } from "../../common/ids";
import { instant } from "../../common/time";
import { openAbout } from "../approvals/approvals.service";
import type { Desk, Duty } from "../authz/desk";
import { allowed, rules } from "../authz/engine";
import type { Decisions } from "../decisions";
import type { Governance } from "../governance";
import { last } from "../ports/customers";
import * as port from "../ports/settings";
import {
  actionFor,
  definition,
  direction,
  effective,
  fits,
  keys,
  type Direction,
  type Key,
  type Revision,
  type Value,
} from "../settings";
import { colleagueOf } from "../staff/people";
import { keyOf } from "./handlers";
import type {
  changeSetting,
  compareSettings,
  getSetting,
  listNotices,
  listRevisions,
  listSettings,
  previewSetting,
  publishNotice,
  rollBackSetting,
  withdrawNotice,
} from "./operations";
interface Row {
  readonly key: Key;
  readonly revision: number;
  readonly value: Value;
  readonly restored_from: number | null;
  readonly changed_by: string | null;
  readonly changer: string | null;
  readonly approved_by: string | null;
  readonly approver: string | null;
  readonly approval_id: string | null;
  readonly reason: string | null;
  readonly changed_at: Date | null;
}
const columns = `r.key,r.revision,r.value,r.restored_from,r.changed_by,
 coalesce(c.display_name,c.name) AS changer,r.approved_by,coalesce(a.display_name,a.name) AS approver,
 r.approval_id,r.reason,r.changed_at`;
const joined = `platform.setting_revisions r JOIN platform.users c ON c.id=r.changed_by
 LEFT JOIN platform.users a ON a.id=r.approved_by`;
// The value that nobody has set.
const builtIn = (key: Key): Row => ({
  key,
  revision: 1,
  value: definition(key).default_value,
  restored_from: null,
  changed_by: null,
  changer: null,
  approved_by: null,
  approver: null,
  approval_id: null,
  reason: null,
  changed_at: null,
});
const doing = ["change", "execute", "propose"] as const;
export class ConfigurationService {
  constructor(
    private readonly desk: Desk,
    private readonly governance: Governance,
    private readonly decisions: Decisions,
  ) {}
  private async wire(d: Duty, { key, value, revision }: Revision) {
    const s = definition(key);
    const { rows } =
      revision === 1
        ? { rows: [] }
        : await d.tx.query<Row>(
            `SELECT ${columns} FROM ${joined} WHERE r.key=$1 AND r.revision=$2`,
            [key, revision],
          );
    const ways: Direction[] =
      s.type === "boolean"
        ? [value ? "off" : "on"]
        : [
            ...(Number(value) > s.minimum ? (["stricter"] as const) : []),
            ...(Number(value) < s.maximum ? (["looser"] as const) : []),
          ];
    const by = rows[0];
    return {
      key,
      title: s.title,
      description: s.description,
      group: s.group,
      kind: s.kind,
      type: s.type,
      unit: s.type === "integer" ? s.unit : null,
      minimum: s.type === "integer" ? s.minimum : null,
      maximum: s.type === "integer" ? s.maximum : null,
      default_value: s.default_value,
      value,
      revision,
      changed_at: by?.changed_at?.toISOString() ?? null,
      changed_by: by?.changed_by ? colleagueOf(by.changed_by, by.changer) : null,
      ways: ways.map((way) => {
        const action = actionFor(key, way);
        return {
          direction: way,
          action,
          class: rules[action].class,
          can: allowed(action, d.roles, doing)?.verb ?? null,
        };
      }),
      open_requests: await openAbout(d, key),
    };
  }
  list(call: Call<typeof listSettings>) {
    return this.desk.run(call, async (d) => {
      const data = [];
      for (const now of (await effective(d.tx)).values()) data.push(await this.wire(d, now));
      return { data, owner_decisions: await this.decisions.view(d.tx) };
    });
  }
  read(call: Call<typeof getSetting>) {
    return this.desk.run(call, async (d) =>
      this.wire(d, (await effective(d.tx)).get(keyOf(call.params.setting_key))!),
    );
  }
  revisions(call: Call<typeof listRevisions>) {
    return this.desk.run(call, (d) => {
      const key = keyOf(call.params.setting_key);
      return paginate(
        this.desk.cfg,
        call,
        async (after, limit) => {
          const { rows } = await d.tx.query<Row>(
            `SELECT ${columns} FROM ${joined} WHERE r.key=$1 AND r.revision<$2
 ORDER BY r.revision DESC LIMIT $3`,
            [key, after ?? 2147483647, limit],
          );
          return rows.length < limit && after !== "1" ? [...rows, builtIn(key)] : rows;
        },
        (r) => String(r.revision),
        (r) => ({
          revision: r.revision,
          value: r.value,
          restored_from: r.restored_from,
          changed_by: r.changed_by ? colleagueOf(r.changed_by, r.changer) : null,
          approved_by: r.approved_by ? colleagueOf(r.approved_by, r.approver) : null,
          approval_id: r.approval_id && external("apr", r.approval_id),
          reason: r.reason,
          changed_at: r.changed_at?.toISOString() ?? null,
        }),
      );
    });
  }
  compare(call: Call<typeof compareSettings>) {
    return this.desk.run(call, async (d) => {
      const { since } = call.query;
      if (!since) throw invalidField("/since");
      const from = instant(since, "/since"),
        until = call.query.until ? instant(call.query.until, "/until") : d.now;
      if (until < from) throw invalidField("/until");
      const at = async (moment: Date) => {
        const { rows } = await d.tx.query<Revision>(
          `SELECT r.key,r.revision,r.value FROM unnest($1::text[]) k,LATERAL (
  SELECT s.key,s.revision,s.value FROM platform.setting_revisions s WHERE s.key=k AND s.changed_at<=$2
  ORDER BY s.revision DESC LIMIT 1) r`,
          [keys, moment],
        );
        return new Map(rows.map((r) => [r.key, r]));
      };
      const [before, after] = [await at(from), await at(until)];
      return {
        since: from.toISOString(),
        until: until.toISOString(),
        changes: keys.flatMap((key) => {
          const a = before.get(key) ?? builtIn(key),
            b = after.get(key) ?? builtIn(key);
          return a.revision === b.revision
            ? []
            : [
                {
                  key,
                  title: definition(key).title,
                  from: a.value,
                  from_revision: a.revision,
                  to: b.value,
                  to_revision: b.revision,
                },
              ];
        }),
      };
    });
  }
  preview(call: Call<typeof previewSetting>) {
    return this.desk.run(
      call,
      async (d) => {
        const key = keyOf(call.params.setting_key);
        const { value: to } = call.body;
        if (!fits(key, to)) throw invalidField("/value");
        const { value: from, revision } = (await effective(d.tx)).get(key)!;
        const way = direction(key, from, to);
        const base = { key, from, to, revision, direction: way ?? null };
        if (!way)
          return {
            ...base,
            action: null,
            class: null,
            outcome: "unchanged" as const,
            reason: null,
          };
        const action = actionFor(key, way);
        const next = await this.governance.forecast(d, action);
        return { ...base, action, class: rules[action].class, ...next };
      },
      // It says what a change would do and changes nothing.
      { wanted: ["read"] },
    );
  }
  change(call: Call<typeof changeSetting>) {
    return this.governance.request(call, "configuration.change", {
      ...call.params,
      seen: call.revision!,
      value: call.body.value,
    });
  }
  rollBack(call: Call<typeof rollBackSetting>) {
    return this.governance.request(call, "configuration.rollback", {
      ...call.params,
      seen: call.revision!,
      former: call.body.revision,
    });
  }
  notices(call: Call<typeof listNotices>) {
    return this.desk.run(
      call,
      (d) =>
        paginate(
          this.desk.cfg,
          call,
          (after, limit) => port.notices(d.tx, after ?? last, limit),
          (n) => n.id,
          (n) => ({
            id: external("ntc", n.id),
            kind: n.kind,
            title: n.title,
            message: n.message,
            starts_at: n.starts_at.toISOString(),
            ends_at: n.ends_at?.toISOString() ?? null,
            state: n.withdrawn_at
              ? ("withdrawn" as const)
              : n.starts_at > d.now
                ? ("scheduled" as const)
                : n.ends_at && n.ends_at <= d.now
                  ? ("over" as const)
                  : ("shown" as const),
            withdrawn_at: n.withdrawn_at?.toISOString() ?? null,
            created_at: n.created_at.toISOString(),
          }),
        ),
      { looking: true },
    );
  }
  publish(call: Call<typeof publishNotice>) {
    const { reason: _, ...notice } = call.body;
    return this.governance.request(call, "notice.publish", {
      ...notice,
      notice_id: external("ntc", uuid()),
    });
  }
  withdraw(call: Call<typeof withdrawNotice>) {
    return this.governance.request(call, "notice.withdraw", call.params);
  }
}
