import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { destinationFor, safeReturn, withReturn } from "@/components/screens/auth";
import { titleFrom, validateComposer } from "@/components/workspace/TaskComposer";
import { loadPreviewSeed } from "@/data/preview";
import {
  CAPABILITIES,
  PREVIEW_ROLES,
  ROLE_CAPABILITIES,
  can,
  isPreviewRole,
} from "@/preview/capabilities";
import { readDataState, scope } from "@/preview/context";
import {
  ACCOUNT_SECTIONS,
  ENTRIES,
  GROUPS,
  MORE_GROUPS,
  ORG_ROUTES,
  RESERVED_SLUGS,
  matchOrgRoute,
  orgHref,
} from "@/preview/routes";
import {
  LEGACY_ACCOUNT_LOCATIONS,
  SETTINGS_SECTIONS,
  buildSearchIndex,
  formatLocation,
  legacyOrgLocation,
  parseLocation,
  searchSettings,
  withSettings,
} from "@/preview/settings-nav";
import { PreviewStore } from "@/preview/store";

describe("the 38 workspace entries", () => {
  it("numbers 38 entries once each, in seven groups", () => {
    expect(ENTRIES).toHaveLength(38);
    expect(new Set(ENTRIES.map((e) => e.number)).size).toBe(38);
    expect(new Set(ENTRIES.map((e) => e.id)).size).toBe(38);
    expect(GROUPS).toHaveLength(7);
    for (const g of GROUPS) expect(ENTRIES.some((e) => e.group === g.id)).toBe(true);
  });

  it("groups the More menu as Activity, Development, Security & Forensics and Operations", () => {
    expect(MORE_GROUPS).toEqual(["activity", "development", "security", "operations"]);
  });

  it("opens every settings and account page entry in the Settings dialog at a known section", () => {
    for (const e of ENTRIES.filter(
      (x) => x.kind === "page" && (x.group === "settings" || x.group === "account"),
    )) {
      expect(e.settings, e.id).toBeDefined();
      expect(parseLocation(e.settings!)?.section, e.id).not.toBeNull();
    }
  });

  it("gives every entry an API owner and an integration milestone", () => {
    for (const e of ENTRIES) {
      expect(e.apiOwner.length, e.id).toBeGreaterThan(0);
      expect(e.milestone.length, e.id).toBeGreaterThan(0);
    }
  });

  it("routes every organization page entry to a screen", () => {
    for (const e of ENTRIES.filter((x) => x.kind === "page" && x.scope === "org")) {
      const match = matchOrgRoute(e.path === "" ? [] : e.path.split("/"));
      expect(match, e.id).not.toBeNull();
      expect(match!.route.entry, e.id).toBe(e.id);
    }
  });

  it("routes every account entry to a known account section", () => {
    for (const e of ENTRIES.filter((x) => x.kind === "page" && x.scope === "account")) {
      const section = e.path.replace(/^\/account\//, "");
      expect(ACCOUNT_SECTIONS as readonly string[], e.id).toContain(section);
    }
  });

  it("has exactly one action entry: sign out", () => {
    expect(ENTRIES.filter((e) => e.kind === "action").map((e) => e.id)).toEqual(["sign-out"]);
  });

  it("points every route at a real entry", () => {
    const ids = new Set(ENTRIES.map((e) => e.id));
    for (const r of ORG_ROUTES) expect(ids.has(r.entry), r.pattern).toBe(true);
  });
});

describe("matchOrgRoute", () => {
  it("prefers a static segment over a parameter", () => {
    expect(matchOrgRoute(["projects", "new"])?.route.screen).toBe("project-new");
    expect(matchOrgRoute(["tasks", "new"])?.route.screen).toBe("task-new");
    expect(matchOrgRoute(["projects", "inventory-sync"])).toMatchObject({
      route: { screen: "project" },
      params: { project: "inventory-sync" },
    });
  });

  it("rejects unknown, too deep and malformed paths", () => {
    expect(matchOrgRoute(["nope"])).toBeNull();
    expect(matchOrgRoute(["projects", "a", "b"])).toBeNull();
    expect(matchOrgRoute(["projects", "../etc"])).toBeNull();
    expect(matchOrgRoute(["projects", "UPPER"])).toBeNull();
    expect(matchOrgRoute(["projects", "%2e%2e"])).toBeNull();
  });

  it("builds organization links", () => {
    expect(orgHref("northwind", "")).toBe("/northwind");
    expect(orgHref("northwind", "tasks/t-142")).toBe("/northwind/tasks/t-142");
  });

  it("reserves the top-level route names", () => {
    const seed = loadPreviewSeed();
    for (const o of seed.organizations)
      expect(RESERVED_SLUGS as readonly string[]).not.toContain(o.slug);
  });
});

describe("role capabilities", () => {
  it("knows the five preview roles", () => {
    expect(PREVIEW_ROLES).toEqual(["owner", "admin", "member", "billing", "security"]);
    expect(isPreviewRole("owner")).toBe(true);
    expect(isPreviewRole("root")).toBe(false);
    expect(isPreviewRole(null)).toBe(false);
  });

  it("gives the owner every capability", () => {
    for (const c of CAPABILITIES) expect(can("owner", c), c).toBe(true);
  });

  it("keeps billing and evidence apart from ordinary members", () => {
    expect(can("member", "billing.view")).toBe(false);
    expect(can("member", "evidence.view")).toBe(false);
    expect(can("member", "tasks.create")).toBe(true);
    expect(can("billing", "billing.manage")).toBe(true);
    expect(can("billing", "tasks.create")).toBe(false);
    expect(can("security", "evidence.view")).toBe(true);
    expect(can("security", "billing.view")).toBe(false);
    expect(can("admin", "billing.manage")).toBe(false);
  });

  it("only grants capabilities that exist", () => {
    for (const role of PREVIEW_ROLES)
      for (const c of ROLE_CAPABILITIES[role]) expect(CAPABILITIES).toContain(c);
  });
});

describe("organization scoping", () => {
  const seed = loadPreviewSeed();

  it("never returns another organization's records", () => {
    for (const org of seed.organizations) {
      const s = scope(seed, org.id, "populated");
      for (const [name, rows] of Object.entries(s)) {
        if (!Array.isArray(rows)) continue;
        for (const row of rows as { orgId?: string }[])
          if ("orgId" in row) expect(row.orgId, `${org.id} ${name}`).toBe(org.id);
      }
    }
  });

  it("returns empty collections in the empty state", () => {
    const s = scope(seed, "org-northwind", "empty");
    expect(s.projects).toEqual([]);
    expect(s.tasks).toEqual([]);
    expect(s.findings).toEqual([]);
  });

  it("adds the long-name stress project only in the stress state", () => {
    const normal = scope(seed, seed.stressProject.orgId, "populated");
    const stress = scope(seed, seed.stressProject.orgId, "stress");
    expect(stress.projects.length).toBe(normal.projects.length + 1);
    expect(stress.projects[0]!.name.length).toBeGreaterThan(80);
  });

  it("falls back to populated for an unknown data state", () => {
    expect(readDataState("stress")).toBe("stress");
    expect(readDataState("<script>")).toBe("populated");
    expect(readDataState(null)).toBe("populated");
  });

  it("uses a realistic long project name by default", () => {
    const longest = Math.max(
      ...scope(seed, "org-northwind", "populated").projects.map((p) => p.name.length),
    );
    expect(longest).toBeGreaterThanOrEqual(40);
  });
});

describe("fixture safety", () => {
  const seed = loadPreviewSeed();
  const text = JSON.stringify(seed);

  it("uses reserved example domains for every email", () => {
    const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    for (const e of emails) expect(e, e).toMatch(/@example\.(test|com|org)$/);
  });

  it("holds no card numbers, only masked last four digits", () => {
    expect(text).not.toMatch(/\b\d{12,19}\b/);
    for (const pm of seed.paymentMethods) expect(pm.last4).toMatch(/^\d{4}$/);
  });

  it("shows API keys by prefix only", () => {
    for (const k of seed.apiKeys) {
      expect(k.prefix).toMatch(/^afk_sample_/);
      expect(Object.keys(k)).not.toContain("secret");
    }
  });
});

describe("preview store", () => {
  let store: PreviewStore;
  beforeEach(() => {
    vi.useFakeTimers();
    store = new PreviewStore({ sample: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const newTask = () =>
    store.createTask({
      orgId: "org-northwind",
      projectId: store.get().data.projects.find((p) => p.orgId === "org-northwind")!.id,
      repoId: null,
      branch: null,
      title: "Explain the retry policy",
      prompt: "Explain how the retry policy decides its delays.",
      agentId: "software-engineer",
      model: "anthropic-balanced",
      effort: "low",
      permissionMode: "ask",
    });

  it("creates a task and its conversation, then runs a scripted, labelled preview", () => {
    const task = newTask();
    const s = store.get();
    expect(s.data.tasks[0]!.id).toBe(task.id);
    expect(s.data.conversations.some((c) => c.taskId === task.id)).toBe(true);
    expect(s.data.tasks[0]!.status).toBe("queued");
    vi.advanceTimersByTime(4000);
    const done = store.get().data.tasks.find((t) => t.id === task.id)!;
    expect(done.status).toBe("completed");
    expect(done.changeId).toBeNull();
    expect(done.evidenceIds).toEqual([]);
    expect(done.output.at(-1)!.text).toMatch(/No agent ran/);
  });

  it("stops the script when a task is cancelled", () => {
    const task = newTask();
    vi.advanceTimersByTime(1000);
    store.cancelTask(task.id);
    vi.advanceTimersByTime(5000);
    expect(store.get().data.tasks.find((t) => t.id === task.id)!.status).toBe("cancelled");
  });

  it("records a plan approval without continuing the run", () => {
    const pending = store.get().data.tasks.find((t) => t.status === "awaiting_approval")!;
    store.decidePlan(pending.id, true, "Looks right");
    const t = store.get().data.tasks.find((x) => x.id === pending.id)!;
    expect(t.status).toBe("running");
    expect(t.steps.at(-1)!.label).toBe("Write the approved draft");
    expect(store.get().notice?.text).toMatch(/simulated/);
  });

  it("cancels a task when its plan is rejected", () => {
    const pending = store.get().data.tasks.find((t) => t.status === "awaiting_approval")!;
    store.decidePlan(pending.id, false, "");
    expect(store.get().data.tasks.find((x) => x.id === pending.id)!.status).toBe("cancelled");
  });

  it("refuses an invitation while the email address is unconfirmed, as the API does", () => {
    store.setEmailVerified(false);
    expect(store.acceptInvitation("inv-orbit")).toBeNull();
    expect(
      store.get().data.memberships.some((m) => m.orgId === "org-orbit" && m.userId === "u-ada"),
    ).toBe(false);
    store.setEmailVerified(true);
    expect(store.acceptInvitation("inv-orbit")).toBe("orbit");
  });

  it("adds a membership when an invitation is accepted, once only", () => {
    expect(store.acceptInvitation("inv-orbit")).toBe("orbit");
    const memberships = () =>
      store.get().data.memberships.filter((m) => m.orgId === "org-orbit" && m.userId === "u-ada");
    expect(memberships()).toHaveLength(1);
    expect(memberships()[0]!.role).toBe("member");
    expect(store.acceptInvitation("inv-orbit")).toBeNull();
    expect(memberships()).toHaveLength(1);
  });

  it("rejects a settings save made against a stale revision", () => {
    expect(store.writeOrgSetting("org-northwind", "invitation.expiry", 5, "owner", 7)).toEqual({
      ok: true,
    });
    expect(store.get().data.orgSettingsRevision["org-northwind"]).toBe(8);
    const stale = store.writeOrgSetting("org-northwind", "invitation.expiry", 12, "owner", 7);
    expect(stale).toMatchObject({ ok: false, code: "stale_revision" });
  });

  it("applies the same rules as the settings API: roles and limits", () => {
    expect(
      store.writeOrgSetting("org-northwind", "invitation.expiry", 10, "member", 7),
    ).toMatchObject({ ok: false, code: "forbidden" });
    expect(
      store.writeOrgSetting("org-northwind", "invitation.expiry", 20, "owner", 7),
    ).toMatchObject({ ok: false, code: "exceeds_restriction" });
  });

  it("creates a new organization with the user as its only owner and empty data", () => {
    store.createOrganization("Fjord Robotics", "fjord");
    const d = store.get().data;
    const org = d.organizations.find((o) => o.slug === "fjord")!;
    expect(org.planId).toBe("free");
    expect(d.memberships.filter((m) => m.orgId === org.id)).toEqual([
      expect.objectContaining({ userId: "u-ada", role: "owner" }),
    ]);
    expect(scope(d, org.id, "populated").projects).toEqual([]);
  });

  it("issues an API key that has a prefix and no secret", () => {
    const key = store.createApiKey("org-northwind", "CI reader", ["tasks:read"], 30);
    expect(key.prefix).toMatch(/^afk_sample_/);
    expect(JSON.stringify(key)).not.toMatch(/secret/i);
  });

  it("sign out clears every change and the session", () => {
    newTask();
    store.setRole("billing");
    store.signOut("expired");
    const s = store.get();
    expect(s.session).toMatchObject({ signedIn: false, endReason: "expired", role: "owner" });
    expect(s.data.tasks.some((t) => t.createdInPreview)).toBe(false);
  });

  it("reset restores the sample data but keeps the session", () => {
    store.setRole("security");
    store.createOrganization("Fjord Robotics", "fjord");
    store.resetData();
    expect(store.get().data.organizations.some((o) => o.slug === "fjord")).toBe(false);
    expect(store.get().session.role).toBe("security");
  });

  it("keeps the seed untouched by mutations", () => {
    newTask();
    expect(loadPreviewSeed().tasks.some((t) => t.createdInPreview)).toBe(false);
  });
});

describe("sign-in return address", () => {
  it("accepts same-site workspace paths", () => {
    expect(safeReturn("/northwind/tasks/t-142")).toBe("/northwind/tasks/t-142");
    expect(safeReturn("/northwind/logs?env=env-staging")).toBe("/northwind/logs?env=env-staging");
    // Only the /auth segment is refused, not a longer one.
    expect(safeReturn("/authors")).toBe("/authors");
    // Dots inside a segment, or in the query, are not dot segments.
    expect(safeReturn("/northwind/releases/v1.2")).toBe("/northwind/releases/v1.2");
    expect(safeReturn("/a..b/.well")).toBe("/a..b/.well");
    expect(safeReturn("/northwind/logs?q=..")).toBe("/northwind/logs?q=..");
    // The query keeps its own encoding, and a trailing slash is not a double one.
    expect(safeReturn("/northwind/logs?q=a%2Fb")).toBe("/northwind/logs?q=a%2Fb");
    expect(safeReturn("/northwind/")).toBe("/northwind/");
  });

  it("rejects other sites, protocol-relative links, scripts and auth loops", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "javascript:alert(1)",
      "/\\evil.example",
      "/auth/sign-in",
      "/AUTH/sign-in",
      "/auth",
      "/./auth/sign-in",
      "/x/../auth/sign-in",
      "/%2e/auth",
      "/%2E/auth",
      "/x/%2E%2e/auth",
      "/x/.%2e/auth",
      "/x/.%2E/auth",
      "/x/%2E./auth",
      "/northwind/..",
      "/.",
      // Encoded slashes and backslashes, raw backslashes and double slashes in the path.
      "/x%2f..%2fauth/sign-in",
      "/x%2F..%2Fauth",
      "/%2f%2fevil.example",
      "/%2F/evil.example",
      "/%5cevil.example",
      "/x%5C..%5Cauth",
      "/x\\..\\auth",
      "\\\\evil.example",
      "///evil.example",
      "/x//auth/sign-in",
      "/northwind//projects",
      // Full addresses to other sites, in any case, and other schemes.
      "http://evil.example",
      "HTTPS://evil.example/x",
      "//EVIL.example",
      "data:text/html,x",
      // Spaces and control characters.
      "/ x",
      "/x\tauth",
      "northwind",
      "",
      null,
    ]) {
      expect(safeReturn(bad), String(bad)).toBeNull();
    }
  });
});

describe("new task validation", () => {
  const ok = {
    projectId: "p-1",
    repoId: "r-1",
    prompt: "Find out why the rounding test fails sometimes.",
    permissionMode: "edit" as const,
  };

  it("accepts a complete draft", () => {
    expect(validateComposer(ok)).toEqual({});
  });

  it("explains each missing or invalid field", () => {
    const e = validateComposer({ ...ok, projectId: "", prompt: "short", repoId: "" });
    expect(e.projectId).toBe("Choose a project.");
    expect(e.prompt).toMatch(/at least 20/);
    expect(e.repoId).toMatch(/need a connected repository/);
    expect(validateComposer({ ...ok, prompt: "x".repeat(4001) }).prompt).toMatch(/4,000/);
  });

  it("lets Ask and Plan modes run without a repository", () => {
    expect(validateComposer({ ...ok, repoId: "", permissionMode: "ask" })).toEqual({});
    expect(validateComposer({ ...ok, repoId: "", permissionMode: "plan" })).toEqual({});
  });

  it("titles a task from the first sentence of its description", () => {
    expect(titleFrom("Fix the flaky test. It fails on Mondays.")).toBe("Fix the flaky test.");
    expect(titleFrom("a".repeat(120))).toHaveLength(88);
  });
});

describe("sign-in destinations", () => {
  it("carries the return address through every step", () => {
    expect(withReturn("/auth/sign-up", "/northwind/reviews")).toBe(
      "/auth/sign-up?return=%2Fnorthwind%2Freviews",
    );
    expect(withReturn("/auth/sign-up", null)).toBe("/auth/sign-up");
  });

  it("returns to the saved page only inside the chosen organization", () => {
    expect(destinationFor("northwind", "/northwind/reviews/r-51")).toBe("/northwind/reviews/r-51");
    expect(destinationFor("northwind", "/northwind?settings=billing")).toBe(
      "/northwind?settings=billing",
    );
    expect(destinationFor("orbit", "/northwind/reviews/r-51")).toBe("/orbit");
    expect(destinationFor("north", "/northwind")).toBe("/north");
    expect(destinationFor("northwind", null)).toBe("/northwind");
  });
});

describe("settings dialog locations", () => {
  it("parses and formats section, anchor and item", () => {
    const loc = parseLocation("people/member/u-kwame")!;
    expect(loc).toEqual({ section: "people", anchor: null, item: ["member", "u-kwame"] });
    expect(formatLocation(loc)).toBe("people/member/u-kwame");
    expect(parseLocation("billing.invoices")).toEqual({
      section: "billing",
      anchor: "invoices",
      item: [],
    });
  });

  it("opens the section list for unknown or malformed values instead of guessing", () => {
    for (const bad of ["", "nope", "billing.nope.x", "../etc", "BILLING", "javascript:alert(1)"]) {
      expect(parseLocation(bad)?.section ?? null, bad).toBeNull();
    }
    expect(parseLocation(null)).toBeNull();
    expect(parseLocation("billing.nope")?.anchor).toBeNull();
  });

  it("takes the API's ids in an item, and still refuses dots, slashes and escapes there", () => {
    const user = "usr_0aaaaaaaaaaaaaaaaaaaaaaaa2";
    expect(parseLocation(`people/member/${user}`)?.item).toEqual(["member", user]);
    expect(parseLocation("people/team/team_0aaaaaaaaaaaaaaaaaaaaaaaa1")?.item).toEqual([
      "team",
      "team_0aaaaaaaaaaaaaaaaaaaaaaaa1",
    ]);
    for (const bad of [
      "people/member/usr_1.2",
      "people/member/..",
      "people/member/a%2fb",
      "people/member/a\\b",
      "people/member/_leading",
      "people/member/USR_1",
    ]) {
      expect(parseLocation(bad)?.section ?? null, bad).toBeNull();
    }
  });

  it("keeps other parameters when opening or closing", () => {
    expect(withSettings("/northwind/changes/c-1", "?as=viewer", "billing.invoices")).toBe(
      "/northwind/changes/c-1?as=viewer&settings=billing.invoices",
    );
    expect(withSettings("/northwind", "?as=viewer&settings=usage", null)).toBe(
      "/northwind?as=viewer",
    );
  });

  it("maps every older settings, people and billing route to the dialog", () => {
    const cases: Record<string, string> = {
      "billing/invoices": "billing.invoices",
      members: "people.members",
      usage: "usage",
      "settings/security": "general.security",
      settings: "general",
    };
    for (const [path, location] of Object.entries(cases)) {
      const match = matchOrgRoute(path.split("/"));
      expect(match, path).not.toBeNull();
      expect(legacyOrgLocation(match!), path).toBe(location);
    }
    expect(legacyOrgLocation(matchOrgRoute(["reviews"])!)).toBeNull();
    for (const location of Object.values(LEGACY_ACCOUNT_LOCATIONS))
      expect(parseLocation(location)?.section).not.toBeNull();
  });

  it("finds sections, labels, synonyms and keys", () => {
    const index = buildSearchIndex();
    const all = () => true;
    expect(searchSettings(index, "invoice", all)[0]?.location).toBe("billing.invoices");
    expect(searchSettings(index, "rows", all).map((r) => r.label)).toContain("Rows per page");
    expect(searchSettings(index, "tables.defaultPageSize", all).length).toBeGreaterThan(0);
    expect(searchSettings(index, "2fa", all).length).toBeGreaterThan(0);
    expect(searchSettings(index, "zzzz", all)).toEqual([]);
    expect(searchSettings(index, "invoice", (id) => id !== "billing")).toEqual([]);
  });

  it("has a unique id for every section", () => {
    expect(new Set(SETTINGS_SECTIONS.map((s) => s.id)).size).toBe(SETTINGS_SECTIONS.length);
  });
});

describe("pins, recents, drafts and personal settings", () => {
  const draft = {
    prompt: "Investigate the flaky rounding test",
    projectId: "p-1",
    repoId: "",
    branch: "",
    agentId: "software-engineer",
    model: "anthropic-balanced",
    effort: "medium" as const,
    permissionMode: "ask" as const,
    expanded: false,
  };

  it("pins and unpins an item per organization", () => {
    const store = new PreviewStore({ sample: true });
    const before = store.get().ui.pins["org-northwind"] ?? [];
    store.togglePin("org-northwind", "project:p-new", "Inventory");
    expect(store.get().ui.pins["org-northwind"]).toEqual(["project:p-new", ...before]);
    expect(store.get().ui.pins["org-orbit"] ?? []).not.toContain("project:p-new");
    store.togglePin("org-northwind", "project:p-new", "Inventory");
    expect(store.get().ui.pins["org-northwind"]).toEqual(before);
  });

  it("keeps recents unique, newest first", () => {
    const store = new PreviewStore({ sample: true });
    store.visit("org-northwind", "task:t-1");
    store.visit("org-northwind", "task:t-2");
    store.visit("org-northwind", "task:t-1");
    const list = store.get().ui.recents["org-northwind"] ?? [];
    expect(list.slice(0, 2)).toEqual(["task:t-1", "task:t-2"]);
    expect(new Set(list).size).toBe(list.length);
  });

  it("keeps a draft per organization, never in another one", () => {
    const store = new PreviewStore({ sample: true });
    store.saveDraft("org-northwind", draft);
    expect(store.get().ui.drafts["org-northwind"]?.prompt).toBe(draft.prompt);
    expect(store.get().ui.drafts["org-orbit"]).toBeUndefined();
    store.saveDraft("org-northwind", null);
    expect(store.get().ui.drafts["org-northwind"]).toBeUndefined();
  });

  it("validates a personal setting against its allowed values", () => {
    const store = new PreviewStore({ sample: true });
    expect(store.writeUserSetting("models.default.effort", "high", "member")).toEqual({ ok: true });
    expect(store.get().ui.userSettings["models.default.effort"]).toBe("high");
    expect(store.writeUserSetting("models.default.effort", "extreme", "member").ok).toBe(false);
    expect(store.writeUserSetting("no.such.key", 1, "member").ok).toBe(false);
  });
});
