// The settings an organization can change. Every one is restrict_only: an organization can make
// the platform's rule stricter and never looser. Security invariants are not settings at all.
import type { Definition } from "@agentforge/contracts/settings/v1";
import { published } from "./platform";
const shared = {
  owner: "identity",
  kind: "policy",
  scopes: ["organization"],
  precedence: ["platform", "organization"],
  read_permission: "setting.read",
  approval_class: "B",
  audit_policy: "always",
  lifecycle: "active",
  nullable: false,
  override: "restrict_only",
} as const;
export const settings = [
  {
    ...shared,
    key: "auth.mfa.requirement",
    group: "security",
    description:
      "Who must use a second factor. Privileged roles always need one before they change anything.",
    type: "enum",
    allowed_values: ["privileged_roles", "everyone"],
    default_value: "privileged_roles",
    write_permission: "setting.write.security",
    validation: "One of the listed values. Only everyone is stricter than the default.",
    effect: "immediate",
  },
  {
    ...shared,
    key: "auth.session.absolute_lifetime",
    group: "security",
    description: "Hours until a browser session ends, however active it is.",
    type: "integer",
    min: 1,
    max: 12,
    units: "hours",
    default_value: 12,
    write_permission: "setting.write.security",
    validation: "A whole number of hours, no more than the platform allows.",
    effect: "immediate",
  },
  {
    ...shared,
    key: "auth.session.idle_timeout",
    group: "security",
    description: "Minutes without activity until a browser session ends.",
    type: "integer",
    min: 5,
    max: 30,
    units: "minutes",
    default_value: 30,
    write_permission: "setting.write.security",
    validation: "A whole number of minutes, no more than the platform allows.",
    effect: "immediate",
  },
  {
    ...shared,
    key: "auth.step_up.max_age",
    group: "security",
    description: "Minutes for which a second factor counts as fresh for a sensitive action.",
    type: "integer",
    min: 1,
    max: 15,
    units: "minutes",
    default_value: 15,
    write_permission: "setting.write.security",
    validation: "A whole number of minutes, no more than the platform allows.",
    effect: "immediate",
  },
  {
    ...shared,
    key: "invitation.expiry",
    group: "members",
    description: "Days until an invitation can no longer be accepted.",
    type: "integer",
    min: 1,
    max: 7,
    units: "days",
    default_value: 7,
    write_permission: "setting.write.general",
    validation: "A whole number of days, no more than the platform allows.",
    effect: "immediate",
  },
] as const satisfies readonly Definition[];
export type Key = (typeof settings)[number]["key"];
type Of<K extends Key> = Extract<(typeof settings)[number], { key: K }>;
export type SettingValue<K extends Key> =
  Of<K> extends { allowed_values: readonly (infer E)[] } ? E : number;
type Choice = Extract<(typeof settings)[number], { type: "enum" }>;
type Amount = Extract<(typeof settings)[number], { type: "integer" }>;
export type Rule =
  | Choice
  | (Omit<Amount, "max" | "default_value"> & {
      readonly max: number;
      readonly default_value: number;
    });
// The platform can make its own rule stricter while it runs. These are the rows of
// control.platform_settings that say so, by key.
export type Bounds = Readonly<Record<string, unknown>> | null | undefined;
const bounded = "customer.";
export const boundKeys = Object.keys(published).filter((k) => k.startsWith(bounded));
// The rule as it counts now.
export function definition(key: Key, bounds?: Bounds): Rule {
  const d = settings.find((s) => s.key === key)!;
  if (d.type !== "integer") return d;
  const lowered = bounds?.[bounded + key];
  const max =
    typeof lowered === "number" && Number.isInteger(lowered) && lowered >= d.min && lowered < d.max
      ? lowered
      : d.max;
  return { ...d, max, default_value: Math.min(d.default_value, max) };
}
// The most that the product ever allows, whatever the platform has set.
export const ceiling = (key: Amount["key"]) =>
  settings.find((s): s is Amount => s.key === key)!.max;
// Whether a value is allowed. The bounds are the platform's rule, so passing them also means that
// the value is not looser than the platform's.
export function permitted(key: Key, value: unknown, bounds?: Bounds) {
  const d = definition(key, bounds);
  return d.type === "integer"
    ? Number.isInteger(value) && (value as number) >= d.min && (value as number) <= d.max
    : (d.allowed_values as readonly unknown[]).includes(value);
}
// A stored value that is no longer permitted falls back to the platform's rule.
export function effective<K extends Key>(
  key: K,
  stored: unknown,
  bounds?: Bounds,
): SettingValue<K> {
  return (
    stored !== null && stored !== undefined && permitted(key, stored, bounds)
      ? stored
      : definition(key, bounds).default_value
  ) as SettingValue<K>;
}
