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

const nav = vi.hoisted(() => ({ pathname: "/team-1", search: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
}));

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import { setCsrfToken } from "@/api/csrf";
import type { Member } from "@/api/members";
import {
  addTeamMember,
  CANDIDATE_PAGES,
  readCandidates,
  teamBody,
  validateTeam,
  type Team,
  type TeamMember,
} from "@/api/teams";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { LiveTeamDetail, LiveTeamsGroup, teamFieldErrors } from "@/components/live/settings/teams";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { parseLocation, sameScreenSettingsLocation } from "@/lib/settings-sections";

const ORIGIN = "http://localhost:3200";
const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;
const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" },
  });
const problemBody = (status: number, code: string, extra: Record<string, unknown> = {}) => ({
  type: "about:blank",
  title: "Refused",
  status,
  code,
  retryable: false,
  correlation_id: "req_test",
  ...extra,
});
const page = (data: unknown[], next: string | null = null) =>
  json(200, { data, page: { next_cursor: next, has_more: next !== null } });
const path = (r: Request) => new URL(r.url).pathname;

const ORG = id("org", 1);
const TEAM = id("team", 1);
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
  permissions: ["member.read", "team.read", "team.manage"],
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
  ...over,
});
const team = (over: Partial<Team> = {}): Team => ({
  id: TEAM,
  name: "Platform",
  description: "",
  member_count: 1,
  revision: 1,
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
  ...over,
});
const teamMember = (n: number): TeamMember => ({
  user_id: id("usr", n),
  name: `Person ${n}`,
  email: `person${n}@example.test`,
  added_at: "2026-12-11T10:00:00Z",
});
const member = (n: number): Member => ({
  user_id: id("usr", n),
  name: `Person ${n}`,
  email: `person${n}@example.test`,
  role: "member",
  teams: [],
  joined_at: "2026-12-03T10:00:00Z",
  revision: 1,
  is_you: false,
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

describe("the teams API", () => {
  const client = createApiClient({ baseUrl: ORIGIN });
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
  });

  it("adds a member with PUT and no body", async () => {
    net.route = () => json(204, null);
    const result = await addTeamMember(client, ORG, TEAM, id("usr", 2));
    expect(result.ok).toBe(true);
    expect(net.seen[0]!.method).toBe("PUT");
    expect(path(net.seen[0]!)).toBe(`/api/v1/orgs/${ORG}/teams/${TEAM}/members/${id("usr", 2)}`);
    expect(net.seen[0]!.headers.get("X-CSRF-Token")).toBe("tok_test");
  });

  it("reads the candidates in pages of 100, and says when it stopped early", async () => {
    let n = 0;
    net.route = () => {
      n += 1;
      return page([member(n)], `cur_${n}`);
    };
    const result = await readCandidates(client, ORG);
    expect(result.ok && result.data.complete).toBe(false);
    expect(net.seen).toHaveLength(CANDIDATE_PAGES);
    expect(new URL(net.seen[0]!.url).searchParams.get("limit")).toBe("100");
    expect(new URL(net.seen[1]!.url).searchParams.get("cursor")).toBe("cur_1");
    net.seen = [];
    net.route = () => page([member(1)]);
    const one = await readCandidates(client, ORG);
    expect(one.ok && one.data.complete).toBe(true);
    expect(net.seen).toHaveLength(1);
  });

  it("checks a new team with the contract's rules", () => {
    expect(validateTeam({ name: " ", description: "" }).name).toBe("Enter a name.");
    expect(validateTeam({ name: "a\u0007b", description: "" }).name).toMatch(/control/);
    expect(validateTeam({ name: "x".repeat(101), description: "" }).name).toMatch(/100/);
    expect(validateTeam({ name: "Ok", description: "two\nlines" })).toEqual({});
    expect(validateTeam({ name: "Ok", description: "two\rlines" }).description).toBe(
      "Remove control characters. Line breaks are fine.",
    );
    expect(validateTeam({ name: "Ok", description: "x".repeat(501) }).description).toMatch(/500/);
    expect(teamBody({ name: " Ops ", description: "  " })).toEqual({ name: "Ops" });
  });

  it("maps a taken name and field errors to the form", () => {
    expect(teamFieldErrors(problemBody(409, "resource.conflict") as never).name).toMatch(
      /already exists/,
    );
    expect(
      teamFieldErrors(
        problemBody(422, "request.validation_failed", {
          errors: [{ pointer: "/description", code: "pattern" }],
        }) as never,
      ).description,
    ).toBeDefined();
  });
});

describe("the live Teams screens", () => {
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
  async function render(node: React.ReactNode, m: Membership = membership()) {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            <LiveOrganizationProvider membership={m}>{node}</LiveOrganizationProvider>
          </SettingsNavProvider>
        </LiveSessionProvider>,
      );
    });
    await settle();
    await settle();
  }
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  const click = async (b: HTMLButtonElement | undefined) => {
    expect(b, "button").toBeTruthy();
    await act(async () => b!.click());
    await settle();
  };

  it("lists teams with their member count and says a team gives no rights", async () => {
    net.route = () => page([team({ member_count: 3, description: "Runs the platform" })]);
    await render(<LiveTeamsGroup />);
    expect(host.textContent).toContain("A team gives no rights of its own.");
    expect(host.textContent).toContain("Platform");
    expect(host.textContent).toContain("3 members · Runs the platform");
    expect(host.textContent).not.toMatch(/review assignment|notifications|Simulated/i);
    // The place in the team's link opens that team, not the section list.
    const link = host.querySelector<HTMLAnchorElement>("a.sd-row-link")!;
    const place = new URL(link.getAttribute("href")!, "http://web.test").searchParams.get(
      "settings",
    );
    expect(parseLocation(place)?.item).toEqual(["team", TEAM]);
  });

  it("creates a team with an Idempotency-Key, and a taken name shows on the field", async () => {
    net.route = (r) =>
      r.method === "POST" ? json(409, problemBody(409, "resource.conflict")) : page([]);
    await render(<LiveTeamsGroup />);
    await click(button("New team"));
    const input = host.querySelector<HTMLInputElement>("#team-name")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, " Platform ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      host.querySelector<HTMLFormElement>("form.sd-inline-form")!.requestSubmit(),
    );
    await settle();
    const post = net.seen.find((r) => r.method === "POST")!;
    expect(post.headers.get("Idempotency-Key")).toMatch(/\S/);
    expect(JSON.parse(net.bodies[net.seen.indexOf(post)]!)).toEqual({ name: "Platform" });
    expect(host.textContent).toContain("A team with this name already exists.");
  });

  it("offers no New team without team.manage, and nothing without team.read", async () => {
    net.route = () => page([team()]);
    await render(<LiveTeamsGroup />, membership({ permissions: ["team.read"] }));
    expect(button("New team")).toBeUndefined();
    act(() => root?.unmount());
    root = null;
    net.seen = [];
    await render(<LiveTeamsGroup />, membership({ permissions: ["member.read"] }));
    expect(net.seen).toHaveLength(0);
    expect(host.textContent).toContain("Your role doesn’t include teams.");
  });

  it("shows a team's members, adds one who isn't on it yet, and removes one", async () => {
    let onTeam = [teamMember(1)];
    net.route = (r) => {
      const p = path(r);
      if (r.method === "PUT") {
        onTeam = [...onTeam, teamMember(2)];
        return json(204, null);
      }
      if (r.method === "DELETE") return json(204, null);
      if (p.endsWith(`/teams/${TEAM}`)) return json(200, team());
      if (p.endsWith(`/teams/${TEAM}/members`)) return page(onTeam);
      if (p.endsWith("/members")) return page([member(1), member(2)]);
      throw new Error(`unexpected ${r.method} ${p}`);
    };
    await render(<LiveTeamDetail teamId={TEAM} />);
    expect(host.querySelector("h4")?.textContent).toBe("Platform");
    expect(host.textContent).toContain("Person 1");
    const select = host.querySelector<HTMLSelectElement>("#team-add")!;
    // Person 1 is on the team already, so only Person 2 is offered.
    expect([...select.options].map((o) => o.value)).toEqual(["", id("usr", 2)]);
    await act(async () => {
      select.value = id("usr", 2);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("Add to team"));
    await settle();
    expect(net.seen.some((r) => r.method === "PUT")).toBe(true);
    expect(host.textContent).toContain("Person 2");
    expect(host.textContent).toContain("Every member of Team 1 is already on this team.");
    await click(button("Remove"));
    const del = net.seen.find((r) => r.method === "DELETE")!;
    expect(path(del)).toBe(`/api/v1/orgs/${ORG}/teams/${TEAM}/members/${id("usr", 1)}`);
  });

  it("says when a team is gone", async () => {
    net.route = () => json(404, problemBody(404, "resource.not_found"));
    await render(<LiveTeamDetail teamId={TEAM} />);
    expect(host.textContent).toContain("Team not found");
  });
});
