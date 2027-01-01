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
    /**
     * The teams and invitations lists, which People shows below the members, answered by their
     * path's last segment; with null every request goes to `route`.
     */
    lists: null as Record<string, () => Response> | null,
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    state.seen.push(request);
    state.bodies.push(await request.clone().text());
    const list = state.lists?.[new URL(request.url).pathname.split("/").pop() ?? ""];
    if (list) return list();
    return state.route(request);
  }) as typeof fetch;
  return state;
});

const nav = vi.hoisted(() => ({
  replaced: [] as string[],
  pathname: "/team-1",
  search: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push() {},
    replace(to: string) {
      nav.replaced.push(to);
    },
    back() {},
    prefetch() {},
  }),
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
}));

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import { setCsrfToken } from "@/api/csrf";
import {
  changeMemberRole,
  listMembers,
  memberName,
  memberQuery,
  removeMember,
  type Member,
} from "@/api/members";
import type { Organization } from "@/api/organizations";
import { LiveOrganizationStart } from "@/components/live/organizations";
import { LiveWorkspaceLayout } from "@/components/live/workspace/shell";
import { liveSearchIndex } from "@/components/live/settings/LiveSettingsDialog";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { appendMembers, LivePeoplePanel, roleBlocked } from "@/components/live/settings/people";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { allows, liveSectionAccess } from "@/lib/live-sections";
import { ORG_ROLE_SUMMARIES } from "@/lib/role-summaries";
import { ORG_ROLES } from "@/lib/roles";
import { parseLocation, sameScreenSettingsLocation } from "@/lib/settings-sections";

const ORIGIN = "http://localhost:3200";
/** An ID in the contract's form: prefix, then 26 Crockford base-32 characters. */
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
const page = (data: unknown[], next: string | null = null) =>
  json(200, { data, page: { next_cursor: next, has_more: next !== null } });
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
  role: "org_admin",
  permissions: ["member.read", "member.manage"],
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
  ...over,
});
const member = (n: number, over: Partial<Member> = {}): Member => ({
  user_id: id("usr", n),
  name: `Person ${n}`,
  email: `person${n}@example.test`,
  role: "member",
  teams: [],
  joined_at: "2026-12-03T10:00:00Z",
  revision: 1,
  is_you: false,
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

describe("the members API", () => {
  const client = createApiClient({ baseUrl: ORIGIN });
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
  });

  it("searches with a trimmed query and a role, and leaves out what is blank", async () => {
    net.route = () => page([member(2)], "cur_2");
    const result = await listMembers(client, ORG, { q: "  ada ", role: "auditor" });
    expect(result.ok && result.data).toEqual({ data: [member(2)], nextCursor: "cur_2" });
    const url = new URL(net.seen[0]!.url);
    expect(url.pathname).toBe(`/api/v1/orgs/${ORG}/members`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: "ada", role: "auditor" });
    expect(memberQuery({ q: "   ", role: null, cursor: null })).toEqual({});
    expect(memberQuery({ q: "x".repeat(150) }).q).toHaveLength(100);
    expect(memberQuery({ cursor: "c" })).toEqual({ cursor: "c" });
  });

  it("changes a role against the revision it read, with the CSRF token", async () => {
    net.route = () => json(200, member(2, { role: "auditor", revision: 5 }));
    const result = await changeMemberRole(client, ORG, member(2, { revision: 4 }), "auditor");
    expect(result.ok).toBe(true);
    const sent = net.seen[0]!;
    expect(sent.method).toBe("PATCH");
    expect(path(sent)).toBe(`/api/v1/orgs/${ORG}/members/${id("usr", 2)}`);
    expect(sent.headers.get("If-Match")).toBe('"4"');
    expect(sent.headers.get("X-CSRF-Token")).toBe("tok_test");
    expect(JSON.parse(net.bodies[0]!)).toEqual({ role: "auditor" });
  });

  it("removes a member with no body and accepts the empty answer", async () => {
    net.route = () => json(204, null);
    const result = await removeMember(client, ORG, id("usr", 2));
    expect(result.ok).toBe(true);
    expect(net.seen[0]!.method).toBe("DELETE");
    expect(net.bodies[0]).toBe("");
  });

  it("names a member by name, then address, then a neutral word", () => {
    expect(memberName({ name: "Ada", email: "a@example.test" })).toBe("Ada");
    expect(memberName({ name: null, email: "a@example.test" })).toBe("a@example.test");
    expect(memberName({ name: null, email: null })).toBe("This member");
  });
});

describe("which Settings sections the live app opens", () => {
  it("opens the person's own sections everywhere and People only with member.read", () => {
    for (const s of ["account", "login", "appearance", "notifications"] as const) {
      expect(liveSectionAccess(s, null)).toBe("open");
      expect(liveSectionAccess(s, membership({ permissions: [] }))).toBe("open");
    }
    expect(liveSectionAccess("people", null)).toBe("needs-organization");
    expect(liveSectionAccess("people", membership())).toBe("open");
    expect(liveSectionAccess("people", membership({ permissions: ["team.read"] }))).toBe(
      "no-access",
    );
  });

  it("calls the sections it does not have yet planned, whatever the permissions", () => {
    const all = membership({ permissions: ["setting.read", "entitlement.read", "audit.read"] });
    for (const s of ["integrations", "billing", "models"] as const)
      expect(liveSectionAccess(s, all)).toBe("planned");
  });

  it("searches People's teams and invitations except in a personal workspace", () => {
    const groups = (m: Membership) =>
      liveSearchIndex(m)
        .filter((e) => e.sectionId === "people")
        .map((e) => e.target);
    expect(groups(membership())).toEqual(
      expect.arrayContaining(["section-teams", "section-invitations"]),
    );
    const personal = groups(membership({ governance: "personal" }));
    expect(personal).not.toContain("section-teams");
    expect(personal).not.toContain("section-invitations");
    expect(personal).toContain(null);
    expect(liveSearchIndex(null).some((e) => e.sectionId === "people")).toBe(false);
  });

  it("reads a permission from the list only, never from the role", () => {
    expect(allows(membership({ role: "org_owner", permissions: [] }), "member.manage")).toBe(false);
    expect(
      allows(membership({ role: "member", permissions: ["member.manage"] }), "member.manage"),
    ).toBe(true);
  });
});

describe("the role descriptions", () => {
  const matrix = JSON.parse(
    readFileSync(
      join(process.cwd(), "../../packages/contracts/authz/permission-matrix.v1.json"),
      "utf8",
    ),
  ) as {
    roles: { organization: string[] };
    actions: Record<string, { allow?: string[] }>;
  };
  const can = (role: string) =>
    new Set(
      Object.entries(matrix.actions)
        .filter(([, a]) => a.allow?.includes(role))
        .map(([name]) => name),
    );

  it("describe exactly the matrix's organization roles", () => {
    expect([...ORG_ROLES].sort()).toEqual([...matrix.roles.organization].sort());
    for (const r of ORG_ROLES) expect(ORG_ROLE_SUMMARIES[r]).toMatch(/\S/);
  });

  it("claim nothing the matrix does not give", () => {
    const owner = can("org_owner");
    const admin = can("org_admin");
    // An owner: everything an admin can, plus security settings, the type and support access.
    for (const a of admin) expect(owner.has(a), a).toBe(true);
    for (const a of ["setting.write.security", "organization.convert", "support_access.decide"]) {
      expect(owner.has(a), a).toBe(true);
      expect(admin.has(a), a).toBe(false);
    }
    for (const a of [
      "member.manage",
      "team.manage",
      "invitation.manage",
      "project.create",
      "environment.manage",
      "service_identity.manage",
      "setting.write.general",
    ])
      expect(admin.has(a), a).toBe(true);
    const security = can("security_admin");
    for (const a of ["case.create", "evidence.export.approve", "setting.write.security"])
      expect(security.has(a), a).toBe(true);
    for (const a of ["member.read", "project.read", "setting.read", "audit.read"])
      expect(security.has(a), a).toBe(true);
    const billing = can("billing_admin");
    for (const a of ["entitlement.read", "member.read", "project.read", "setting.read"])
      expect(billing.has(a), a).toBe(true);
    // An auditor reads. What else it may do concerns only this person: leaving, asking to hand over a
    // case, and taking back a request of their own.
    const auditor = can("auditor");
    expect(auditor.has("audit.read")).toBe(true);
    const own = ["member.leave", "case.handover.request", "approval.withdraw"];
    const writes = [...auditor].filter((a) => !/\.(read|list)$/.test(a) && !own.includes(a));
    expect(writes).toEqual([]);
    const plain = can("member");
    for (const a of ["project.create", "member.read", "setting.read"])
      expect(plain.has(a), a).toBe(true);
    expect(plain.has("member.manage")).toBe(false);
  });
});

describe("the live People panel", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    // The teams and invitations groups have their own tests (live-teams.test.tsx and
    // live-invitations-org.test.tsx); here they list none.
    net.lists = { teams: () => page([]), invitations: () => page([]) };
    nav.replaced = [];
    nav.pathname = "/team-1";
    nav.search = new URLSearchParams();
    setCsrfToken("tok_test");
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
    vi.useRealTimers();
    net.lists = null;
  });

  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  async function render(item: readonly string[], m: Membership = membership()) {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            <LiveOrganizationProvider membership={m}>
              <LivePeoplePanel item={item} />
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
  const listed = () => net.seen.filter((r) => path(r) === `/api/v1/orgs/${ORG}/members`);

  it("lists the members from the API, marks the person and shows the teams and invitations", async () => {
    net.route = () =>
      page([member(1, { name: "Ada Example", is_you: true, role: "org_admin" }), member(2)]);
    await render([]);
    expect(host.textContent).toContain("Applies to everyone in Team 1 · you are Admin");
    expect(host.textContent).toContain("Ada Example (you)");
    expect(host.textContent).toContain("person2@example.test");
    const link = [...host.querySelectorAll<HTMLAnchorElement>("a.sd-row-link")].find((a) =>
      decodeURIComponent(a.getAttribute("href") ?? "").includes(`people/member/${id("usr", 2)}`),
    );
    expect(link?.textContent).toContain("Person 2");
    // The place in the link opens that member, not the section list.
    const place = new URL(link!.getAttribute("href")!, "http://web.test").searchParams.get(
      "settings",
    );
    expect(parseLocation(place)?.item).toEqual(["member", id("usr", 2)]);
    expect(host.textContent).toContain("Teams");
    expect(host.textContent).toContain("Invitations");
    // No group in People is planned any more.
    expect(host.textContent).not.toContain("Planned");
    expect(host.textContent).not.toMatch(/Sample|simulat|Preview|Northwind/i);
  });

  it("shows no teams or invitations in a personal workspace, which has nobody to add", async () => {
    net.route = () => page([member(1, { name: "Ada Example", is_you: true, role: "org_owner" })]);
    await render([], membership({ governance: "personal", role: "org_owner" }));
    expect(host.textContent).toContain("A personal workspace has you alone");
    expect(host.textContent).toContain("Ada Example (you)");
    expect(host.querySelector("#section-teams")).toBeNull();
    expect(host.querySelector("#section-invitations")).toBeNull();
    expect(host.textContent).not.toContain("Planned");
  });

  it("shows a failed read as the API's refusal, never as an empty list", async () => {
    net.route = () => problem(403, "auth.forbidden");
    await render([]);
    expect(host.textContent).not.toContain("No members");
    expect(host.textContent).toContain("You can’t do this");
    expect(host.querySelectorAll(".sd-list-row")).toHaveLength(0);
  });

  it("searches on Enter, with the role filter, and offers to clear an empty result", async () => {
    net.route = (r) =>
      new URL(r.url).searchParams.has("q") ? page([]) : page([member(1, { is_you: true })]);
    await render([]);
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "  nobody ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      host.querySelector<HTMLFormElement>('form[role="search"]')!.requestSubmit(),
    );
    await settle();
    const last = new URL(listed().at(-1)!.url);
    expect(last.searchParams.get("q")).toBe("nobody");
    expect(host.textContent).toContain("Nothing matches these filters.");
    await click(button("Clear filters"));
    expect(new URL(listed().at(-1)!.url).searchParams.has("q")).toBe(false);
    expect(input.value).toBe("");
  });

  it("searches by itself after typing pauses", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    net.route = () => page([member(1, { is_you: true })]);
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            <LiveOrganizationProvider membership={membership()}>
              <LivePeoplePanel item={[]} />
            </LiveOrganizationProvider>
          </SettingsNavProvider>
        </LiveSessionProvider>,
      );
    });
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    const before = listed().length;
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "ad");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(listed().length).toBe(before);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(listed().length).toBe(before + 1);
    expect(new URL(listed().at(-1)!.url).searchParams.get("q")).toBe("ad");
  });

  it("loads the next page with the cursor and does not repeat anybody", async () => {
    net.route = (r) =>
      new URL(r.url).searchParams.get("cursor") === "cur_2"
        ? page([member(2), member(3)])
        : page([member(1, { is_you: true }), member(2)], "cur_2");
    await render([]);
    await click(button("Show more members"));
    expect(host.querySelectorAll(".sd-list-row")).toHaveLength(3);
    expect(button("Show more members")).toBeUndefined();
    expect(appendMembers([member(1)], [member(1), member(4)]).map((m) => m.user_id)).toEqual([
      id("usr", 1),
      id("usr", 4),
    ]);
  });

  it("changes a role after confirming, against the revision read", async () => {
    const target = member(2, { revision: 7 });
    net.route = (r) =>
      r.method === "PATCH"
        ? json(200, { ...target, role: "auditor", revision: 8 })
        : json(200, target);
    await render(["member", target.user_id]);
    const select = host.querySelector<HTMLSelectElement>("#member-role")!;
    expect(select.disabled).toBe(false);
    await act(async () => {
      select.value = "auditor";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("Save role"));
    expect(host.textContent).toContain("Make Person 2 auditor?");
    await click(button("Change role"));
    const patch = net.seen.find((r) => r.method === "PATCH")!;
    expect(patch.headers.get("If-Match")).toBe('"7"');
    expect(host.textContent).toContain("Role changed to Auditor.");
  });

  it("shows the API's refusal for the last owner", async () => {
    const target = member(2, { role: "org_owner" });
    net.route = (r) =>
      r.method === "PATCH" ? problem(403, "policy.denied", "last_owner") : json(200, target);
    await render(["member", target.user_id], membership({ role: "org_owner" }));
    const select = host.querySelector<HTMLSelectElement>("#member-role")!;
    await act(async () => {
      select.value = "member";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("Save role"));
    await click(button("Change role"));
    expect(host.textContent).toContain("An organization needs at least one owner");
    expect(host.textContent).not.toContain("Role changed");
  });

  it("asks for a second factor when the API does, and keeps this place to come back to", async () => {
    nav.search = new URLSearchParams(`settings=people/member/${id("usr", 2)}`);
    const target = member(2);
    net.route = (r) =>
      r.method === "PATCH" ? problem(401, "auth.step_up_required") : json(200, target);
    await render(["member", target.user_id]);
    const select = host.querySelector<HTMLSelectElement>("#member-role")!;
    await act(async () => {
      select.value = "org_admin";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("Save role"));
    await click(button("Change role"));
    const link = [...host.querySelectorAll<HTMLAnchorElement>("a")].find((a) =>
      a.textContent?.includes("second factor"),
    );
    expect(link?.getAttribute("href")).toMatch(/^\/api\/v1\/auth\/login\?return=.*&acr=mfa$/);
    // The return is this place: the organization's page, with Settings open on the member. The
    // Settings place is a query value, so its slashes arrive encoded and decode back exactly.
    const back = new URL(link!.getAttribute("href")!, "http://web.test").searchParams.get("return");
    const place = new URL(back ?? "", "http://web.test");
    expect(place.pathname).toBe("/team-1");
    expect(place.searchParams.get("settings")).toBe(`people/member/${id("usr", 2)}`);
  });

  it("offers a stale member a reload instead of overwriting", async () => {
    const target = member(2, { revision: 2 });
    let reads = 0;
    net.route = (r) => {
      if (r.method === "PATCH") return problem(412, "precondition.failed");
      reads += 1;
      return json(200, reads === 1 ? target : { ...target, role: "auditor", revision: 3 });
    };
    await render(["member", target.user_id]);
    const select = host.querySelector<HTMLSelectElement>("#member-role")!;
    await act(async () => {
      select.value = "org_admin";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("Save role"));
    await click(button("Change role"));
    expect(host.textContent).toContain("This member changed elsewhere");
    await click(button("Reload"));
    await settle();
    expect(host.querySelector<HTMLSelectElement>("#member-role")!.value).toBe("auditor");
  });

  it("does not offer changing one's own role or removing oneself", async () => {
    const self = member(1, { is_you: true, role: "org_admin" });
    net.route = () => json(200, self);
    await render(["member", self.user_id]);
    expect(host.querySelector<HTMLSelectElement>("#member-role")!.disabled).toBe(true);
    expect(host.textContent).toContain("You can’t change your own role.");
    expect(button("Remove")).toBeUndefined();
    expect(host.textContent).toContain("Account › Organizations");
  });

  it("is read-only without member.manage", async () => {
    const target = member(2);
    net.route = () => json(200, target);
    await render(
      ["member", target.user_id],
      membership({ role: "auditor", permissions: ["member.read"] }),
    );
    expect(host.querySelector<HTMLSelectElement>("#member-role")!.disabled).toBe(true);
    expect(host.textContent).toContain("Your role can’t change other people’s roles.");
    expect(button("Remove")).toBeUndefined();
    expect(roleBlocked({ is_you: false }, true)).toBeNull();
  });

  it("removes a member after confirming", async () => {
    const target = member(2);
    net.route = (r) => (r.method === "DELETE" ? json(204, null) : json(200, target));
    await render(["member", target.user_id]);
    await click(button("Remove Person 2"));
    expect(host.textContent).toContain("Invitations they sent are withdrawn.");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Remove"));
    const del = net.seen.find((r) => r.method === "DELETE")!;
    expect(path(del)).toBe(`/api/v1/orgs/${ORG}/members/${target.user_id}`);
  });

  it("says when a member is no longer there", async () => {
    net.route = () => problem(404, "resource.not_found");
    await render(["member", id("usr", 9)]);
    expect(host.textContent).toContain("Member not found");
  });
});

describe("the organization page's way into People", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    nav.pathname = "/team-1";
    nav.search = new URLSearchParams();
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
  const organization = (m: Membership): Organization => ({
    id: m.id,
    tenant_id: m.tenant_id,
    slug: m.slug,
    name: m.name,
    status: m.status,
    governance: m.governance,
    revision: m.revision,
    created_at: m.created_at,
    updated_at: m.updated_at,
    role: m.role,
    permissions: m.permissions,
    policy_version: m.policy_version,
  });
  async function open(m: Membership) {
    net.route = (r) => {
      const key = `${r.method} ${path(r)}`;
      if (key === "GET /api/v1/auth/session") return json(200, SESSION);
      if (key === "GET /api/v1/me/organizations") return page([m]);
      if (key === `GET /api/v1/orgs/${m.id}`) return json(200, organization(m));
      if (key === "GET /api/v1/notices") return json(200, { changes_paused: false, notices: [] });
      if (key === `GET /api/v1/orgs/${m.id}/projects`) return page([]);
      throw new Error(`unexpected ${key}`);
    };
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveWorkspaceLayout slug="team-1">
          <LiveOrganizationStart />
        </LiveWorkspaceLayout>,
      );
    });
    await settle();
    await settle();
    await settle();
  }
  const peopleLink = () =>
    [...host.querySelectorAll<HTMLAnchorElement>("a")].find((a) => a.textContent === "People");

  it("links to People in Settings when the membership may read members", async () => {
    await open(membership({ role: "member", permissions: ["member.read"] }));
    expect(host.querySelector("h1")?.textContent).toBe("Team 1");
    expect(decodeURIComponent(peopleLink()?.getAttribute("href") ?? "")).toContain(
      "settings=people",
    );
  });

  it("has no People link without member.read", async () => {
    await open(membership({ role: "member", permissions: [] }));
    expect(host.querySelector("h1")?.textContent).toBe("Team 1");
    expect(peopleLink()).toBeUndefined();
  });
});
