import type { Call } from "../../api/http";
import { paginate } from "../../api/paging";
import { unchanged, type Access, type Loader, type Scope } from "../../authz/access";
import { invalidField, refuse } from "../../common/errors/problem";
import { external } from "../../common/ids";
import {
  definition,
  effective,
  permitted,
  settings,
  type Bounds,
  type Key,
} from "../../settings/registry";
import type { changeSetting, listSettingChanges, listSettings } from "./operations";
type Definition = (typeof settings)[number];
type Value = string | number | null;
interface Row {
  key: string;
  revision: number;
  value: Value;
  reason: string | null;
  changed_by: string;
  changer: string | null;
  created_at: Date;
}
const columns = `r.key,r.revision,r.value,r.reason,r.changed_by,
 coalesce(u.display_name,u.name) AS changer,r.created_at
 FROM control.setting_revisions r LEFT JOIN control.users u ON u.id=r.changed_by
 WHERE r.organization_id=$1`;
const by = (r: Row) => ({ user_id: external("usr", r.changed_by), name: r.changer });
// A setting nobody has changed has revision 1, so the first change can name what it replaces.
const untouched = 1;
function view({ key }: Definition, r: Row | undefined, may: readonly string[], bounds: Bounds) {
  const d = definition(key, bounds);
  const number = d.type === "integer" ? d : undefined;
  const chosen = r !== undefined && r.value !== null && permitted(key, r.value, bounds);
  return {
    key: d.key,
    group: d.group,
    description: d.description,
    type: d.type,
    min: number?.min ?? null,
    max: number?.max ?? null,
    units: number?.units ?? null,
    allowed_values: d.type === "enum" ? [...d.allowed_values] : null,
    value: effective(key, r?.value, bounds),
    default_value: d.default_value,
    source: chosen ? ("organization" as const) : ("default" as const),
    override: d.override,
    can_write: may.includes(d.write_permission),
    effect: d.effect,
    revision: r?.revision ?? untouched,
    updated_at: r?.created_at.toISOString() ?? null,
    updated_by: r ? by(r) : null,
  };
}
// Too high is a refusal by the platform's policy. Anything else that does not fit is a mistake.
function allowed(key: Key, value: string | number, bounds: Bounds) {
  const d = definition(key, bounds);
  if (d.type === "integer" && Number.isInteger(value) && (value as number) > d.max)
    throw refuse("policy.denied", "exceeds_restriction");
  if (!permitted(key, value, bounds)) throw invalidField("/value");
}
async function current(s: Scope) {
  const { rows } = await s.tx.query<Row>(
    "SELECT DISTINCT ON (r.key) " + columns + " ORDER BY r.key,r.revision DESC",
    [s.organization.id],
  );
  return new Map(rows.map((r) => [r.key as Key, r]));
}
const known = (key: string) => settings.find((d) => d.key === key);
const exists =
  (d: Definition | undefined): Loader =>
  async () =>
    d && {};
export class Settings {
  constructor(private readonly access: Access) {}
  list(call: Call<typeof listSettings>) {
    return this.access.run(call, async (s) => {
      const rows = await current(s),
        may = s.permissions();
      return {
        data: settings.map((d) => view(d, rows.get(d.key), may, s.organization.bounds)),
        page: { next_cursor: null, has_more: false },
      };
    });
  }
  change(call: Call<typeof changeSetting>) {
    const d = known(call.params.setting_key),
      { value, reason } = call.body;
    return this.access.run(
      call,
      async (s) => {
        const setting = d!,
          { bounds } = s.organization,
          before = (await current(s)).get(setting.key);
        unchanged(before?.revision ?? untouched, call.revision);
        if (value !== null) allowed(setting.key, value, bounds);
        await s.tx.query(
          `INSERT INTO control.setting_revisions
 (tenant_id,organization_id,key,revision,value,changed_by,reason) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            s.tenant,
            s.organization.id,
            setting.key,
            (before?.revision ?? untouched) + 1,
            value === null ? null : JSON.stringify(value),
            s.actor,
            reason || null,
          ],
        );
        await s.audit("setting.changed", "setting", setting.key, {
          from: effective(setting.key, before?.value, bounds),
          to: effective(setting.key, value, bounds),
          source: value === null ? "default" : "organization",
        });
        return view(setting, (await current(s)).get(setting.key), s.permissions(), bounds);
      },
      exists(d),
      d?.write_permission,
    );
  }
  changes(call: Call<typeof listSettingChanges>) {
    const d = known(call.params.setting_key);
    return this.access.run(
      call,
      (s) =>
        paginate(
          this.access.cfg,
          call,
          async (after, limit) =>
            (
              await s.tx.query<Row>(
                "SELECT " +
                  columns +
                  ` AND r.key=$2 AND ($3::integer IS NULL OR r.revision<$3)
 ORDER BY r.revision DESC LIMIT $4`,
                [s.organization.id, d!.key, after, limit],
              )
            ).rows,
          (r) => String(r.revision),
          (r) => ({
            revision: r.revision,
            value: r.value,
            reason: r.reason,
            changed_by: by(r),
            changed_at: r.created_at.toISOString(),
          }),
        ),
      exists(d),
    );
  }
}
