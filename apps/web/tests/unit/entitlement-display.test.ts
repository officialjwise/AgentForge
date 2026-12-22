import { describe, expect, it } from "vitest";
import { describeEntitlement, seatCheck } from "@/components/settings/entitlement-display";
import { loadPreviewSeed } from "@/data/preview";
import type { Entitlement } from "@/preview/types";

const base: Entitlement = {
  orgId: "org-test",
  key: "agent.runs.monthly",
  label: "Agent runs this month",
  unit: "runs",
  limit: 50,
  limitKind: "limited",
  used: 0,
  reading: "measured",
  state: "ok",
  kind: "metered",
  resetsAt: null,
};
const e = (over: Partial<Entitlement>): Entitlement => ({ ...base, ...over });
const shown = (v: ReturnType<typeof describeEntitlement>) =>
  `${v.value} ${v.note ?? ""} ${v.meter?.text ?? ""}`;

describe("usage and allowances keep six meanings apart", () => {
  it("zero: a measured zero is a number, with a meter at 0", () => {
    const v = describeEntitlement(e({ used: 0 }));
    expect(v.value).toBe("0 of 50 runs");
    expect(v.meter).toEqual({ value: 0, max: 50, text: "0 of 50 runs" });
    expect(v.note).toBeNull();
  });

  it("unknown: usage that was not reported is never shown as zero, and draws no meter", () => {
    const v = describeEntitlement(e({ used: null, reading: "unknown", state: "unknown" }));
    expect(v.value).toBe("Unknown, not zero");
    expect(v.note).toMatch(/No measurement has been reported/);
    expect(v.meter).toBeNull();
    expect(shown(v)).not.toMatch(/\d/);
    expect(v.status).toEqual({ value: "unknown", label: "Unknown" });
  });

  it("unknown: a record marked measured without a value reads as unknown, not zero", () => {
    const v = describeEntitlement(e({ used: null, reading: "measured" }));
    expect(v.value).toBe("Unknown, not zero");
    expect(v.meter).toBeNull();
  });

  it("unavailable: a measurement that can't be read is not zero and not unknown", () => {
    const v = describeEntitlement(e({ used: null, reading: "unavailable", state: "unavailable" }));
    expect(v.value).toBe("Unavailable, not zero");
    expect(v.note).toMatch(/can't be read/);
    expect(v.meter).toBeNull();
    expect(shown(v)).not.toMatch(/\d/);
    expect(v.status.label).toBe("Unavailable");
  });

  it("unlimited: an allowance with no limit, measured or not, draws no meter", () => {
    expect(
      describeEntitlement(
        e({
          kind: "allowance",
          limit: null,
          limitKind: "unlimited",
          used: null,
          reading: "not_metered",
        }),
      ),
    ).toMatchObject({ value: "Unlimited", note: null, meter: null });
    expect(
      describeEntitlement(e({ limit: null, limitKind: "unlimited", used: 120 })),
    ).toMatchObject({ value: "120 runs", note: "No limit on this plan.", meter: null });
  });

  it("not configured: no value set by the organization, distinct from unlimited and unknown", () => {
    const v = describeEntitlement(
      e({
        kind: "allowance",
        label: "Monthly spending cap",
        unit: "",
        limit: null,
        limitKind: "not_configured",
        used: null,
        reading: "not_metered",
        state: "not_configured",
      }),
    );
    expect(v).toMatchObject({
      value: "Not configured",
      note: "No value is set for this organization.",
      meter: null,
    });
    expect(v.status.label).toBe("Not configured");
    expect(
      describeEntitlement(e({ limit: null, limitKind: "not_configured", used: 12 })),
    ).toMatchObject({ value: "12 runs", note: "No limit is set for this organization." });
  });

  it("not included: a feature or allowance outside the plan", () => {
    const feature = describeEntitlement(
      e({
        kind: "feature",
        key: "sso",
        unit: "",
        limit: null,
        limitKind: "not_included",
        used: null,
        reading: "not_metered",
        state: "not_included",
      }),
    );
    expect(feature).toMatchObject({
      value: "Not in plan",
      meter: null,
      status: { value: "not_included", label: "Not in plan" },
    });
    expect(
      describeEntitlement(
        e({
          kind: "feature",
          limitKind: "limited",
          reading: "not_metered",
          used: null,
          limit: null,
        }),
      ),
    ).toMatchObject({ value: "Included", status: { value: "ok", label: "Included" } });
  });

  it("an unknown allowance reads Unknown, with a note that it is neither none nor unlimited", () => {
    const v = describeEntitlement(
      e({
        kind: "allowance",
        key: "evidence.retention",
        unit: "days",
        limit: null,
        limitKind: "unknown",
        used: null,
        reading: "not_metered",
        state: "unknown",
      }),
    );
    expect(v.value).toBe("Unknown");
    expect(v.note).toBe(
      "This plan does not report a value. Unknown is not none and not unlimited.",
    );
    expect(shown(v)).not.toMatch(/\d/);
  });

  it("over the limit: the meter stops at the limit and the overage is stated", () => {
    const v = describeEntitlement(
      e({ limit: 6000, used: 6120, unit: "minutes", state: "exceeded" }),
    );
    expect(v.meter).toEqual({ value: 6000, max: 6000, text: "6,120 of 6,000 minutes, 120 over" });
    expect(v.over).toBe(120);
  });
});

describe("seats against a new plan's limit (regression: unknown seats were taken as 0)", () => {
  const seats = (over: Partial<Entitlement>) =>
    e({ key: "seats", kind: "allowance", unit: "seats", limit: 8, ...over });

  it("an unknown count is unchecked, not zero, so it never passes as within the limit", () => {
    expect(seatCheck(seats({ used: null, reading: "unknown", state: "unknown" }), 3)).toEqual({
      used: null,
      over: false,
      unchecked: true,
    });
    expect(
      seatCheck(seats({ used: null, reading: "unavailable", state: "unavailable" }), 3),
    ).toEqual({ used: null, over: false, unchecked: true });
    expect(seatCheck(undefined, 3)).toEqual({ used: null, over: false, unchecked: true });
  });

  it("a measured count is compared, zero included", () => {
    expect(seatCheck(seats({ used: 6 }), 3)).toEqual({ used: 6, over: true, unchecked: false });
    expect(seatCheck(seats({ used: 3 }), 3)).toEqual({ used: 3, over: false, unchecked: false });
    expect(seatCheck(seats({ used: 0 }), 3)).toEqual({ used: 0, over: false, unchecked: false });
  });

  it("no seat limit on the new plan: nothing to check", () => {
    expect(seatCheck(seats({ used: null, reading: "unknown" }), null)).toEqual({
      used: null,
      over: false,
      unchecked: false,
    });
  });
});

describe("the sample fixtures", () => {
  const all = loadPreviewSeed().entitlements;

  it("carry a number only where it was measured or is a limit", () => {
    for (const x of all) {
      expect(x.used === null || x.reading === "measured", x.key).toBe(true);
      expect(x.limit === null || x.limitKind === "limited", x.key).toBe(true);
    }
  });

  it("show Northwind's evidence retention as Unknown, and Harbor's usage cases apart", () => {
    const view = (org: string, key: string) =>
      describeEntitlement(all.find((x) => x.orgId === org && x.key === key)!);
    expect(view("org-northwind", "evidence.retention").value).toBe("Unknown");
    expect(view("org-harbor", "model.tokens.monthly").value).toBe("Unknown, not zero");
    expect(view("org-harbor", "compute.minutes.monthly").value).toBe("Unavailable, not zero");
    expect(view("org-harbor", "repositories").value).toBe("Unlimited");
    expect(view("org-harbor", "spending.cap.monthly").value).toBe("Not configured");
    expect(view("org-northwind", "sso").value).toBe("Not in plan");
  });
});
