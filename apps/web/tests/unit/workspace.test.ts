import { afterEach, describe, expect, it, vi } from "vitest";
import { Search } from "lucide-react";
import { filterCommands, type Command } from "@/components/workspace/search-model";
import {
  appendDictation,
  classifyRecognitionError,
  createOnDeviceRecognizer,
  onDeviceAvailability,
  readResults,
  sampleReply,
} from "@/components/workspace/voice";
import { formatSeconds } from "@/components/workspace/VoiceInput";
import {
  OWN_ORG_ID,
  PERSONAL_ORG_ID,
  PERSONAL_ORG_SLUG,
  loadNewAccountSeed,
  loadPreviewSeed,
} from "@/data/preview";
import { orgCan, scope } from "@/preview/context";
import { IDENTITY_PROVIDERS } from "@/preview/identity-providers";
import { PreviewStore } from "@/preview/store";

describe("a new account", () => {
  it("has no organization and no sample records until it chooses where to work", () => {
    const seed = loadNewAccountSeed();
    expect(seed.organizations).toEqual([]);
    expect(seed.memberships).toEqual([]);
    for (const key of [
      "projects",
      "repositories",
      "tasks",
      "conversations",
      "changes",
      "reviews",
      "findings",
      "deployments",
      "invoices",
      "paymentMethods",
      "apiKeys",
      "activity",
      "invitations",
      "teams",
      "historicalCases",
    ] as const) {
      expect(seed[key], key).toEqual([]);
    }
    expect(seed.users).toHaveLength(1);
    expect(seed.profile.name).toBe("You");
    expect(JSON.stringify(seed)).not.toMatch(/Northwind|Harbor|Orbit/);
  });

  it("keeps the free plan's rows ready for the personal workspace only", () => {
    const seed = loadNewAccountSeed();
    expect(seed.subscriptions.every((s) => s.orgId === PERSONAL_ORG_ID)).toBe(true);
    expect(seed.entitlements.every((e) => e.orgId === PERSONAL_ORG_ID)).toBe(true);
    expect(seed.sessions.every((s) => s.current)).toBe(true);
  });

  it("creates the personal workspace only when asked, once, as its owner", () => {
    const store = new PreviewStore();
    const first = store.ensurePersonalWorkspace();
    expect(first).toEqual({ ok: true, slug: PERSONAL_ORG_SLUG });
    const { data } = store.get();
    const org = data.organizations.find((o) => o.id === PERSONAL_ORG_ID)!;
    expect(org.governance).toBe("personal");
    expect(data.memberships).toEqual([
      expect.objectContaining({
        orgId: PERSONAL_ORG_ID,
        userId: data.currentUserId,
        role: "owner",
      }),
    ]);
    expect(data.subscriptions.filter((s) => s.orgId === PERSONAL_ORG_ID)).toHaveLength(1);
    // Asking again changes nothing, as `PUT /me/personal-workspace` does.
    expect(store.ensurePersonalWorkspace()).toEqual(first);
    expect(store.get().data.organizations).toHaveLength(1);
  });

  it("refuses a personal workspace while the email address is unconfirmed", () => {
    const store = new PreviewStore();
    store.get().data.profile.emailVerified = false;
    expect(store.ensurePersonalWorkspace()).toEqual({ ok: false, reason: "email_unverified" });
    expect(store.get().data.organizations).toEqual([]);
  });

  it("shows what you create in the personal workspace", () => {
    const store = new PreviewStore();
    store.ensurePersonalWorkspace();
    const project = store.createProject(PERSONAL_ORG_ID, {
      name: "First project",
      slug: "first-project",
      description: "",
      visibility: "organization",
    });
    const scoped = scope(store.get().data, PERSONAL_ORG_ID, "populated");
    expect(scoped.projects.map((p) => p.id)).toEqual([project.id]);
  });
});

describe("the step-up", () => {
  it("is fresh for 15 minutes after the second factor, and never before it", () => {
    const store = new PreviewStore();
    expect(store.secondFactorFresh(1_000_000)).toBe(false);
    store.confirmSecondFactor(1_000_000);
    expect(store.secondFactorFresh(1_000_000 + 15 * 60_000)).toBe(true);
    expect(store.secondFactorFresh(1_000_000 + 15 * 60_000 + 1)).toBe(false);
    // A time ahead of the clock is not trusted.
    expect(store.secondFactorFresh(999_999)).toBe(false);
    expect(store.get().notice?.text).toMatch(/simulated/);
  });

  it("is forgotten at sign-out", () => {
    const store = new PreviewStore();
    store.confirmSecondFactor(1_000_000);
    store.signOut();
    expect(store.get().session.secondFactorAt).toBeNull();
  });
});

describe("turning a personal workspace into an organization", () => {
  it("is one way, closes its cases and records the former owner", () => {
    const store = new PreviewStore({ sample: true });
    const before = store.get().data;
    const open = before.investigations.filter((i) => i.orgId === PERSONAL_ORG_ID).length;
    expect(store.convertOrganization(PERSONAL_ORG_ID)).toBe(true);
    const { data } = store.get();
    const org = data.organizations.find((o) => o.id === PERSONAL_ORG_ID)!;
    expect(org.governance).toBe("managed");
    expect(org.formerOwnerId).toBe(data.currentUserId);
    expect(data.investigations.filter((i) => i.orgId === PERSONAL_ORG_ID)).toEqual([]);
    expect(data.historicalCases.filter((c) => c.orgId === PERSONAL_ORG_ID)).toHaveLength(open);
    // Already managed: there is no way back.
    expect(store.convertOrganization(PERSONAL_ORG_ID)).toBe(false);
  });

  it("refuses an organization that is already managed", () => {
    const store = new PreviewStore({ sample: true });
    expect(store.convertOrganization(OWN_ORG_ID)).toBe(false);
  });
});

describe("what a personal workspace allows", () => {
  it("refuses member and invitation changes there, as the API does, and leaves teams alone", () => {
    const personal = { governance: "personal" as const };
    const managed = { governance: "managed" as const };
    expect(orgCan("owner", personal, "members.manage")).toBe(false);
    expect(orgCan("owner", personal, "invitations.manage")).toBe(false);
    expect(orgCan("owner", personal, "teams.manage")).toBe(true);
    expect(orgCan("owner", personal, "settings.manage")).toBe(true);
    expect(orgCan("owner", managed, "members.manage")).toBe(true);
    expect(orgCan("member", managed, "members.manage")).toBe(false);
  });
});

describe("old cases from the personal-workspace time", () => {
  const seedCase = (id: string) =>
    new PreviewStore({ sample: true }).get().data.historicalCases.find((c) => c.id === id)!;

  it("lets the former owner ask, and replaces a pending request", () => {
    const store = new PreviewStore({ sample: true });
    const pendingBefore = seedCase("hc-301").handover!;
    expect(pendingBefore.status).toBe("pending");
    const r = store.requestCaseHandover("hc-301", store.get().data.currentUserId, "Audit", "owner");
    // Ada is Northwind's former owner and still a member: her own request, not a recovery.
    expect(r).toEqual({ ok: true, recovery: false });
    const h = store.get().data.historicalCases.find((c) => c.id === "hc-301")!.handover!;
    expect(h.id).not.toBe(pendingBefore.id);
    expect(h.status).toBe("pending");
  });

  it("needs a reason and a lead who belongs to the organization", () => {
    const store = new PreviewStore({ sample: true });
    const me = store.get().data.currentUserId;
    expect(store.requestCaseHandover("hc-302", me, "  ", "owner")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(store.requestCaseHandover("hc-302", "u-nobody", "Audit", "owner")).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("lets only a security analyst who did not ask decide, and a rejection needs a reason", () => {
    const store = new PreviewStore({ sample: true });
    // Ada asked for hc-301 and leads it: she cannot decide it, whatever her role.
    expect(store.decideCaseHandover("hc-301", "approve", "security")).toEqual({
      ok: false,
      reason: "separation_of_duties",
    });
    expect(store.decideCaseHandover("hc-401", "approve", "owner")).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(store.decideCaseHandover("hc-401", "reject", "security", "")).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(store.decideCaseHandover("hc-401", "reject", "security", "Not needed")).toEqual({
      ok: true,
    });
    expect(store.decideCaseHandover("hc-401", "approve", "security")).toEqual({
      ok: false,
      reason: "already_decided",
    });
  });
});

describe("the sample data switch", () => {
  afterEach(() => localStorage.clear());

  it("starts as a new account and adds the sample organizations when switched on", () => {
    const store = new PreviewStore();
    expect(store.get().sample).toBe(false);
    expect(store.get().data.organizations).toEqual([]);
    store.setSampleData(true);
    expect(store.get().sample).toBe(true);
    expect(store.get().data.organizations.length).toBe(loadPreviewSeed().organizations.length);
    expect(localStorage.getItem("af-web-preview-sample")).toBe("on");
    expect(store.get().notice?.text).toMatch(/Sample data is on/);
  });

  it("returns to a new account and forgets the choice when switched off", () => {
    const store = new PreviewStore({ sample: true });
    store.setSampleData(false);
    expect(store.get().data.organizations).toEqual([]);
    expect(localStorage.getItem("af-web-preview-sample")).toBeNull();
  });

  it("keeps the session and role, and a reset keeps the mode", () => {
    const store = new PreviewStore();
    store.setRole("billing");
    store.setSampleData(true);
    expect(store.get().session.role).toBe("billing");
    store.resetData();
    expect(store.get().sample).toBe(true);
  });

  it("applies a stored choice without announcing it", () => {
    const store = new PreviewStore();
    store.setSampleData(true, false);
    expect(store.get().notice).toBeNull();
    expect(localStorage.getItem("af-web-preview-sample")).toBeNull();
  });
});

describe("identity providers", () => {
  it("offers GitHub and Google only, none configured; only GitHub shows its own mark", () => {
    expect(IDENTITY_PROVIDERS.map((p) => p.id)).toEqual(["github", "google"]);
    for (const p of IDENTITY_PROVIDERS) expect(p.configured).toBe(false);
    const [github, google] = IDENTITY_PROVIDERS;
    expect(github!.mark).toEqual({
      dark: "/brand/github-invertocat-white.svg",
      light: "/brand/github-invertocat-black.svg",
    });
    // Google's G only in a button built to Google's specification: a placeholder here.
    expect(google!.mark).toBeNull();
  });
});

describe("search", () => {
  const cmd = (id: string, type: Command["type"], label: string, keywords = ""): Command => ({
    id,
    type,
    label,
    section: type,
    keywords,
    icon: Search,
    run: () => undefined,
  });
  const all = [
    cmd("a", "page", "Projects"),
    cmd("b", "project", "Payments API", "billing"),
    cmd("c", "task", "Fix flaky checkout test"),
    cmd("d", "action", "New project"),
    cmd("e", "setting", "Theme", "appearance dark light"),
  ];

  it("filters by type", () => {
    expect(filterCommands(all, "", "task").map((c) => c.id)).toEqual(["c"]);
    expect(filterCommands(all, "", "all")).toHaveLength(all.length);
  });

  it("matches labels, details and keywords, labels that start with the query first", () => {
    expect(filterCommands(all, "proj", "all").map((c) => c.id)).toEqual(["a", "d"]);
    expect(filterCommands(all, "billing", "all").map((c) => c.id)).toEqual(["b"]);
    expect(filterCommands(all, "  DARK ", "all").map((c) => c.id)).toEqual(["e"]);
    expect(filterCommands(all, "nothing like this", "all")).toEqual([]);
  });
});

describe("voice", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as { SpeechRecognition?: unknown }).SpeechRecognition;
  });

  function stubRecognition(statics: Record<string, unknown>) {
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      processLocally?: boolean;
      mode?: string;
      onresult = null;
      onerror = null;
      onend = null;
      start() {}
      stop() {}
      abort() {}
    }
    Object.assign(FakeRecognition, statics);
    (window as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
  }

  it("is unsupported without speech recognition", async () => {
    expect(await onDeviceAvailability()).toBe("unsupported");
    expect(createOnDeviceRecognizer()).toBeNull();
  });

  it("refuses recognition that cannot be pinned to the device", async () => {
    stubRecognition({});
    expect(await onDeviceAvailability()).toBe("unsupported");
    expect(createOnDeviceRecognizer()).toBeNull();
  });

  it("uses on-device recognition when the browser offers it", async () => {
    const available = vi.fn(async () => "available");
    stubRecognition({ available });
    expect(await onDeviceAvailability("en-US")).toBe("available");
    expect(available).toHaveBeenCalledWith({ langs: ["en-US"], processLocally: true });
    const r = createOnDeviceRecognizer();
    expect(r?.processLocally).toBe(true);
    expect(r?.lang).toBe("en-US");
  });

  it("reports a language pack that must be downloaded first", async () => {
    stubRecognition({ available: async () => "downloadable" });
    expect(await onDeviceAvailability()).toBe("downloadable");
  });

  it("supports the older on-device-only mode", async () => {
    stubRecognition({ availableOnDevice: async () => "available" });
    expect(await onDeviceAvailability()).toBe("available");
    expect(createOnDeviceRecognizer()?.mode).toBe("ondevice-only");
  });

  it("treats a failing availability check as unavailable", async () => {
    stubRecognition({ available: async () => Promise.reject(new Error("no")) });
    expect(await onDeviceAvailability()).toBe("unavailable");
  });

  it("maps recognition errors to the states shown", () => {
    expect(classifyRecognitionError("not-allowed")).toBe("denied");
    expect(classifyRecognitionError("service-not-allowed")).toBe("denied");
    expect(classifyRecognitionError("no-speech")).toBe("no-speech");
    expect(classifyRecognitionError("audio-capture")).toBe("no-microphone");
    expect(classifyRecognitionError("language-not-supported")).toBe("unsupported");
    expect(classifyRecognitionError("network")).toBe("error");
  });

  it("separates final text from the phrase in progress", () => {
    const results = [
      { isFinal: true, 0: { transcript: "Fix the " } },
      { isFinal: true, 0: { transcript: "login bug" } },
      { isFinal: false, 0: { transcript: " on mobile" } },
    ];
    expect(readResults({ resultIndex: 0, results })).toEqual({
      final: "Fix the login bug",
      interim: "on mobile",
    });
    expect(readResults({ resultIndex: 2, results })).toEqual({ final: "", interim: "on mobile" });
  });

  it("adds dictated text to the draft with one space", () => {
    expect(appendDictation("", " hello ")).toBe("hello");
    expect(appendDictation("Fix", "the bug")).toBe("Fix the bug");
    expect(appendDictation("Fix ", "the bug")).toBe("Fix the bug");
    expect(appendDictation("Keep", "   ")).toBe("Keep");
  });

  it("gives scripted sample replies that never claim work was done", () => {
    for (const said of [
      "the tests are failing",
      "review my pull request",
      "there is a crash",
      "hello",
      "something else entirely",
    ]) {
      const reply = sampleReply(said);
      expect(reply.length).toBeGreaterThan(20);
      expect(reply).not.toMatch(/\b(I (have|fixed|deployed|merged|ran))\b/i);
    }
    expect(sampleReply("x".repeat(200))).toMatch(/…/);
  });

  it("formats the dictation timer", () => {
    expect(formatSeconds(0)).toBe("0:00");
    expect(formatSeconds(75)).toBe("1:15");
  });
});

describe("archived projects and closed cases (S5, S10)", () => {
  it("restores an archived project for an owner or admin, unless the plan has no room", () => {
    const store = new PreviewStore({ sample: true });
    expect(store.restoreProject("p-legacy", "member")).toEqual({
      ok: false,
      code: "auth.forbidden",
    });
    store.setPlanFull(true);
    expect(store.restoreProject("p-legacy", "owner")).toEqual({
      ok: false,
      code: "entitlement.limit_reached",
    });
    expect(store.get().data.projects.find((p) => p.id === "p-legacy")!.status).toBe("archived");
    store.setPlanFull(false);
    expect(store.restoreProject("p-legacy", "admin")).toEqual({ ok: true });
    expect(store.get().data.projects.find((p) => p.id === "p-legacy")!.status).toBe("active");
  });

  it("reopens a closed case for a security analyst, unless the plan has no room", () => {
    const store = new PreviewStore({ sample: true });
    expect(store.reopenCase("inv-3", "owner")).toEqual({ ok: false, code: "auth.forbidden" });
    store.setPlanFull(true);
    expect(store.reopenCase("inv-3", "security")).toEqual({
      ok: false,
      code: "entitlement.limit_reached",
    });
    store.setPlanFull(false);
    expect(store.reopenCase("inv-3", "security")).toEqual({ ok: true });
    expect(store.get().data.investigations.find((i) => i.id === "inv-3")!.status).toBe("open");
  });
});

describe("rotating a key (S8)", () => {
  it("gives a new identifier and generates no secret", () => {
    const store = new PreviewStore({ sample: true });
    const key = store.get().data.apiKeys.find((k) => k.status === "active")!;
    const rotated = store.rotateApiKey(key.id)!;
    expect(rotated.prefix).not.toBe(key.prefix);
    expect(store.get().data.apiKeys.find((k) => k.id === key.id)!.prefix).toBe(rotated.prefix);
    expect(store.get().notice?.text).toMatch(/No secret was generated/);
  });

  it("refuses a key that isn't active", () => {
    const store = new PreviewStore({ sample: true });
    const key = store.get().data.apiKeys.find((k) => k.status === "active")!;
    store.revokeApiKey(key.id);
    expect(store.rotateApiKey(key.id)).toBeNull();
  });
});

describe("a profile changed elsewhere (S6)", () => {
  it("refuses a save on an older revision and accepts one on the current revision", () => {
    const store = new PreviewStore({ sample: true });
    const p = store.get().data.profile;
    const patch = {
      name: p.name,
      displayName: p.displayName,
      title: "New title",
      timezone: p.timezone,
    };
    const opened = p.revision ?? 1;
    store.simulateProfileChangedElsewhere();
    expect(store.updateProfile(patch, opened)).toEqual({ ok: false, code: "precondition.failed" });
    expect(store.get().data.profile.title).not.toBe("New title");
    expect(store.updateProfile(patch, store.get().data.profile.revision)).toEqual({ ok: true });
    expect(store.get().data.profile.title).toBe("New title");
  });
});

describe("the sign-in-again step-up", () => {
  it("is fresh after signing in again, separately from the second factor", () => {
    const store = new PreviewStore();
    store.confirmSignInAgain(2_000_000);
    expect(store.signInFresh(2_000_000 + 60_000)).toBe(true);
    expect(store.secondFactorFresh(2_000_000 + 60_000)).toBe(false);
  });
});
