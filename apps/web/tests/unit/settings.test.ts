import { describe, expect, it } from "vitest";
import { settingRegistry, type SettingDef } from "@/fixtures/settings";
import { evaluateChange, resolveEffective, validateRegistry } from "@/lib/settings";

const byKey = (key: string): SettingDef => {
  const def = settingRegistry.find((entry) => entry.key === key);
  if (!def) throw new Error(`missing fixture setting ${key}`);
  return def;
};
const base = { expectedRevision: 7, currentRevision: 7 };

describe("registry hygiene", () => {
  it("has no problems (unique namespaced keys, valid defaults, units on integers)", () => {
    expect(validateRegistry(settingRegistry)).toEqual([]);
  });

  it("detects duplicate keys, bad defaults and writers on a scope that is not permitted", () => {
    const user = byKey("ui.theme");
    const bad: SettingDef[] = [
      user,
      user,
      { ...user, key: "ui.badDefault", default: "neon" },
      { ...user, key: "ui.badWriters", writers: { organization: ["admin"] } },
      { ...user, key: "nodots" },
    ];
    const problems = validateRegistry(bad).map((p) => `${p.key}: ${p.problem}`);
    expect(problems).toContain("ui.theme: duplicate key");
    expect(problems).toContain("ui.badDefault: default is not a valid value");
    expect(problems).toContain("ui.badWriters: writers set for non-permitted scope organization");
    expect(problems).toContain("nodots: key is not namespaced dotted camelCase");
  });
});

describe("resolveEffective", () => {
  it("uses the built-in default when no layer sets a value", () => {
    const eff = resolveEffective(byKey("ui.density"), undefined);
    expect(eff).toMatchObject({
      value: "comfortable",
      source: "default",
      overridden: false,
      locked: false,
    });
  });

  it("inherits the organization layer, and a personal override wins over it", () => {
    // Organization values live in each organization's data now; give the definition one here.
    const def: SettingDef = {
      ...byKey("tables.defaultPageSize"),
      layers: { organization: { value: 25 } },
    };
    expect(resolveEffective(def, undefined)).toMatchObject({
      value: 25,
      source: "organization",
      overridden: false,
    });
    const own = resolveEffective(def, 10);
    expect(own).toMatchObject({
      value: 10,
      source: "user",
      overridden: true,
      inheritedValue: 25,
      inheritedFrom: "organization",
    });
  });

  it("preserves an explicit false: a boolean override of false is an override, not unset", () => {
    const eff = resolveEffective(byKey("ui.sidebar.collapsed"), false);
    expect(eff).toMatchObject({ value: false, source: "user", overridden: true });
  });

  it("ignores a personal override when a higher scope has locked the value", () => {
    const locked: SettingDef = {
      ...byKey("ui.density"),
      layers: { platform: { value: "compact", locked: true } },
    };
    const eff = resolveEffective(locked, "comfortable");
    expect(eff).toMatchObject({
      value: "compact",
      source: "platform",
      locked: true,
      overridden: false,
    });
  });
});

describe("evaluateChange", () => {
  it("accepts a valid personal change and reports the effect", () => {
    const result = evaluateChange({
      ...base,
      def: byKey("ui.theme"),
      role: "member",
      scope: "user",
      value: "light",
      currentValue: "dark",
    });
    expect(result).toEqual({
      ok: true,
      key: "ui.theme",
      scope: "user",
      oldValue: "dark",
      newValue: "light",
      effect: "immediately",
    });
  });

  it("rejects a member changing an organization setting (forbidden)", () => {
    const result = evaluateChange({
      ...base,
      def: byKey("org.invitations.expiryDays"),
      role: "member",
      scope: "organization",
      value: 10,
      currentValue: 7,
    });
    expect(result).toMatchObject({ ok: false, code: "forbidden" });
  });

  it("rejects a value above a higher-priority restriction", () => {
    const platformCapped = evaluateChange({
      ...base,
      def: byKey("org.invitations.expiryDays"),
      role: "admin",
      scope: "organization",
      value: 20,
      currentValue: 7,
    });
    expect(platformCapped).toMatchObject({ ok: false, code: "exceeds_restriction" });
    const orgCapped = evaluateChange({
      ...base,
      def: byKey("tables.defaultPageSize"),
      role: "member",
      scope: "user",
      value: 50,
      currentValue: 25,
    });
    expect(orgCapped).toMatchObject({ ok: false, code: "exceeds_restriction" });
  });

  it("rejects a platform-locked setting at every scope", () => {
    const def = byKey("security.session.maxIdleMinutes");
    expect(
      evaluateChange({
        ...base,
        def,
        role: "owner",
        scope: "organization",
        value: 30,
        currentValue: 60,
      }),
    ).toMatchObject({ ok: false, code: "scope_not_permitted" });
    expect(
      evaluateChange({
        ...base,
        def,
        role: "owner",
        scope: "platform",
        value: 30,
        currentValue: 60,
      }),
    ).toMatchObject({ ok: false, code: "forbidden" });
  });

  it("rejects a stale revision before looking at the value", () => {
    const result = evaluateChange({
      def: byKey("org.invitations.expiryDays"),
      role: "admin",
      scope: "organization",
      value: 10,
      currentValue: 7,
      expectedRevision: 6,
      currentRevision: 7,
    });
    expect(result).toMatchObject({ ok: false, code: "stale_revision" });
  });

  it("rejects values of the wrong type, out of bounds, or not allowed", () => {
    const days = byKey("org.invitations.expiryDays");
    for (const value of [0, 31, 2.5, Number.NaN, "7"] as const) {
      expect(
        evaluateChange({
          ...base,
          def: days,
          role: "admin",
          scope: "organization",
          value,
          currentValue: 7,
        }),
      ).toMatchObject({ ok: false, code: "invalid_value" });
    }
    expect(
      evaluateChange({
        ...base,
        def: byKey("ui.theme"),
        role: "member",
        scope: "user",
        value: "neon",
        currentValue: "dark",
      }),
    ).toMatchObject({ ok: false, code: "invalid_value" });
    expect(
      evaluateChange({
        ...base,
        def: byKey("ui.sidebar.collapsed"),
        role: "member",
        scope: "user",
        value: "yes",
        currentValue: false,
      }),
    ).toMatchObject({ ok: false, code: "invalid_value" });
  });
});
