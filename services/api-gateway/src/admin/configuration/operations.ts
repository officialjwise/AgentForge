import type { Operation } from "../../api/operation";
import {
  body,
  id,
  integer,
  list,
  named,
  note,
  nullable,
  oneOf,
  page,
  record,
  revision,
  text,
  time,
} from "../../api/schema";
import { periods } from "../decisions";
import { action, actionClass, colleague, reason, settled, verb } from "../schemas";
const tag = "Configuration";
const setting_key = {
  type: "string",
  pattern: "^[a-z_]+(\\.[a-z_]+)+$",
  maxLength: 80,
} as const;
const value = { type: ["integer", "boolean"] } as const;
const direction = oneOf("stricter", "looser", "on", "off");
export const setting = named(
  "PlatformSetting",
  record({
    key: setting_key,
    title: text(80),
    description: text(300),
    group: oneOf("staff", "approvals", "support", "customers", "features", "maintenance"),
    // A flag switches a feature. It never decides what somebody may do.
    kind: oneOf("policy", "flag", "sensitive_flag", "maintenance"),
    type: oneOf("integer", "boolean"),
    unit: nullable(oneOf("minutes", "hours", "days")),
    minimum: nullable(integer(0, 1000000)),
    maximum: nullable(integer(0, 1000000)),
    default_value: value,
    value,
    // 1 is the built-in value. Name it in If-Match when you change the setting.
    revision,
    changed_at: nullable(time),
    changed_by: nullable(colleague),
    // Which way it can be changed from here, what that needs, and what you can do about it.
    ways: list(record({ direction, action, class: actionClass, can: nullable(verb) }), 2),
    open_requests: list(id("apr"), 100),
  }),
);
const reads = { method: "GET", tag, access: "user", status: 200 } as const;
export const listSettings = {
  ...reads,
  id: "listPlatformSettings",
  path: "/admin/v1/configuration",
  summary: "List the settings of the platform",
  description:
    "Every setting has a built-in value and bounds that nobody can leave. What must never be switched off is no setting: tenant isolation, the integrity of evidence, mandatory approvals and the audit trail. owner_decisions are periods that the owner of the platform sets for the deployment, never here. Without one, everything that needs it is refused. Every value they had stands in the audit trail as owner_decision.adopt.",
  duty: "configuration.read",
  response: named(
    "PlatformConfiguration",
    record({
      data: list(setting),
      owner_decisions: list(
        record({
          name: oneOf(...periods),
          title: text(80),
          unit: oneOf("minutes"),
          value: nullable(integer(1, 32767)),
          // Since when it counts. Null: nothing has relied on this value yet.
          revision: nullable(revision),
          adopted_at: nullable(time),
          effect: text(300),
        }),
        10,
      ),
    }),
  ),
} as const satisfies Operation;
export const getSetting = {
  ...reads,
  id: "getPlatformSetting",
  path: "/admin/v1/configuration/{setting_key}",
  summary: "Read a setting",
  duty: "configuration.read",
  params: { setting_key },
  response: setting,
} as const satisfies Operation;
export const listRevisions = {
  ...reads,
  id: "listPlatformSettingRevisions",
  path: "/admin/v1/configuration/{setting_key}/revisions",
  summary: "List every value that a setting ever had",
  description: "The newest first. The last one is the built-in value, which nobody has set.",
  duty: "configuration.read",
  paged: true,
  params: { setting_key },
  response: page(
    "PlatformSettingRevisionPage",
    named(
      "PlatformSettingRevision",
      record({
        revision,
        value,
        // The former revision whose value was brought back.
        restored_from: nullable(revision),
        changed_by: nullable(colleague),
        approved_by: nullable(colleague),
        approval_id: nullable(id("apr")),
        reason: nullable(text(500)),
        changed_at: nullable(time),
      }),
    ),
  ),
} as const satisfies Operation;
export const compareSettings = {
  ...reads,
  id: "comparePlatformConfiguration",
  path: "/admin/v1/configuration/comparison",
  summary: "Compare the configuration at two moments",
  description: "Without until the second moment is now. Settings that did not change are left out.",
  duty: "configuration.read",
  query: { since: time, until: time },
  response: named(
    "PlatformConfigurationComparison",
    record({
      since: time,
      until: time,
      changes: list(
        record({
          key: setting_key,
          title: text(80),
          from: value,
          from_revision: revision,
          to: value,
          to_revision: revision,
        }),
      ),
    }),
  ),
} as const satisfies Operation;
export const previewSetting = {
  method: "POST",
  tag,
  access: "user",
  status: 200,
  id: "previewPlatformSetting",
  path: "/admin/v1/configuration/{setting_key}/preview",
  summary: "Check a new value without setting it",
  description:
    "Says whether the value is allowed, which way it goes, and what would become of a request: executed at once, proposed to somebody else, held back until it can be done alone, or refused.",
  duty: "configuration.read",
  params: { setting_key },
  body: body({ value }),
  response: named(
    "PlatformSettingPreview",
    record({
      key: setting_key,
      from: value,
      to: value,
      revision,
      direction: nullable(direction),
      action: nullable(action),
      class: nullable(actionClass),
      outcome: oneOf("executed", "proposed", "held", "refused", "unchanged"),
      // Why it would be refused. Nothing when your roles do not allow it.
      reason: nullable(text(60)),
    }),
  ),
} as const satisfies Operation;
const changes = {
  method: "POST",
  tag,
  access: "user",
  status: 200,
  idempotent: true,
  revision: true,
  params: { setting_key },
  duty: [
    "policy.tighten",
    "policy.broaden",
    "flag.change",
    "flag.sensitive.change",
    "maintenance.start",
    "maintenance.end",
  ],
  response: settled,
} as const;
export const changeSetting = {
  ...changes,
  id: "changePlatformSetting",
  path: "/admin/v1/configuration/{setting_key}/change",
  summary: "Change a setting",
  description:
    "Making a rule stricter happens at once and is reviewed afterwards. Loosening one takes a second person. A setting that customers feel counts from the next request on. If-Match names the revision that you have seen.",
  body: body({ value, reason }),
} as const satisfies Operation;
export const rollBackSetting = {
  ...changes,
  id: "rollBackPlatformSetting",
  path: "/admin/v1/configuration/{setting_key}/rollback",
  summary: "Bring back a former value of a setting",
  description:
    "The former value becomes a new revision, so the history stays complete. It needs what any change in that direction needs.",
  body: body({ revision, reason }),
} as const satisfies Operation;
const notice_id = id("ntc");
const message = { ...note(1000), minLength: 1 } as const;
const kind = oneOf("announcement", "maintenance", "incident");
export const listNotices = {
  ...reads,
  id: "listPlatformNotices",
  path: "/admin/v1/notices",
  summary: "List the announcements to customers",
  duty: ["notice.publish", "notice.withdraw"],
  paged: true,
  response: page(
    "PlatformNoticePage",
    named(
      "PlatformNotice",
      record({
        id: notice_id,
        kind,
        title: text(120),
        message,
        starts_at: time,
        ends_at: nullable(time),
        state: oneOf("scheduled", "shown", "over", "withdrawn"),
        withdrawn_at: nullable(time),
        created_at: time,
      }),
    ),
  ),
} as const satisfies Operation;
const governed = {
  method: "POST",
  tag,
  access: "user",
  status: 200,
  idempotent: true,
  response: settled,
} as const;
export const publishNotice = {
  ...governed,
  id: "publishPlatformNotice",
  path: "/admin/v1/notices",
  summary: "Tell every customer something",
  description:
    "Signed-in customers see it between starts_at and ends_at. Without starts_at it is shown at once, without ends_at until it is withdrawn. When support asks for it, somebody else publishes it. An announcement of maintenance changes nothing by itself; the setting maintenance.customer_changes does.",
  duty: "notice.publish",
  body: body({ kind, title: text(120), message, starts_at: time, ends_at: time, reason }, [
    "starts_at",
    "ends_at",
  ]),
} as const satisfies Operation;
export const withdrawNotice = {
  ...governed,
  id: "withdrawPlatformNotice",
  path: "/admin/v1/notices/{notice_id}/withdraw",
  summary: "Withdraw an announcement",
  duty: "notice.withdraw",
  params: { notice_id },
  body: body({ reason }),
} as const satisfies Operation;
export const configurationOperations = [
  listSettings,
  compareSettings,
  getSetting,
  listRevisions,
  previewSetting,
  changeSetting,
  rollBackSetting,
  listNotices,
  publishNotice,
  withdrawNotice,
] as const;
