import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** One fake fetch for the whole file (the browser client keeps the fetch it was created with). */
const net = vi.hoisted(() => {
  const state = {
    route: ((): Response | Promise<Response> => {
      throw new Error("no route set");
    }) as (request: Request) => Response | Promise<Response>,
    seen: [] as Request[],
    bodies: [] as string[],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    state.seen.push(request);
    state.bodies.push(await request.clone().text());
    return state.route(request);
  }) as typeof fetch;
  return state;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/team-1",
  useSearchParams: () => new URLSearchParams("settings=general"),
}));

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import { setCsrfToken } from "@/api/csrf";
import { changeSetting, listSettings, type Setting } from "@/api/settings";
import { LiveGeneralPanel } from "@/components/live/settings/general";
import { liveSearchIndex } from "@/components/live/settings/LiveSettingsDialog";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { liveSectionAccess } from "@/lib/live-sections";
import {
  SETTING_COPY,
  settingLabel,
  settingRangeText,
  settingValueError,
  settingValueText,
} from "@/lib/live-settings";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";

const ORIGIN = "http://localhost:3200";
const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" },
  });
const problem = (status: number, code: string, reason?: string) =>
  json(status, {
    type: "about:blank",
    title: "Refused",
    status,
    code,
    ...(reason ? { reason } : {}),
    retryable: false,
    correlation_id: "req_test",
  });
const page = (data: unknown[]) => json(200, { data, page: { next_cursor: null, has_more: false } });
const path = (r: Request) => new URL(r.url).pathname;

const ORG = id("org", 1);
const membership = (over: Partial<Membership> = {}): Membership => ({
  id: ORG,
  tenant_id: id("tnt", 1),
  slug: "team-1",
  name: "Team 1",
  status: "active",
  governance: "managed",
  revision: 1,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  role: "org_owner",
  permissions: ["setting.read", "setting.write.general", "setting.write.security"],
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
  ...over,
});
const SESSION = {
  user: {
    id: id("usr", 1),
    name: "Ada Example",
    display_name: null,
    email: "ada@example.test",
    email_verified: true,
  },
  csrf_token: "tok_test",
  signed_in_at: "2026-12-24T07:00:00Z",
  second_factor_at: null,
  expires_at: null,
  idle_timeout_seconds: null,
} as Session;

/** The server's five settings as `GET …/settings` sends them, untouched by the organization. */
const base = {
  min: null,
  max: null,
  units: null,
  allowed_values: null,
  source: "default",
  override: "restrict_only",
  can_write: true,
  effect: "immediate",
  revision: 1,
  updated_at: null,
  updated_by: null,
} as const;
const SETTINGS: Setting[] = [
  {
    ...base,
    key: "auth.mfa.requirement",
    group: "security",
    description:
      "Who must use a second factor. Privileged roles always need one before they change anything.",
    type: "enum",
    allowed_values: ["privileged_roles", "everyone"],
    value: "privileged_roles",
    default_value: "privileged_roles",
  },
  {
    ...base,
    key: "auth.session.absolute_lifetime",
    group: "security",
    description: "Hours until a browser session ends, however active it is.",
    type: "integer",
    min: 1,
    max: 12,
    units: "hours",
    value: 12,
    default_value: 12,
  },
  {
    ...base,
    key: "auth.session.idle_timeout",
    group: "security",
    description: "Minutes without activity until a browser session ends.",
    type: "integer",
    min: 5,
    max: 30,
    units: "minutes",
    value: 30,
    default_value: 30,
  },
  {
    ...base,
    key: "auth.step_up.max_age",
    group: "security",
    description: "Minutes for which a second factor counts as fresh for a sensitive action.",
    type: "integer",
    min: 1,
    max: 15,
    units: "minutes",
    value: 15,
    default_value: 15,
  },
  {
    ...base,
    key: "invitation.expiry",
    group: "members",
    description: "Days until an invitation can no longer be accepted.",
    type: "integer",
    min: 1,
    max: 7,
    units: "days",
    value: 7,
    default_value: 7,
  },
];
const setting = (key: string, over: Partial<Setting> = {}): Setting => ({
  ...SETTINGS.find((s) => s.key === key)!,
  ...over,
});
const settings = (over: Record<string, Partial<Setting>> = {}) =>
  SETTINGS.map((s) => ({ ...s, ...over[s.key] }));

describe("the settings API", () => {
  const client = createApiClient({ baseUrl: ORIGIN });
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
  });

  it("reads every setting on one page", async () => {
    net.route = () => page(SETTINGS);
    const result = await listSettings(client, ORG);
    expect(result.ok && result.data).toEqual(SETTINGS);
    expect(path(net.seen[0]!)).toBe(`/api/v1/orgs/${ORG}/settings`);
  });

  it("changes one setting against its own revision, and sends null to go back", async () => {
    net.route = () => json(200, setting("invitation.expiry", { value: 3, revision: 5 }));
    const result = await changeSetting(client, ORG, { key: "invitation.expiry", revision: 4 }, 3);
    expect(result.ok).toBe(true);
    const sent = net.seen[0]!;
    expect(sent.method).toBe("PUT");
    expect(path(sent)).toBe(`/api/v1/orgs/${ORG}/settings/invitation.expiry`);
    expect(sent.headers.get("If-Match")).toBe('"4"');
    expect(sent.headers.get("X-CSRF-Token")).toBe("tok_test");
    expect(JSON.parse(net.bodies[0]!)).toEqual({ value: 3 });
    await changeSetting(client, ORG, { key: "invitation.expiry", revision: 5 }, null);
    expect(JSON.parse(net.bodies[1]!)).toEqual({ value: null });
  });
});

describe("the words for the server's settings", () => {
  const registry = readFileSync(
    join(process.cwd(), "../../services/api-gateway/src/settings/registry.ts"),
    "utf8",
  );
  const serverKeys = [...registry.matchAll(/key: "([a-z_.]+)"/g)].map((m) => m[1]);

  it("name every key the server has, and nothing else", () => {
    expect(serverKeys.length).toBeGreaterThan(0);
    expect(Object.keys(SETTING_COPY).sort()).toEqual([...serverKeys].sort());
  });

  it("show a key the app has no words for by its key", () => {
    expect(settingLabel({ key: "auth.future.rule" })).toBe("auth.future.rule");
    expect(settingLabel({ key: "auth.session.idle_timeout" })).toBe("Idle sign-out");
  });

  it("say values and limits with the server's units", () => {
    const mfa = setting("auth.mfa.requirement");
    expect(settingValueText(mfa, "everyone")).toBe("Everyone");
    expect(settingValueText(mfa, "later_value")).toBe("later_value");
    const idle = setting("auth.session.idle_timeout");
    expect(settingValueText(idle, 20)).toBe("20 minutes");
    expect(settingRangeText(idle)).toBe("5 to 30 minutes.");
    expect(settingRangeText(mfa)).toBeNull();
  });

  it("check a value against the server's own limits before sending it", () => {
    const idle = setting("auth.session.idle_timeout");
    expect(settingValueError(idle, 20)).toBeNull();
    expect(settingValueError(idle, 4)).toBe("Enter a number from 5 to 30.");
    expect(settingValueError(idle, 31)).toBe("Enter a number from 5 to 30.");
    expect(settingValueError(idle, 7.5)).toBe("Enter a whole number.");
    expect(settingValueError(idle, Number.NaN)).toBe("Enter a whole number.");
    const mfa = setting("auth.mfa.requirement");
    expect(settingValueError(mfa, "everyone")).toBeNull();
    expect(settingValueError(mfa, "nobody")).toBe("Choose one of the options.");
  });
});

describe("General in the live Settings", () => {
  it("opens with setting.read and leaves out the groups it doesn't draw from search", () => {
    expect(liveSectionAccess("general", membership())).toBe("open");
    expect(liveSectionAccess("general", membership({ permissions: ["member.read"] }))).toBe(
      "no-access",
    );
    expect(liveSectionAccess("general", null)).toBe("needs-organization");
    const targets = liveSearchIndex(membership())
      .filter((e) => e.sectionId === "general")
      .map((e) => e.target);
    expect(targets).toEqual(expect.arrayContaining([null, "section-defaults", "section-security"]));
    expect(targets).not.toContain("section-workspace-type");
    expect(targets).not.toContain("section-always-on");
  });
});

describe("the live General panel", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
  });

  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  async function render(m: Membership = membership()) {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            <LiveOrganizationProvider membership={m}>
              <LiveGeneralPanel />
            </LiveOrganizationProvider>
          </SettingsNavProvider>
        </LiveSessionProvider>,
      );
    });
    await settle();
  }
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  const click = async (b: HTMLButtonElement | undefined) => {
    expect(b, "button").toBeTruthy();
    await act(async () => b!.click());
    await settle();
  };
  const typeInto = async (key: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`#setting-${CSS.escape(key)}`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const choose = async (key: string, value: string) => {
    const el = host.querySelector<HTMLSelectElement>(`#setting-${CSS.escape(key)}`)!;
    await act(async () => {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const control = (key: string) =>
    host.querySelector<HTMLInputElement | HTMLSelectElement>(`#setting-${CSS.escape(key)}`)!;
  const puts = () => net.seen.filter((r) => r.method === "PUT");

  /** A backend with the five settings, and the changes it answers by key. */
  function serve(
    list: Setting[] = SETTINGS,
    answers: Record<string, (r: Request, body: { value: unknown }) => Response> = {},
  ) {
    net.route = (r) => {
      if (r.method === "GET" && path(r) === `/api/v1/orgs/${ORG}/settings`) return page(list);
      const key = path(r).split("/settings/")[1];
      if (r.method === "PUT" && key && answers[key]) {
        return answers[key](r, JSON.parse(net.bodies[net.bodies.length - 1]!));
      }
      throw new Error(`unexpected ${r.method} ${path(r)}`);
    };
  }

  it("draws the server's settings in the approved groups, with their limits and sources", async () => {
    serve(
      settings({
        "auth.session.idle_timeout": {
          value: 20,
          source: "organization",
          revision: 3,
          updated_at: "2026-12-20T10:00:00Z",
          updated_by: { user_id: id("usr", 1), name: "Ada Example" },
        },
      }),
    );
    await render();
    expect(host.textContent).toContain("Applies to everyone in Team 1 · you are Owner");
    const groups = [...host.querySelectorAll(".sd-group-title")].map((h) => h.textContent);
    expect(groups).toEqual(["Organization defaults", "Security policy"]);
    expect(host.textContent).toContain("Invitation expiry");
    expect(host.textContent).toContain("Days until an invitation can no longer be accepted.");
    expect(host.textContent).toContain("1 to 7 days.");
    expect(host.textContent).toContain("An organization can only make it stricter.");
    expect(host.textContent).toContain("Takes effect immediately.");
    expect(host.textContent).toContain(
      "Set for Team 1. Without it: 30 minutes from the AgentForge platform.",
    );
    expect(host.textContent).toContain("Inherited from the AgentForge platform.");
    expect((control("auth.session.idle_timeout") as HTMLInputElement).value).toBe("20");
    const mfa = control("auth.mfa.requirement") as HTMLSelectElement;
    expect([...mfa.options].map((o) => o.textContent)).toEqual(["Privileged roles", "Everyone"]);
    expect(host.textContent).toContain("by Ada Example");
    expect(host.textContent).toContain("No unsaved changes");
    expect(host.textContent).not.toMatch(/Simulat|Sample|Preview|fixture|synthetic/i);
    // The preview's groups that have no source on the server are not drawn.
    expect(host.textContent).not.toContain("Always on");
    expect(host.textContent).not.toContain("Workspace type");
  });

  it("saves each change against its own revision and shows the server's answer", async () => {
    serve(SETTINGS, {
      "invitation.expiry": (_r, b) =>
        json(
          200,
          setting("invitation.expiry", {
            value: b.value as number,
            source: "organization",
            revision: 2,
          }),
        ),
      "auth.session.idle_timeout": (_r, b) =>
        json(
          200,
          setting("auth.session.idle_timeout", {
            value: b.value as number,
            source: "organization",
            revision: 2,
          }),
        ),
    });
    await render();
    await typeInto("invitation.expiry", "3");
    await typeInto("auth.session.idle_timeout", "15");
    expect(host.textContent).toContain("2 unsaved changes");
    await click(button("Save changes"));
    expect(puts().map((r) => [path(r).split("/settings/")[1], r.headers.get("If-Match")])).toEqual([
      ["auth.session.idle_timeout", '"1"'],
      ["invitation.expiry", '"1"'],
    ]);
    expect(net.bodies.filter((b) => b).map((b) => JSON.parse(b))).toEqual([
      { value: 15 },
      { value: 3 },
    ]);
    expect(host.textContent).toContain("2 changes saved.");
    expect(host.textContent).toContain(
      "Set for Team 1. Without it: 7 days from the AgentForge platform.",
    );
  });

  it("goes back to the platform's value with null", async () => {
    serve(settings({ "invitation.expiry": { value: 3, source: "organization", revision: 4 } }), {
      "invitation.expiry": () => json(200, setting("invitation.expiry", { revision: 5 })),
    });
    await render();
    await click(button("Use inherited value"));
    expect(host.textContent).toContain(
      "Will go back to 7 days, the AgentForge platform’s value, when saved.",
    );
    await click(button("Save changes"));
    expect(puts()[0]!.headers.get("If-Match")).toBe('"4"');
    expect(JSON.parse(net.bodies[net.bodies.length - 1]!)).toEqual({ value: null });
    expect(host.textContent).toContain("1 change saved.");
    expect(host.textContent).toContain("Inherited from the AgentForge platform.");
  });

  it("sends nothing for a value outside the server's limits, and says why beside it", async () => {
    serve();
    await render();
    await typeInto("invitation.expiry", "9");
    await click(button("Save changes"));
    expect(puts()).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Enter a number from 1 to 7.");
    expect(control("invitation.expiry").getAttribute("aria-invalid")).toBe("true");
    await typeInto("invitation.expiry", "");
    await click(button("Save changes"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Enter a whole number.");
    expect(puts()).toHaveLength(0);
  });

  it("shows a value looser than the platform allows beside its row", async () => {
    serve(SETTINGS, {
      "invitation.expiry": () => problem(403, "policy.denied", "exceeds_restriction"),
    });
    await render();
    await typeInto("invitation.expiry", "6");
    await click(button("Save changes"));
    expect(host.textContent).toContain(
      "This is looser than the platform allows. An organization can only make it stricter.",
    );
    expect(host.textContent).toContain("1 unsaved change");
  });

  it("stops at another administrator's save and offers the latest", async () => {
    let reads = 0;
    net.route = (r) => {
      if (r.method === "GET") {
        reads += 1;
        return page(
          reads === 1
            ? SETTINGS
            : settings({ "invitation.expiry": { value: 2, source: "organization", revision: 2 } }),
        );
      }
      return problem(412, "precondition.failed");
    };
    await render();
    await typeInto("invitation.expiry", "5");
    await click(button("Save changes"));
    expect(host.textContent).toContain("Someone else saved first");
    expect((control("invitation.expiry") as HTMLInputElement).value).toBe("5");
    await click(button("Load the latest and discard mine"));
    expect(reads).toBe(2);
    expect((control("invitation.expiry") as HTMLInputElement).value).toBe("2");
    expect(host.textContent).not.toContain("Someone else saved first");
  });

  it("asks for a second factor when the security policy needs one, and keeps the change unsent", async () => {
    serve(SETTINGS, {
      "auth.mfa.requirement": () => problem(401, "auth.step_up_required", "mfa"),
    });
    await render();
    await choose("auth.mfa.requirement", "everyone");
    await click(button("Save changes"));
    const link = [...host.querySelectorAll("a")].find((a) =>
      a.textContent?.includes("Confirm with a second factor"),
    );
    expect(link?.getAttribute("href")).toContain("acr=mfa");
    expect(host.textContent).toContain("1 unsaved change");
    expect(host.textContent).not.toContain("saved.");
  });

  it("is read-only where the server says the person can't write, or a setting is locked", async () => {
    serve(
      settings({
        "auth.mfa.requirement": { can_write: false },
        "auth.session.absolute_lifetime": { can_write: false },
        "auth.session.idle_timeout": { can_write: false },
        "auth.step_up.max_age": { can_write: false, override: "locked" },
        "invitation.expiry": { can_write: false },
      }),
    );
    await render(membership({ role: "auditor", permissions: ["setting.read"] }));
    for (const s of SETTINGS) expect(control(s.key).disabled, s.key).toBe(true);
    expect(button("Save changes")).toBeUndefined();
    expect(host.textContent).toContain(
      "Read-only for Auditor. Your role can’t change these settings.",
    );
    expect(host.textContent).toContain("Locked by AgentForge for every organization: 15 minutes.");
    expect(host.textContent).toContain("Your role can’t change it.");
  });

  it("shows a failed read as a refusal, never as an empty list", async () => {
    net.route = () => problem(403, "auth.forbidden");
    await render();
    expect(host.textContent).not.toContain("Organization defaults");
    expect(host.textContent).not.toContain("no settings");
    expect(host.querySelector('[role="alert"], [role="status"]')).toBeTruthy();
  });
});
