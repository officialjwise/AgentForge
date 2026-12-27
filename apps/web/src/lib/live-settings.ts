import type { Setting, SettingGroup, SettingValue } from "@/api/settings";

/**
 * Words for the organization settings the server has (`services/api-gateway/src/settings/registry.ts`),
 * as the approved Settings → General panel draws them. Limits, defaults, units and descriptions
 * come from the server's items, never from here. A key the server adds later is shown by its key
 * and the server's description until it has words here.
 */

export interface SettingCopy {
  label: string;
  /** Words for an enum's values. */
  values?: Readonly<Record<string, string>>;
}

export const SETTING_COPY: Readonly<Record<string, SettingCopy>> = {
  "invitation.expiry": { label: "Invitation expiry" },
  "auth.mfa.requirement": {
    label: "Second factor required for",
    values: { privileged_roles: "Privileged roles", everyone: "Everyone" },
  },
  "auth.session.absolute_lifetime": { label: "Longest session" },
  "auth.session.idle_timeout": { label: "Idle sign-out" },
  "auth.step_up.max_age": { label: "Second factor counts as fresh for" },
};

/** The groups as General shows them, in order: the anchor, title and description of each. */
export const SETTING_GROUPS: readonly {
  group: SettingGroup;
  id: string;
  title: string;
  description: string;
}[] = [
  {
    group: "members",
    id: "defaults",
    title: "Organization defaults",
    description: "What new invitations start with.",
  },
  {
    group: "security",
    id: "security",
    title: "Security policy",
    description: "Rules every member’s sign-in must meet in this organization.",
  },
];

export const SETTING_EFFECTS: Readonly<Record<Setting["effect"], string>> = {
  immediate: "Takes effect immediately.",
  next_run: "Takes effect for the next task run.",
  restart: "Takes effect when the service next starts.",
};

export function settingLabel(setting: Pick<Setting, "key">): string {
  return SETTING_COPY[setting.key]?.label ?? setting.key;
}

/** A value in words: an enum's label, or the number with its units. */
export function settingValueText(
  setting: Pick<Setting, "key" | "type" | "units">,
  value: SettingValue,
): string {
  if (setting.type === "enum")
    return SETTING_COPY[setting.key]?.values?.[String(value)] ?? String(value);
  return setting.units ? `${value} ${setting.units}` : String(value);
}

/** The limits in words, for the row's hint: "1 to 7 days.", or nothing for an enum. */
export function settingRangeText(
  setting: Pick<Setting, "type" | "min" | "max" | "units">,
): string | null {
  if (setting.type !== "integer" || setting.min === null || setting.max === null) return null;
  return `${setting.min} to ${setting.max}${setting.units ? ` ${setting.units}` : ""}.`;
}

/**
 * What is wrong with a value before it is sent, from the server's own limits: a whole number within
 * min and max, or one of the allowed values. Null when it can be sent. The server checks again and
 * has the last word (a stricter platform limit, for one).
 */
export function settingValueError(
  setting: Pick<Setting, "type" | "min" | "max" | "allowed_values">,
  value: SettingValue,
): string | null {
  if (setting.type === "enum") {
    return setting.allowed_values?.includes(String(value)) ? null : "Choose one of the options.";
  }
  if (typeof value !== "number" || !Number.isInteger(value)) return "Enter a whole number.";
  if (
    (setting.min !== null && value < setting.min) ||
    (setting.max !== null && value > setting.max)
  ) {
    return `Enter a number from ${setting.min ?? "…"} to ${setting.max ?? "…"}.`;
  }
  return null;
}
