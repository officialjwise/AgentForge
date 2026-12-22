import { describe, expect, it } from "vitest";
import {
  direction,
  effectiveValue,
  governingRow,
  validateValue,
  type ConfigEntry,
} from "@/domain/config";
import { matrixRow } from "@/domain/matrix";
import { CONFIG } from "@/preview/fixtures-ops";
import { displayValue } from "@/components/screens/config/ConfigList";

const entry = (key: string): ConfigEntry => {
  const e = CONFIG.find((c) => c.key === key);
  if (!e) throw new Error(`fixture key ${key} missing`);
  return structuredClone(e);
};

describe("configuration registry", () => {
  it("gives every key one owner, a change effect and a governing row that exists in the matrix", () => {
    for (const c of CONFIG) {
      expect(c.ownerRole, c.key).toBeTruthy();
      expect(c.changeEffect, c.key).toBeTruthy();
      for (const row of [c.row, c.tightenRow, c.broadenRow])
        if (typeof row === "number") expect(() => matrixRow(row)).not.toThrow();
    }
  });

  it("records no value for the open owner decisions (OD-17, OD-18, OD-19, OD-21)", () => {
    for (const key of [
      "admin.approvals.coolingOff.duration",
      "admin.recovery.waitingPeriod",
      "admin.breakGlass.maxDuration",
      "finance.adjustments.highRiskThreshold",
    ]) {
      const e = entry(key);
      expect(effectiveValue(e), key).toBeNull();
      expect(e.source, key).toBe("unset");
      expect(e.openDecision, key).toMatch(/^OD-\d+$/);
    }
  });

  it("never displays a secret, even its reference", () => {
    const e = entry("ai.provider.alpha.credential");
    const shown = displayValue(e);
    expect(shown).not.toContain("secret-ref");
    expect(shown).toContain("write or rotate only");
    expect(validateValue(e, "anything")).toMatch(/never entered or shown/);
  });

  it("refuses owner-decision durations and typed version references", () => {
    expect(validateValue(entry("admin.approvals.coolingOff.duration"), "3600")).toMatch(
      /owner decision/,
    );
    expect(validateValue(entry("ai.routing.defaultProfile"), "routing-default v9")).toMatch(
      /reviewed version/,
    );
  });

  it("validates types, bounds and allowed values", () => {
    const limit = entry("managed.spending.limit.platform");
    expect(validateValue(limit, "abc")).toMatch(/whole number/);
    expect(validateValue(limit, String((limit.max ?? 0) + 1))).toMatch(/maximum/);
    expect(validateValue(limit, "-1")).toMatch(/minimum/);
    expect(validateValue(limit, "1000")).toBeUndefined();
    const egress = entry("security.policy.egress.default");
    expect(validateValue(egress, "everything")).toMatch(/Choose one of/);
    expect(validateValue(egress, "deny")).toMatch(/already the effective value/);
    expect(validateValue(entry("managed.admission.enabled"), "yes")).toMatch(/true or false/);
  });

  it("classes a tightening change as protective and a broadening one by its own row", () => {
    const egress = entry("security.policy.egress.default");
    expect(direction(egress, "allowlist", "deny")).toBe("tighten");
    expect(direction(egress, "deny", "open")).toBe("broaden");
    expect(governingRow(egress, "allowlist", "deny")).toBe(35);
    expect(matrixRow(35).cls).toBe("A");
    expect(governingRow(egress, "deny", "open")).toBe(36);
    expect(matrixRow(36).cls).toBe("C");

    const limit = entry("managed.spending.limit.platform");
    expect(governingRow(limit, "2500", "1000")).toBe(19);
    expect(matrixRow(19).cls).toBe("A");
    expect(governingRow(limit, "2500", "5000")).toBe(20);
    expect(matrixRow(20).cls).toBe("B");
  });
});
