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

const nav = vi.hoisted(() => ({ replaced: [] as string[], search: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push() {},
    replace(to: string) {
      nav.replaced.push(to);
    },
    back() {},
    prefetch() {},
  }),
  usePathname: () => "/",
  useSearchParams: () => nav.search,
}));

import {
  answerInvitation,
  endMySession,
  listMySessions,
  updateMe,
  type Me,
  type Membership,
} from "@/api/account";
import { createApiClient } from "@/api/client";
import { setCsrfToken } from "@/api/csrf";
import type { Session } from "@/api/auth";
import {
  AFTER_LEAVING_CURRENT,
  LiveAccountPanel,
  profileChange,
  validateProfile,
} from "@/components/live/settings/account";
import { LiveLoginPanel } from "@/components/live/settings/login";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import {
  SettingsNavProvider,
  useSettingsNav,
  useUnsavedChanges,
} from "@/components/settings/settings-context";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";
import { timeZoneOptions } from "@/lib/time-zones";

const ORIGIN = "http://localhost:3200";
/** An ID in the contract's form: prefix, then 26 Crockford base-32 characters. */
const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": status >= 400 ? "application/problem+json" : "application/json",
      ...headers,
    },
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

const ME: Me = {
  id: id("usr", 1),
  name: "Ada Example",
  email: "ada@example.test",
  email_verified: true,
  display_name: null,
  title: "Engineer",
  time_zone: "Europe/London",
  last_organization_id: null,
  revision: 3,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
};
const SESSION: Session = {
  user: {
    id: ME.id,
    name: ME.name,
    display_name: null,
    email: ME.email,
    email_verified: true,
  },
  csrf_token: "tok_test",
  signed_in_at: "2026-12-24T07:00:00Z",
  second_factor_at: null,
  expires_at: null,
  idle_timeout_seconds: null,
} as Session;
const page = (data: unknown[], next: string | null = null) =>
  json(200, { data, page: { next_cursor: next, has_more: next !== null } });

const path = (r: Request) => new URL(r.url).pathname;
const membership = (n: number, over: Partial<Membership> = {}): Membership => ({
  id: id("org", n),
  tenant_id: id("tnt", n),
  slug: `team-${n}`,
  name: `Team ${n}`,
  status: "active",
  governance: "managed",
  revision: 1,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  role: "member",
  permissions: ["member.read", "member.leave"],
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
  ...over,
});

describe("the account API", () => {
  const client = createApiClient({ baseUrl: ORIGIN });
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
  });

  it("saves the profile against the revision it read, with the CSRF token", async () => {
    net.route = () => json(200, { ...ME, revision: 4 });
    const result = await updateMe(client, 3, {
      display_name: "Ada",
      title: null,
      time_zone: "UTC",
    });
    expect(result.ok).toBe(true);
    const r = net.seen[0]!;
    expect(r.method).toBe("PATCH");
    expect(path(r)).toBe("/api/v1/me");
    expect(r.headers.get("If-Match")).toBe('"3"');
    expect(r.headers.get("X-CSRF-Token")).toBe("tok_test");
    expect(JSON.parse(net.bodies[0]!)).toEqual({
      display_name: "Ada",
      title: null,
      time_zone: "UTC",
    });
  });

  it("reads further pages with the cursor and ends one session by its ID", async () => {
    net.route = (r) => (r.method === "GET" ? page([], null) : json(204, null));
    await listMySessions(client, "cur_2");
    expect(new URL(net.seen[0]!.url).searchParams.get("cursor")).toBe("cur_2");
    await endMySession(client, id("ses", 7));
    expect(net.seen[1]!.method).toBe("DELETE");
    expect(path(net.seen[1]!)).toBe(`/api/v1/me/sessions/${id("ses", 7)}`);
  });

  it("answers an invitation by its ID, with the decision's own Idempotency-Key", async () => {
    net.route = () => json(204, null);
    await answerInvitation(client, "decline", id("inv", 2), "key-0123456789abcdef");
    const r = net.seen[0]!;
    expect(path(r)).toBe("/api/v1/invitations/decline");
    expect(r.headers.get("Idempotency-Key")).toBe("key-0123456789abcdef");
    expect(JSON.parse(net.bodies[0]!)).toEqual({ invitation_id: id("inv", 2) });
  });
});

describe("the profile form's rules", () => {
  it("trims, and sends an empty field as null", () => {
    expect(profileChange({ display_name: "  ", title: " Lead ", time_zone: "" })).toEqual({
      display_name: null,
      title: "Lead",
      time_zone: null,
    });
  });

  it("refuses control characters and text over the contract's 100 characters", () => {
    expect(validateProfile({ display_name: "a\u202eb", title: "", time_zone: "" })).toEqual({
      display_name: "Remove line breaks and control characters.",
    });
    expect(
      validateProfile({ display_name: "", title: "x".repeat(101), time_zone: "" }).title,
    ).toMatch(/at most 100/);
    expect(validateProfile({ display_name: "x".repeat(100), title: "", time_zone: "" })).toEqual(
      {},
    );
  });

  it("offers IANA time zones with UTC first, and keeps a saved one the browser doesn't list", () => {
    const zones = timeZoneOptions(null);
    expect(zones[0]).toBe("UTC");
    expect(zones.filter((z) => z === "UTC")).toHaveLength(1);
    expect(timeZoneOptions("Mars/Olympus")[0]).toBe("Mars/Olympus");
  });
});

describe("the live account panels", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    nav.replaced = [];
    nav.search = new URLSearchParams("settings=account");
    setCsrfToken("tok_test");
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
  });

  async function render(node: React.ReactNode) {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            {node}
          </SettingsNavProvider>
        </LiveSessionProvider>,
      );
    });
    await settle();
  }
  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

  it("shows the profile, the identity provider's actions and no sample", async () => {
    net.route = (r) =>
      path(r) === "/api/v1/me"
        ? json(200, ME)
        : path(r) === "/api/v1/me/organizations"
          ? page([])
          : page([]);
    await render(<LiveAccountPanel />);
    expect(host.textContent).toContain("Ada Example");
    expect(host.textContent).toContain("ada@example.test");
    const actions = [...host.querySelectorAll<HTMLAnchorElement>("a.af-btn")].map((a) =>
      a.getAttribute("href"),
    );
    expect(actions).toContain(
      "/api/v1/auth/login?return=%2F%3Fsettings%3Daccount&action=update_profile",
    );
    expect(actions).toContain(
      "/api/v1/auth/login?return=%2F%3Fsettings%3Daccount&action=update_email",
    );
    expect(host.textContent).toContain("You don’t belong to an organization yet.");
    expect(host.textContent).toContain("No pending invitations.");
    expect(host.textContent).not.toMatch(/Sample|simulat|Preview/i);
  });

  it("never shows an empty list when a list can't be read", async () => {
    net.route = (r) =>
      path(r) === "/api/v1/me"
        ? json(200, ME)
        : new Response("Internal Server Error", { status: 500 });
    await render(<LiveAccountPanel />);
    expect(host.textContent).not.toContain("You don’t belong to an organization yet.");
    expect(host.textContent).not.toContain("No pending invitations.");
    expect(host.textContent).toContain("Something went wrong");
  });

  it("says when the profile changed elsewhere instead of overwriting it (412)", async () => {
    net.route = (r) =>
      path(r) === "/api/v1/me"
        ? r.method === "PATCH"
          ? problem(412, "precondition.failed")
          : json(200, ME)
        : page([]);
    await render(<LiveAccountPanel />);
    const input = host.querySelector<HTMLInputElement>("#profile-display_name")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Ada");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLFormElement>("form.sd-form")!.requestSubmit();
    });
    await settle();
    const patch = net.seen.find((r) => r.method === "PATCH")!;
    expect(patch.headers.get("If-Match")).toBe('"3"');
    expect(host.textContent).toContain("Your profile changed elsewhere");
    expect(host.textContent).toContain("Load the latest and discard mine");
  });

  it("opens the session-expired page, keeping this address, when the session has ended", async () => {
    net.route = () => problem(401, "auth.unauthenticated");
    await render(<LiveAccountPanel />);
    expect(nav.replaced).toContain("/auth/session-expired?return=%2F%3Fsettings%3Daccount");
  });

  it("asks for a fresh sign-in when ending the other sessions needs one", async () => {
    nav.search = new URLSearchParams("settings=login");
    const sessions = [
      {
        id: id("ses", 1),
        clients: ["forge-web"],
        device: "Firefox on Linux",
        second_factor: false,
        signed_in_at: "2026-12-24T07:00:00Z",
        last_active_at: "2026-12-24T07:30:00Z",
        current: true,
      },
      {
        id: id("ses", 2),
        clients: ["forge-web", "forge-cli"],
        device: "Chrome on macOS",
        second_factor: true,
        signed_in_at: "2026-12-20T07:00:00Z",
        last_active_at: "2026-12-23T07:30:00Z",
        current: false,
      },
    ];
    net.route = (r) =>
      r.method === "GET" ? page(sessions) : problem(401, "auth.step_up_required", "sign_in_again");
    await render(<LiveLoginPanel />);
    expect(host.textContent).toContain("Chrome on macOS · with Forge CLI");
    expect(host.textContent).toContain("This session");
    expect(host.textContent).toContain("This sign-in did not use a second factor.");
    const all = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Sign out everywhere else"),
    )!;
    await act(async () => all.click());
    const confirm = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Sign out the others",
    )!;
    await act(async () => confirm.click());
    await settle();
    const post = net.seen.find((r) => r.method === "POST")!;
    expect(path(post)).toBe("/api/v1/me/sessions/revoke-others");
    const again = [...host.querySelectorAll<HTMLAnchorElement>("a")].find(
      (a) => a.textContent === "Sign in again",
    )!;
    expect(again.getAttribute("href")).toBe(
      "/api/v1/auth/login?return=%2F%3Fsettings%3Dlogin&prompt=login",
    );
  });
});

describe("leaving an organization", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    nav.replaced = [];
    nav.search = new URLSearchParams("settings=account");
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
  async function render(current: Membership | null) {
    const panel = <LiveAccountPanel />;
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            {current ? (
              <LiveOrganizationProvider membership={current}>{panel}</LiveOrganizationProvider>
            ) : (
              panel
            )}
          </SettingsNavProvider>
        </LiveSessionProvider>,
      );
    });
    await settle();
  }
  /** The organizations the server lists, and what it answers to a leave. */
  function serve(orgs: Membership[], leave: () => Response) {
    let list = orgs;
    net.route = (r) => {
      if (path(r) === "/api/v1/me") return json(200, ME);
      if (path(r) === "/api/v1/me/organizations") return page(list);
      const m = /^\/api\/v1\/orgs\/([^/]+)\/leave$/.exec(path(r));
      if (m && r.method === "POST") {
        const answer = leave();
        if (answer.ok) list = list.filter((o) => o.id !== m[1]);
        return answer;
      }
      return page([]);
    };
  }
  const button = (name: RegExp) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      name.test((b.textContent ?? "").trim()),
    );
  async function leave(name: string) {
    const open = button(new RegExp(`^Leave ${name}$`));
    expect(open, `Leave ${name}`).toBeDefined();
    await act(async () => open!.click());
    // Nothing is sent before the question is answered.
    expect(net.seen.some((r) => r.method === "POST")).toBe(false);
    expect(host.textContent).toContain(`Leave ${name}?`);
    const confirm = [...host.querySelectorAll<HTMLButtonElement>("button")].filter(
      (b) => b.textContent?.trim() === "Leave",
    );
    expect(confirm).toHaveLength(1);
    await act(async () => confirm[0]!.click());
    await settle();
  }

  it("asks first, then leaves with the CSRF token and says so", async () => {
    serve([membership(1), membership(2)], () => json(204, null));
    await render(null);
    await leave("Team 2");
    const sent = net.seen.filter((r) => r.method === "POST");
    expect(sent.map(path)).toEqual([`/api/v1/orgs/${id("org", 2)}/leave`]);
    expect(sent[0]!.headers.get("X-CSRF-Token")).toBe("tok_test");
    expect(host.textContent).toContain("You left Team 2");
    expect(host.textContent).toContain("An owner has to invite you again to return.");
    // The list is read again, and the organization is gone from it.
    expect(button(/^Leave Team 2$/)).toBeUndefined();
    expect(button(/^Leave Team 1$/)).toBeDefined();
    expect(nav.replaced).toEqual([]);
  });

  it("says why when the last owner may not leave, and keeps the organization", async () => {
    serve([membership(1, { role: "org_owner" })], () =>
      problem(403, "policy.denied", "last_owner"),
    );
    await render(null);
    await leave("Team 1");
    expect(host.textContent).toContain(
      "An organization needs at least one owner. Make someone else owner first.",
    );
    expect(host.textContent).not.toContain("You left");
    expect(button(/^Leave Team 1$/)).toBeDefined();
    expect(nav.replaced).toEqual([]);
  });

  it("goes to the organization choice after leaving the organization that is open", async () => {
    const open = membership(1);
    serve([open, membership(2)], () => json(204, null));
    await render(open);
    await leave("Team 1");
    expect(nav.replaced).toEqual([AFTER_LEAVING_CURRENT]);
    expect(AFTER_LEAVING_CURRENT).toBe("/auth/select-organization");
  });

  it("stays on the page after leaving another organization than the open one", async () => {
    const open = membership(1);
    serve([open, membership(2)], () => json(204, null));
    await render(open);
    await leave("Team 2");
    expect(nav.replaced).toEqual([]);
    expect(host.textContent).toContain("You left Team 2");
  });

  it("offers no Leave for the personal workspace", async () => {
    serve([membership(3, { governance: "personal", role: "org_owner" })], () => json(204, null));
    await render(null);
    expect(host.textContent).toContain("Stays with your account");
    expect(button(/^Leave/)).toBeUndefined();
  });
});

describe("the unsaved-changes question", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    nav.search = new URLSearchParams("settings=account");
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
  });

  it("waits for a save that asks the server, then goes on", async () => {
    let finish: (ok: boolean) => void = () => {};
    const saving = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    let closed = false;
    const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => {
      closed = true;
    });
    function Form() {
      useUnsavedChanges(true, { label: "Profile", save: () => saving, discard() {} });
      const n = useSettingsNav();
      return (
        <>
          <button type="button" id="close" onClick={() => n.close()} />
          {n.guard ? (
            <button type="button" id="save" onClick={n.guard.save}>
              {n.guard.label}
            </button>
          ) : null}
        </>
      );
    }
    await act(async () => {
      root = createRoot(host);
      root.render(
        <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
          <Form />
        </SettingsNavProvider>,
      );
    });
    await act(async () => host.querySelector<HTMLButtonElement>("#close")!.click());
    expect(host.querySelector("#save")?.textContent).toBe("Profile");
    await act(async () => host.querySelector<HTMLButtonElement>("#save")!.click());
    // Still saving: the dialog has not closed.
    expect(closed).toBe(false);
    await act(async () => {
      finish(true);
      await saving;
    });
    expect(closed).toBe(true);
    expect(host.querySelector("#save")).toBeNull();
    pushState.mockRestore();
  });
});
