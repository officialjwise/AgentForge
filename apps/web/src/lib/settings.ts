import type { Scope, SettingDef, WriterRole } from "@/fixtures/settings";

/**
 * Settings evaluation: effective values, their source, and whether a proposed change is accepted.
 *
 * This is the rule set the interface needs in order to explain a value (where it came from, whether
 * it is inherited or overridden, why it is locked) and to describe the outcome of a change. In the
 * product the SERVER enforces every one of these rules and the client only displays the result
 * (design section 2: enforce isolation, locks, restrictive bounds and entitlements server-side).
 * While the 3A API does not exist, the fixture screens call `evaluateChange` to show what a
 * rejection looks like, and label it as a simulated server response. It is never authorization.
 */
export type SettingValue = string | number | boolean;
export type ValueSource = "default" | "platform" | "organization" | "user";

export interface EffectiveValue {
  value: SettingValue;
  source: ValueSource;
  /** True when a personal override is set. */
  overridden: boolean;
  /** True when a higher-priority layer fixes the value and lower layers cannot change it. */
  locked: boolean;
  /** The value the next layer down would use if the override were removed. */
  inheritedValue: SettingValue;
  inheritedFrom: ValueSource;
}

/** Computes the effective value: default < platform < organization < user, with locks flowing down. */
export function resolveEffective(
  def: SettingDef,
  userOverride: SettingValue | undefined,
): EffectiveValue {
  let value: SettingValue = def.default;
  let source: ValueSource = "default";
  let locked = false;

  const platform = def.layers.platform;
  const organization = def.layers.organization;

  if (platform) {
    value = platform.value;
    source = "platform";
    locked = Boolean(platform.locked);
  }
  if (!locked && organization) {
    value = organization.value;
    source = "organization";
    locked = Boolean(organization.locked);
  }
  const inheritedValue = value;
  const inheritedFrom = source;
  if (!locked && userOverride !== undefined && def.permittedScopes.includes("user")) {
    value = userOverride;
    source = "user";
  }
  return {
    value,
    source,
    overridden: source === "user",
    locked,
    inheritedValue,
    inheritedFrom,
  };
}

export type ChangeRejection =
  | "scope_not_permitted"
  | "forbidden"
  | "locked"
  | "invalid_value"
  | "exceeds_restriction"
  | "stale_revision";

export type ChangeResult =
  | {
      ok: true;
      key: string;
      scope: Scope;
      oldValue: SettingValue;
      newValue: SettingValue;
      effect: SettingDef["effect"];
    }
  | { ok: false; code: ChangeRejection; message: string };

export interface ChangeRequest {
  def: SettingDef;
  role: WriterRole;
  scope: Scope;
  value: SettingValue;
  /** The value now in effect at that scope, shown as the "old" value. */
  currentValue: SettingValue;
  expectedRevision: number;
  currentRevision: number;
}

function validShape(def: SettingDef, value: SettingValue): boolean {
  if (def.type === "boolean") return typeof value === "boolean";
  if (def.type === "enum")
    return typeof value === "string" && Boolean(def.allowed?.includes(value));
  if (typeof value !== "number" || !Number.isInteger(value)) return false;
  if (def.allowed) return def.allowed.includes(value);
  if (def.bounds) return value >= def.bounds.min && value <= def.bounds.max;
  return true;
}

/** Decides a proposed change. Rules run in a fixed order so the reported reason is stable. */
export function evaluateChange(request: ChangeRequest): ChangeResult {
  const { def, role, scope, value } = request;

  if (!def.permittedScopes.includes(scope)) {
    return {
      ok: false,
      code: "scope_not_permitted",
      message: `${def.key} cannot be set at the ${scope} scope.`,
    };
  }
  const writers = def.writers[scope] ?? [];
  if (!writers.includes(role)) {
    return {
      ok: false,
      code: "forbidden",
      message: `Your role (${role}) cannot change this setting at the ${scope} scope.`,
    };
  }
  const higherLocked =
    (scope !== "platform" && def.layers.platform?.locked) ||
    (scope === "user" && def.layers.organization?.locked);
  if (higherLocked) {
    return {
      ok: false,
      code: "locked",
      message: "A higher-priority scope has locked this setting.",
    };
  }
  if (request.expectedRevision !== request.currentRevision) {
    return {
      ok: false,
      code: "stale_revision",
      message: "These settings changed since you opened them. Reload to see the latest revision.",
    };
  }
  // As the settings API decides: a whole number above the higher scope's limit is that scope's
  // refusal (`exceeds_restriction`), not an invalid value.
  if (
    def.restriction &&
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > def.restriction.max
  ) {
    return { ok: false, code: "exceeds_restriction", message: def.restriction.reason };
  }
  if (!validShape(def, value)) {
    const range = def.bounds
      ? ` Allowed: ${def.bounds.min} to ${def.bounds.max}${def.unit ? ` ${def.unit}` : ""}.`
      : "";
    return {
      ok: false,
      code: "invalid_value",
      message: `That value is not valid for ${def.key}.${range}`,
    };
  }
  if (def.restriction && typeof value === "number" && value > def.restriction.max) {
    return { ok: false, code: "exceeds_restriction", message: def.restriction.reason };
  }
  return {
    ok: true,
    key: def.key,
    scope,
    oldValue: request.currentValue,
    newValue: value,
    effect: def.effect,
  };
}

export interface RegistryProblem {
  key: string;
  problem: string;
}

/** Registry hygiene (design section 2): duplicate keys, undocumented defaults, impossible bounds. */
export function validateRegistry(defs: readonly SettingDef[]): RegistryProblem[] {
  const problems: RegistryProblem[] = [];
  const seen = new Set<string>();
  // Dotted segments in camelCase (the preview's own keys) or snake_case (the settings API's keys,
  // whose contract pattern is ^[a-z][a-z_]*(\.[a-z][a-z_]*)+$).
  const keyShape = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$|^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;
  for (const def of defs) {
    if (!keyShape.test(def.key))
      problems.push({ key: def.key, problem: "key is not a namespaced dotted key" });
    if (seen.has(def.key)) problems.push({ key: def.key, problem: "duplicate key" });
    seen.add(def.key);
    if (!def.description.trim()) problems.push({ key: def.key, problem: "missing description" });
    if (!validShape(def, def.default))
      problems.push({ key: def.key, problem: "default is not a valid value" });
    if (def.permittedScopes.length === 0)
      problems.push({ key: def.key, problem: "no permitted scope" });
    for (const scope of Object.keys(def.writers)) {
      if (!def.permittedScopes.includes(scope as Scope)) {
        problems.push({ key: def.key, problem: `writers set for non-permitted scope ${scope}` });
      }
    }
    if (def.bounds && def.bounds.min > def.bounds.max)
      problems.push({ key: def.key, problem: "bounds min exceeds max" });
    if (def.type === "integer" && !def.unit)
      problems.push({ key: def.key, problem: "integer setting without units" });
  }
  return problems;
}
