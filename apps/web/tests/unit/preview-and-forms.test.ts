import { describe, expect, it } from "vitest";
import { formatDate, formatRelative } from "@/lib/format";
import { slugify, validateProject } from "@/lib/project-form";
import { readPreview, withPreview } from "@/lib/preview";
import { loadWorkspace } from "@/data";

describe("readPreview", () => {
  it("defaults to admin and populated, and ignores unknown values", () => {
    expect(readPreview({})).toEqual({ role: "admin", state: "populated" });
    expect(readPreview({ as: "root", state: "chaos" })).toEqual({ role: "admin", state: "populated" });
    expect(readPreview({ as: "member", state: "empty" })).toEqual({ role: "member", state: "empty" });
    expect(readPreview(new URLSearchParams("as=owner&state=error"))).toEqual({ role: "owner", state: "error" });
    expect(readPreview({ as: ["member", "owner"] })).toMatchObject({ role: "member" });
  });
});

describe("withPreview", () => {
  it("keeps non-default controls, omits defaults and preserves the hash", () => {
    expect(withPreview("/members", { role: "admin", state: "populated" })).toBe("/members");
    expect(withPreview("/members#invite", { role: "member", state: "empty" })).toBe("/members?as=member&state=empty#invite");
  });
});

describe("loadWorkspace", () => {
  it("returns distinct data for each state and never mixes a loading result with data", () => {
    expect(loadWorkspace("loading")).toEqual({ status: "loading" });
    expect(loadWorkspace("error").status).toBe("error");
    const empty = loadWorkspace("empty");
    expect(empty.status === "ready" && empty.data.projects).toEqual([]);
    const full = loadWorkspace("populated");
    expect(full.status === "ready" && full.data.projects.length).toBeGreaterThan(5);
  });
});

describe("project form validation", () => {
  const draft = { name: "Billing portal", slug: "billing-portal", description: "", visibility: "private" as const };

  it("accepts a valid draft", () => {
    expect(validateProject(draft, ["inventory-service"])).toEqual({});
  });

  it("flags short names, bad identifiers, duplicates and long descriptions", () => {
    expect(validateProject({ ...draft, name: "ab" }, []).name).toMatch(/at least 3/);
    expect(validateProject({ ...draft, name: "  " }, []).name).toMatch(/Enter a project name/);
    expect(validateProject({ ...draft, slug: "Bad Slug" }, []).slug).toMatch(/lowercase/);
    expect(validateProject({ ...draft, slug: "-x-" }, []).slug).toBeDefined();
    expect(validateProject({ ...draft, slug: "inventory-service" }, ["inventory-service"]).slug).toMatch(/already used/);
    expect(validateProject({ ...draft, description: "x".repeat(201) }, []).description).toMatch(/at most 200/);
  });

  it("derives a safe identifier from a name", () => {
    expect(slugify("Mobile checkout (iOS & Android)")).toBe("mobile-checkout-ios-android");
    expect(slugify("  Zoë's  Docs!! ")).toBe("zoe-s-docs");
    expect(slugify("x".repeat(80)).length).toBeLessThanOrEqual(40);
  });
});

describe("formatting", () => {
  it("formats deterministically in UTC", () => {
    expect(formatDate("2026-12-21T23:59:00Z")).toBe("21 Dec 2026");
    expect(formatRelative("2026-12-21T08:42:00Z", "2026-12-21T10:00:00Z")).toBe("1 h ago");
    expect(formatRelative("2026-12-21T09:59:30Z", "2026-12-21T10:00:00Z")).toBe("just now");
    expect(formatRelative("2026-12-30T10:00:00Z", "2026-12-21T10:00:00Z")).toBe("30 Dec 2026");
  });
});
