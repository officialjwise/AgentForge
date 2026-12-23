import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addItems } from "@/components/plugins/AddMenu";
import { BRAND_LOGOS } from "@/components/plugins/brand-marks";
import { parseAddresses } from "@/components/plugins/actions";
import { safeReturn } from "@/components/plugins/connect";
import { filterListings, filtersActive, readFilters } from "@/components/plugins/explore";
import { EMPTY_REPO, validateRepoChoice } from "@/components/plugins/repository";
import type { PluginView } from "@/preview/plugins";
import { PluginStore, SEND_DELAY_MS } from "@/preview/plugins";
import { CATEGORY_LABELS, type MailAction, type TasksAction } from "@/preview/plugin-types";

const ORG = "org-northwind";
const NOW = "2026-12-21T10:00:00Z";
const ADA = { id: "u-ada", name: "Ada Example" };

function mail(store: PluginStore): MailAction {
  return store.slice(ORG).actions.find((a) => a.id === "act-mail") as MailAction;
}
function tasks(store: PluginStore): TasksAction {
  return store.slice(ORG).actions.find((a) => a.id === "act-tasks") as TasksAction;
}

describe("the preview catalogue", () => {
  const catalogue = new PluginStore().catalogue;

  it("has every group of the Phase 5 catalogue, and unique ids", () => {
    for (const group of Object.keys(CATEGORY_LABELS))
      expect(
        catalogue.some((l) => l.category === group),
        group,
      ).toBe(true);
    expect(new Set(catalogue.map((l) => l.id)).size).toBe(catalogue.length);
  });

  it("claims nothing for a planned connector: no publisher, verification, endpoint or examples", () => {
    const planned = catalogue.filter((l) => l.availability === "planned" && l.publisher === null);
    expect(planned.length).toBeGreaterThan(40);
    for (const l of planned) {
      expect(l.verification, l.id).toBeNull();
      expect(l.endpoint, l.id).toBeNull();
      expect(l.examples, l.id).toEqual([]);
      expect(l.featured, l.id).toBe(false);
    }
  });

  it("keeps the read-only groups read-only", () => {
    for (const l of catalogue.filter((x) =>
      ["data", "infrastructure", "observability", "payments"].includes(x.category),
    ))
      expect(
        l.tools.every((t) => t.access === "read"),
        l.id,
      ).toBe(true);
  });

  it("draws a logo only for a listed connector, as an SVG with nothing that could run", () => {
    for (const [id, logo] of Object.entries(BRAND_LOGOS)) {
      expect(catalogue.find((l) => l.id === id)?.kind, id).toBe("connector");
      for (const uri of [logo.light, logo.dark].filter((u): u is string => u !== null)) {
        expect(uri.startsWith("data:image/svg+xml;charset=utf-8,"), id).toBe(true);
        const svg = decodeURIComponent(uri.split(",").slice(1).join(","));
        expect(svg, id).not.toMatch(
          /<script|on[a-z]+\s*=|javascript:|<foreignObject|<image|href="(?!#)/i,
        );
      }
    }
  });

  it("shows a provider's own logo only for GitHub and Figma; every other connector is neutral", () => {
    expect(Object.keys(BRAND_LOGOS).sort()).toEqual(["figma", "github"]);
    // GitHub's own white file for the dark theme; Figma publishes one full-colour icon.
    expect(BRAND_LOGOS.github!.dark).not.toBeNull();
    expect(BRAND_LOGOS.figma!.dark).toBeNull();
    for (const l of catalogue.filter((x) => x.kind === "connector")) expect(l.hue, l.id).toBe(0);
  });

  it("marks a verified listing only with a named source", () => {
    for (const l of catalogue.filter((x) => x.verification))
      expect(l.verification!.source.length, l.id).toBeGreaterThan(0);
  });
});

describe("plugin filters", () => {
  it("reads only known values from the address and caps free text", () => {
    const f = readFilters(
      new URLSearchParams(
        "type=skill&category=nope&state=attention&scope=write&q=" + "x".repeat(200),
      ),
    );
    expect(f.kind).toBe("skill");
    expect(f.category).toBe("any");
    expect(f.state).toBe("attention");
    expect(f.scope).toBe("write");
    expect(f.q).toHaveLength(80);
    expect(filtersActive(f)).toBe(true);
    expect(filtersActive(readFilters(new URLSearchParams()))).toBe(false);
  });

  it("filters by kind, search text and write access", () => {
    const store = new PluginStore();
    const all = store.catalogue;
    const none = () => "not_connected" as const;
    const skills = filterListings(all, readFilters(new URLSearchParams("type=skill")), none);
    expect(skills.length).toBeGreaterThan(0);
    expect(skills.every((l) => l.kind === "skill")).toBe(true);
    expect(
      filterListings(all, readFilters(new URLSearchParams("q=SLACK")), none).map((l) => l.id),
    ).toContain("slack");
    const writers = filterListings(all, readFilters(new URLSearchParams("scope=write")), none);
    expect(writers.every((l) => l.tools.some((t) => t.access === "write"))).toBe(true);
    expect(filterListings(all, readFilters(new URLSearchParams("state=connected")), none)).toEqual(
      [],
    );
  });
});

describe("addresses and return paths", () => {
  it("splits addresses on commas, semicolons and spaces and reports the invalid ones", () => {
    expect(parseAddresses("a@example.test; b@example.test,  nope")).toEqual({
      list: ["a@example.test", "b@example.test", "nope"],
      invalid: ["nope"],
    });
    expect(parseAddresses("   ")).toEqual({ list: [], invalid: [] });
  });

  it("returns only to a relative path inside the workspace", () => {
    expect(safeReturn("northwind", "projects/new")).toBe("/northwind/projects/new");
    expect(safeReturn("northwind", "/plugins/slack")).toBe("/northwind/plugins/slack");
    expect(safeReturn("northwind", null)).toBeNull();
    expect(safeReturn("northwind", "https://evil.example")).toBeNull();
    expect(safeReturn("northwind", "//evil.example/x")).toBeNull();
    expect(safeReturn("northwind", "projects/../../admin")).toBeNull();
    expect(safeReturn("northwind", "plugins?x=1")).toBeNull();
  });
});

describe("repository choice", () => {
  const store = new PluginStore();
  const owners = store.slice(ORG).owners;

  it("asks for a choice first, and needs nothing more to start without a repository", () => {
    expect(validateRepoChoice(null, EMPTY_REPO, owners).choice).toBeDefined();
    expect(validateRepoChoice("none", EMPTY_REPO, owners)).toEqual({});
  });

  it("rejects a name that exists, an owner that cannot create, and an unconfirmed public repository", () => {
    const base = { ...EMPTY_REPO, owner: "northwind", name: "Inventory-Sync" };
    expect(validateRepoChoice("create", base, owners).name).toMatch(/already exists/);
    expect(
      validateRepoChoice("create", { ...base, owner: "ada-example", name: "fresh" }, owners).owner,
    ).toMatch(/Install the GitHub App/);
    const pub = validateRepoChoice(
      "create",
      { ...base, name: "fresh", visibility: "public" },
      owners,
    );
    expect(pub.public).toBeDefined();
    expect(
      validateRepoChoice(
        "create",
        { ...base, name: "fresh", visibility: "public", publicConfirmed: true },
        owners,
      ),
    ).toEqual({});
    expect(validateRepoChoice("create", { ...base, name: "bad name" }, owners).name).toBeDefined();
  });

  it("needs a repository and then a branch to connect an existing one", () => {
    expect(validateRepoChoice("connect", EMPTY_REPO, owners).existing).toBeDefined();
    expect(
      validateRepoChoice("connect", { ...EMPTY_REPO, existing: "northwind/inventory-sync" }, owners)
        .branch,
    ).toBeDefined();
  });
});

describe("the Add menu", () => {
  function view(store: PluginStore, orgId: string): PluginView {
    const slice = store.slice(orgId);
    return {
      slice,
      catalogue: store.catalogue,
      connectionsFor: (id: string) => slice.connections.filter((c) => c.pluginId === id),
    } as unknown as PluginView;
  }

  it("explains every item it cannot offer, and points managers to the policy", () => {
    const store = new PluginStore();
    const member = addItems(view(store, ORG), false);
    expect(member.find((i) => i.id === "upload")?.unavailable).toMatch(/Ask an owner or admin/);
    expect(addItems(view(store, ORG), true).find((i) => i.id === "upload")?.unavailable).toMatch(
      /Manage plugins/,
    );
    expect(member.find((i) => i.id === "create")?.unavailable).not.toBeNull();
    expect(member.find((i) => i.id === "create-with")?.unavailable).toBeNull();
    expect(member.find((i) => i.id === "account")?.unavailable).toBeNull();
  });

  it("offers another account only after a first connection", () => {
    const store = new PluginStore();
    expect(
      addItems(view(store, "org-unseeded"), true).find((i) => i.id === "account")?.unavailable,
    ).toMatch(/Connect a plugin first/);
  });
});

describe("the plugin store", () => {
  let store: PluginStore;
  beforeEach(() => {
    vi.useFakeTimers();
    store = new PluginStore();
  });
  afterEach(() => {
    store.resetAll();
    vi.useRealTimers();
  });

  it("returns the same slice object until something changes", () => {
    expect(store.slice(ORG)).toBe(store.slice(ORG));
  });

  it("clears pending setup, the brief, picked tools and unsent edits when you leave the workspace", () => {
    store.startConnect(ORG, {
      pluginId: "figma",
      account: "ada@example.test",
      owner: "personal",
      returnTo: "projects/new",
    });
    store.saveBrief(ORG, {
      name: "Kept?",
      slug: "kept",
      description: "",
      visibility: "private",
      repoChoice: "none",
      repo: { ...EMPTY_REPO },
    });
    store.toggleComposerTool(ORG, "slack");
    store.editAction(ORG, "act-mail", { subject: "Edited" });
    store.leave(ORG);
    const s = store.slice(ORG);
    expect(s.pending).toBeNull();
    expect(s.brief).toBeNull();
    expect(s.composerTools).toEqual([]);
    expect(mail(store).subject).not.toBe("Edited");
    // Connections stay, as they would on the server.
    expect(s.connections.length).toBeGreaterThan(0);
  });

  it("does not let an edit after review be sent, and sends once per approval", () => {
    store.approveAction(ORG, "act-mail");
    store.editAction(ORG, "act-mail", { subject: "Changed after review" });
    expect(mail(store).approvedRevision).toBeNull();
    expect(store.sendAction(ORG, "act-mail")).toBe(false);
    store.approveAction(ORG, "act-mail");
    expect(store.sendAction(ORG, "act-mail")).toBe(true);
    expect(store.sendAction(ORG, "act-mail")).toBe(false);
    expect(mail(store).status).toBe("sending");
    vi.advanceTimersByTime(SEND_DELAY_MS);
    expect(mail(store).status).toBe("accepted");
    expect(store.sendAction(ORG, "act-mail")).toBe(false);
  });

  it("cannot be reviewed without a valid recipient", () => {
    store.editAction(ORG, "act-mail", { to: [] });
    store.approveAction(ORG, "act-mail");
    expect(mail(store).approvedRevision).toBeNull();
    store.editAction(ORG, "act-mail", { to: ["kwame@example.test"], cc: ["not-an-address"] });
    store.approveAction(ORG, "act-mail");
    expect(mail(store).approvedRevision).toBeNull();
    store.editAction(ORG, "act-mail", { cc: [] });
    store.approveAction(ORG, "act-mail");
    expect(mail(store).approvedRevision).toBe(mail(store).revision);
  });

  it("locks an uncertain result: no edit, no second send, until it is checked", () => {
    store.setNextOutcome(ORG, "uncertain");
    store.approveAction(ORG, "act-mail");
    store.sendAction(ORG, "act-mail");
    vi.advanceTimersByTime(SEND_DELAY_MS);
    expect(mail(store).status).toBe("uncertain");
    store.editAction(ORG, "act-mail", { subject: "Try again" });
    expect(mail(store).subject).not.toBe("Try again");
    store.approveAction(ORG, "act-mail");
    expect(store.sendAction(ORG, "act-mail")).toBe(false);
    store.resolveUncertain(ORG, "act-mail", false);
    expect(mail(store).status).toBe("failed");
    expect(mail(store).approvedRevision).toBeNull();
  });

  it("retries only the items that failed, and only after another review", () => {
    store.setNextOutcome(ORG, "failed");
    store.approveAction(ORG, "act-tasks");
    store.sendAction(ORG, "act-tasks");
    vi.advanceTimersByTime(SEND_DELAY_MS);
    const after = tasks(store);
    expect(after.status).toBe("failed");
    expect(after.items.map((i) => i.status)).toEqual(["accepted", "failed", "accepted"]);
    expect(store.sendAction(ORG, "act-tasks")).toBe(false);
    store.setNextOutcome(ORG, "accepted");
    store.approveAction(ORG, "act-tasks");
    store.sendAction(ORG, "act-tasks");
    expect(tasks(store).items.map((i) => i.status)).toEqual(["accepted", "sending", "accepted"]);
    vi.advanceTimersByTime(SEND_DELAY_MS);
    expect(tasks(store).status).toBe("accepted");
  });

  it("never lets someone decide their own request, or decide one twice", () => {
    expect(store.decideRequest(ORG, "ar-1", "granted", "u-priya", NOW)).toBe("own_request");
    expect(store.decideRequest(ORG, "ar-1", "granted", "u-ada", NOW)).toBe("ok");
    expect(store.decideRequest(ORG, "ar-1", "denied", "u-ada", NOW)).toBe("already_decided");
    expect(store.slice(ORG).policy.approved.find((a) => a.pluginId === "figma")?.actions).toBe(
      "read",
    );
  });

  it("keeps the setup open for the wrong account, and connects only on approval", () => {
    store.startConnect(ORG, {
      pluginId: "figma",
      account: "ada@example.test",
      owner: "personal",
      returnTo: "",
    });
    store.completeConnect(ORG, "wrong_account", ADA, NOW);
    expect(store.slice(ORG).pending?.pluginId).toBe("figma");
    store.completeConnect(ORG, "denied", ADA, NOW);
    expect(store.slice(ORG).pending).toBeNull();
    expect(store.slice(ORG).connections.some((c) => c.pluginId === "figma")).toBe(false);
    store.startConnect(ORG, {
      pluginId: "figma",
      account: "ada@example.test",
      owner: "personal",
      returnTo: "",
    });
    store.completeConnect(ORG, "approved", ADA, NOW);
    expect(
      store.slice(ORG).connections.some((c) => c.pluginId === "figma" && c.status === "connected"),
    ).toBe(true);
  });

  it("makes a GitHub account available as a repository owner once it connects", () => {
    store.startConnect(ORG, {
      pluginId: "github",
      account: "ada-example (personal)",
      owner: "personal",
      returnTo: "",
    });
    store.completeConnect(ORG, "approved", ADA, NOW);
    const owner = store.slice(ORG).owners.find((o) => o.login === "ada-example");
    expect(owner?.installed).toBe(true);
    expect(owner?.canCreate).toBe(false);
  });

  it("creates a repository only where allowed, refuses a taken name, and reports a pending connection", () => {
    const input = {
      owner: "northwind",
      name: "fresh-repo",
      visibility: "private" as const,
      description: "",
    };
    expect(store.createRepository(ORG, { ...input, owner: "ada-example" })).toEqual({
      ok: false,
      reason: "policy_denied",
    });
    expect(store.createRepository(ORG, { ...input, name: "inventory-sync" })).toEqual({
      ok: false,
      reason: "name_taken",
    });
    expect(store.createRepository(ORG, { ...input, name: "no spaces" })).toEqual({
      ok: false,
      reason: "invalid_name",
    });
    store.setNextOutcome(ORG, "uncertain");
    expect(store.createRepository(ORG, input)).toEqual({
      ok: true,
      fullName: "northwind/fresh-repo",
      connection: "pending",
    });
    store.setNextOutcome(ORG, "accepted");
    expect(store.createRepository(ORG, input)).toEqual({ ok: false, reason: "name_taken" });
  });

  it("keeps each workspace's data apart", () => {
    store.toggleComposerTool(ORG, "slack");
    expect(store.slice("org-harbor").composerTools).toEqual([]);
    expect(store.slice("org-harbor").owners.every((o) => !o.login.startsWith("northwind"))).toBe(
      true,
    );
  });
});
