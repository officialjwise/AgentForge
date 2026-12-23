import type { Operation } from "../../api/operation";
import {
  body,
  flag,
  id,
  list,
  named,
  note,
  nullable,
  oneOf,
  page,
  person,
  record,
  revision,
  text,
  time,
} from "../../api/schema";
const tag = "Settings";
const org = { org_id: id("org") } as const;
// Any well-formed key. One that is no setting is not found, like everything else.
const setting = {
  ...org,
  setting_key: {
    type: "string",
    pattern: "^[a-z][a-z_]*(\\.[a-z][a-z_]*)+$",
    maxLength: 80,
  },
} as const;
const value = { type: ["integer", "string"], maxLength: 40 } as const;
const number = nullable({ type: "integer" } as const);
export const settingView = named(
  "Setting",
  record({
    key: setting.setting_key,
    group: oneOf("members", "security"),
    description: text(300),
    type: oneOf("integer", "enum"),
    // The platform's bounds. For an integer min and max, for an enum the allowed values.
    min: number,
    max: number,
    units: nullable(text(20)),
    allowed_values: nullable(list(text(40), 20)),
    value,
    default_value: value,
    // Where the value comes from. default: the organization has not chosen one.
    source: oneOf("default", "organization"),
    // restrict_only: an organization can be stricter than the platform and never looser.
    override: oneOf("locked", "restrict_only", "allowed"),
    can_write: flag,
    effect: oneOf("immediate", "next_run", "restart"),
    revision,
    updated_at: nullable(time),
    updated_by: nullable(person),
  }),
);
export const listSettings = {
  id: "listSettings",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/settings",
  tag,
  summary: "List the settings of an organization",
  description: "All of them, always on one page. A setting nobody has changed has revision 1.",
  access: "user",
  action: "setting.read",
  status: 200,
  params: org,
  response: page("SettingPage", settingView),
} as const satisfies Operation;
export const changeSetting = {
  id: "changeSetting",
  method: "PUT",
  path: "/api/v1/orgs/{org_id}/settings/{setting_key}",
  tag,
  summary: "Change one setting",
  description:
    "Null goes back to the platform's value. A value looser than the platform allows is refused as policy.denied with reason exceeds_restriction. The security group needs the permission named here and a recent second factor; every other group needs setting.write.general.",
  access: "user",
  action: "setting.write.security",
  status: 200,
  exclusive: true,
  params: setting,
  body: named("ChangeSetting", body({ value: nullable(value), reason: note(500) }, ["reason"])),
  response: settingView,
  revision: true,
  errors: ["policy.denied"],
} as const satisfies Operation;
export const listSettingChanges = {
  id: "listSettingChanges",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/settings/{setting_key}/revisions",
  tag,
  summary: "List the changes of one setting",
  description: "The newest first. A null value went back to the platform's value.",
  access: "user",
  action: "audit.read",
  status: 200,
  params: setting,
  paged: true,
  response: page(
    "SettingChangePage",
    named(
      "SettingChange",
      record({
        revision,
        value: nullable(value),
        reason: nullable(note(500)),
        changed_by: person,
        changed_at: time,
      }),
    ),
  ),
} as const satisfies Operation;
export const settingOperations = [listSettings, changeSetting, listSettingChanges] as const;
