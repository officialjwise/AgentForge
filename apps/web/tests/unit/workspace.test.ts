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
import { OWN_ORG_ID, loadNewAccountSeed, loadPreviewSeed } from "@/data/preview";
import { scope } from "@/preview/context";
import { IDENTITY_PROVIDERS } from "@/preview/identity-providers";
import { PreviewStore } from "@/preview/store";

describe("a new account", () => {
  it("has one organization of your own and no sample records", () => {
    const seed = loadNewAccountSeed();
    expect(seed.organizations.map((o) => o.id)).toEqual([OWN_ORG_ID]);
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
    ] as const) {
      expect(seed[key], key).toEqual([]);
    }
    expect(seed.users).toHaveLength(1);
    expect(seed.profile.name).toBe("You");
    expect(JSON.stringify(seed)).not.toMatch(/Northwind|Harbor|Orbit/);
  });

  it("keeps only your own plan and limits", () => {
    const seed = loadNewAccountSeed();
    expect(seed.subscriptions.every((s) => s.orgId === OWN_ORG_ID)).toBe(true);
    expect(seed.entitlements.every((e) => e.orgId === OWN_ORG_ID)).toBe(true);
    expect(seed.sessions.every((s) => s.current)).toBe(true);
  });

  it("shows what you create in a new organization", () => {
    const store = new PreviewStore();
    const project = store.createProject(OWN_ORG_ID, {
      name: "First project",
      slug: "first-project",
      description: "",
      visibility: "organization",
    });
    const scoped = scope(store.get().data, OWN_ORG_ID, "populated");
    expect(scoped.projects.map((p) => p.id)).toEqual([project.id]);
  });
});

describe("the sample data switch", () => {
  afterEach(() => localStorage.clear());

  it("starts as a new account and adds the sample organizations when switched on", () => {
    const store = new PreviewStore();
    expect(store.get().sample).toBe(false);
    expect(store.get().data.organizations).toHaveLength(1);
    store.setSampleData(true);
    expect(store.get().sample).toBe(true);
    expect(store.get().data.organizations.length).toBe(loadPreviewSeed().organizations.length);
    expect(localStorage.getItem("af-web-preview-sample")).toBe("on");
    expect(store.get().notice?.text).toMatch(/Sample data is on/);
  });

  it("returns to a new account and forgets the choice when switched off", () => {
    const store = new PreviewStore({ sample: true });
    store.setSampleData(false);
    expect(store.get().data.organizations.map((o) => o.id)).toEqual([OWN_ORG_ID]);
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
  it("offers GitHub and Google only, none configured, each with an official mark", () => {
    expect(IDENTITY_PROVIDERS.map((p) => p.id)).toEqual(["github", "google"]);
    for (const p of IDENTITY_PROVIDERS) {
      expect(p.configured).toBe(false);
      expect(p.mark.dark).toMatch(/^\/brand\/.+\.svg$/);
      expect(p.mark.light).toMatch(/^\/brand\/.+\.svg$/);
    }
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
