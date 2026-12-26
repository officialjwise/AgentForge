import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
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

const nav = vi.hoisted(() => ({
  replaced: [] as string[],
  pushed: [] as string[],
  pathname: "/",
  search: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push(to: string) {
      nav.pushed.push(to);
    },
    replace(to: string) {
      nav.replaced.push(to);
    },
    back() {},
    prefetch() {},
  }),
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
}));

import { answerInvitation, rememberOrganization, type Me, type Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import { setCsrfToken } from "@/api/csrf";
import {
  createOrganization,
  findMembership,
  firstDestination,
  MEMBERSHIP_PAGES,
  openFirst,
  type Organization,
} from "@/api/organizations";
import { LiveHome } from "@/components/live/auth";
import {
  createOrganizationFieldErrors,
  LiveCreateOrganization,
  LiveOrganizationStart,
  LiveSelectOrganization,
} from "@/components/live/organizations";
import { LiveWorkspaceLayout } from "@/components/live/workspace/shell";
import { isOrgSlug, RESERVED_ORG_SLUGS, validateOrganization } from "@/lib/org-address";
import type { Problem } from "@/lib/problems";

const ORIGIN = "http://localhost:3200";
/** An ID in the contract's form: prefix, then 26 Crockford base-32 characters. */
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
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json(status, problemBody(status, code, extra));
const page = (data: unknown[], next: string | null = null) =>
  json(200, { data, page: { next_cursor: next, has_more: next !== null } });
const path = (r: Request) => new URL(r.url).pathname;

const ME: Me = {
  id: id("usr", 1),
  name: "Ada Example",
  email: "ada@example.test",
  email_verified: true,
  display_name: null,
  title: null,
  time_zone: null,
  last_organization_id: null,
  revision: 3,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
};
const SESSION: Session = {
  user: { id: ME.id, name: ME.name, display_name: null, email: ME.email, email_verified: true },
  csrf_token: "tok_test",
  signed_in_at: "2026-12-24T07:00:00Z",
  second_factor_at: null,
  expires_at: null,
  idle_timeout_seconds: null,
} as Session;
const unverified: Session = { ...SESSION, user: { ...SESSION.user, email_verified: false } };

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
  permissions: [],
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
  ...over,
});
const organization = (m: Membership): Organization => ({
  id: m.id,
  tenant_id: m.tenant_id,
  slug: m.slug,
  name: m.name,
  status: m.status,
  governance: m.governance,
  revision: m.revision,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  role: m.role,
  permissions: m.permissions,
  policy_version: m.policy_version,
});

describe("the organization API", () => {
  const client = createApiClient({ baseUrl: ORIGIN });
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
  });

  it("creates an organization with the request's own Idempotency-Key and the CSRF token", async () => {
    const m = membership(1, { role: "org_owner" });
    net.route = () => json(201, organization(m));
    const result = await createOrganization(client, { name: "Team 1", slug: "team-1" }, "key-1");
    expect(result.ok && result.data.slug).toBe("team-1");
    const r = net.seen[0]!;
    expect([r.method, path(r)]).toEqual(["POST", "/api/v1/orgs"]);
    expect(r.headers.get("Idempotency-Key")).toBe("key-1");
    expect(r.headers.get("X-CSRF-Token")).toBe("tok_test");
    expect(JSON.parse(net.bodies[0]!)).toEqual({ name: "Team 1", slug: "team-1" });
  });

  it("remembers the last organization alone, against the revision it read", async () => {
    net.route = () => json(200, { ...ME, revision: 4, last_organization_id: id("org", 1) });
    await rememberOrganization(client, 3, id("org", 1));
    const r = net.seen[0]!;
    expect([r.method, path(r)]).toEqual(["PATCH", "/api/v1/me"]);
    expect(r.headers.get("If-Match")).toBe('"3"');
    expect(JSON.parse(net.bodies[0]!)).toEqual({ last_organization_id: id("org", 1) });
  });

  it("gives the organization joined when an invitation is accepted", async () => {
    const m = membership(2);
    net.route = () => json(200, organization(m));
    const result = await answerInvitation(client, "accept", id("inv", 1), "key-2");
    expect(path(net.seen[0]!)).toBe("/api/v1/invitations/accept");
    expect(result.ok && result.data?.slug).toBe("team-2");
  });

  it("finds a membership by its address through the pages, and stops after the last one", async () => {
    net.route = (r) => {
      const cursor = new URL(r.url).searchParams.get("cursor");
      return cursor === "c2" ? page([membership(3)]) : page([membership(1)], "c2");
    };
    const found = await findMembership(client, "team-3");
    expect(found.ok && found.data?.id).toBe(id("org", 3));
    expect(net.seen.map((r) => new URL(r.url).searchParams.get("limit"))).toEqual(["100", "100"]);
    net.seen = [];
    const missing = await findMembership(client, "team-9");
    expect(missing.ok && missing.data).toBeNull();
    expect(net.seen).toHaveLength(2);
  });

  it("reads at most a bounded number of pages", async () => {
    let n = 0;
    net.route = () => page([membership(++n)], `c${n}`);
    const result = await findMembership(client, "nowhere");
    expect(result.ok && result.data).toBeNull();
    expect(net.seen).toHaveLength(MEMBERSHIP_PAGES);
  });

  it("opens the organization chosen last, if the person still belongs to it", async () => {
    const last = { ...ME, last_organization_id: id("org", 2) };
    expect(firstDestination(last, [membership(1), membership(2)])).toBe("/team-2");
    expect(firstDestination(last, [membership(1)])).toBe("/auth/select-organization");
    expect(firstDestination(ME, [membership(1)])).toBe("/auth/select-organization");
    // One whose address the app now uses itself can't open there, so the person chooses.
    const old = { ...ME, last_organization_id: id("org", 3) };
    expect(firstDestination(old, [membership(3, { slug: "api" })])).toBe(
      "/auth/select-organization",
    );
    net.route = (r) =>
      path(r) === "/api/v1/invitations/pending"
        ? problem(404, "resource.not_found")
        : json(200, ME);
    const result = await openFirst(client);
    expect(result.ok && result.data).toBe("/auth/select-organization");
    // Without a last organization there is no list to read.
    expect(net.seen.map(path)).toEqual(["/api/v1/invitations/pending", "/api/v1/me"]);
  });
});

describe("an organization's name and address", () => {
  it("follows the contract and keeps the app's own routes free", () => {
    expect(isOrgSlug("team-1")).toBe(true);
    expect(isOrgSlug("t")).toBe(false);
    expect(isOrgSlug("Team")).toBe(false);
    expect(isOrgSlug("-team")).toBe(false);
    expect(isOrgSlug("x".repeat(64))).toBe(false);
    for (const reserved of ["auth", "api", "account"]) expect(isOrgSlug(reserved)).toBe(false);
  });

  it("reserves exactly the contract's list, which is exactly the app's own top-level routes", () => {
    const contract = JSON.parse(
      readFileSync(
        resolve(__dirname, "../../../../packages/contracts/addresses/reserved.v1.json"),
        "utf8",
      ),
    ) as { organization: string[] };
    expect([...RESERVED_ORG_SLUGS].sort()).toEqual([...contract.organization].sort());
    // Every fixed first segment of a page, in either build, and `/api`, the same-origin proxy.
    const app = resolve(__dirname, "../../src/app");
    const routes = new Set(["api"]);
    for (const group of readdirSync(app, { withFileTypes: true })) {
      if (!group.isDirectory() || !/^\(.+\)$/.test(group.name)) continue;
      for (const d of readdirSync(resolve(app, group.name), { withFileTypes: true }))
        if (d.isDirectory() && !d.name.startsWith("[")) routes.add(d.name);
    }
    expect([...routes].sort()).toEqual([...RESERVED_ORG_SLUGS].sort());
  });

  it("explains each refusal at its field", () => {
    expect(validateOrganization({ name: " ", slug: "ok" })).toEqual({ name: "Enter a name." });
    expect(validateOrganization({ name: "A\u2066B", slug: "ok" }).name).toMatch(/control/);
    expect(validateOrganization({ name: "x".repeat(201), slug: "ok" }).name).toMatch(/200/);
    expect(validateOrganization({ name: "Ok", slug: "Bad slug" }).slug).toMatch(/lowercase/);
    expect(validateOrganization({ name: "Ok", slug: "auth" }).slug).toBe(
      "This address is reserved. Choose another.",
    );
    expect(validateOrganization({ name: "Ok", slug: "ok" })).toEqual({});
  });

  it("puts the server's refusals of a field beside it, and nothing else", () => {
    const p = (status: number, code: string, extra = {}) =>
      problemBody(status, code, extra) as unknown as Problem;
    expect(createOrganizationFieldErrors(p(409, "resource.conflict"))).toEqual({
      slug: "This address is taken. Choose another.",
    });
    expect(
      createOrganizationFieldErrors(p(409, "resource.conflict", { reason: "address_reserved" })),
    ).toEqual({ slug: "This address is reserved. Choose another." });
    expect(
      createOrganizationFieldErrors(
        p(422, "request.validation_failed", { errors: [{ pointer: "/name", code: "pattern" }] }),
      ),
    ).toEqual({ name: "This name can’t be accepted." });
    expect(createOrganizationFieldErrors(p(429, "quota.exceeded"))).toBeNull();
    expect(
      createOrganizationFieldErrors(p(403, "policy.denied", { reason: "feature_off" })),
    ).toBeNull();
  });
});

describe("the live organization pages", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    nav.replaced = [];
    nav.pushed = [];
    nav.pathname = "/auth/select-organization";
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
  async function render(node: React.ReactNode) {
    await act(async () => {
      root = createRoot(host);
      root.render(node);
    });
    // The session, then the page's own reads.
    await settle();
    await settle();
  }
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  const typeInto = async (selector: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(selector)!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => host.querySelector<HTMLFormElement>("form.auth-form")!.requestSubmit());
    await settle();
  };

  /** A backend for the signed-in person, with overrides by method and path. */
  function serve(over: Record<string, (r: Request) => Response> = {}, session: Session = SESSION) {
    net.route = (r) => {
      const key = `${r.method} ${path(r)}`;
      if (over[key]) return over[key](r);
      if (key === "GET /api/v1/auth/session") return json(200, session);
      if (key === "GET /api/v1/me") return json(200, ME);
      if (key === "GET /api/v1/me/organizations") return page([]);
      if (key === "GET /api/v1/me/invitations") return page([]);
      if (key === "GET /api/v1/notices") return json(200, { changes_paused: false, notices: [] });
      if (key === "GET /api/v1/invitations/pending") return problem(404, "resource.not_found");
      // The start page's and the sidebar's projects.
      if (r.method === "GET" && /^\/api\/v1\/orgs\/[^/]+\/projects$/.test(path(r))) return page([]);
      throw new Error(`unexpected ${key}`);
    };
  }

  it("lists the person's organizations and remembers the one opened", async () => {
    const m = membership(1, { role: "org_admin" });
    serve({
      "GET /api/v1/me/organizations": () => page([m]),
      "PATCH /api/v1/me": () => json(200, { ...ME, revision: 4, last_organization_id: m.id }),
    });
    await render(<LiveSelectOrganization />);
    expect(host.textContent).toContain("Choose an organization");
    const row = host.querySelector<HTMLAnchorElement>("a.org-row[href='/team-1']")!;
    expect(row.textContent).toContain("Team 1");
    expect(row.textContent).toContain("Admin");
    expect(host.textContent).toContain("Signed in as Ada Example");
    await act(async () => row.click());
    await settle();
    const patch = net.seen.find((r) => r.method === "PATCH")!;
    expect(patch.headers.get("If-Match")).toBe('"3"');
    expect(nav.pushed).toEqual(["/team-1"]);
    expect(host.textContent).not.toMatch(/Sample|simulat|Preview/i);
  });

  it("lists an organization whose address is now reserved, without a link to it", async () => {
    const old = membership(2, { slug: "account", name: "Old Team" });
    serve({ "GET /api/v1/me/organizations": () => page([membership(1), old]) });
    await render(<LiveSelectOrganization />);
    expect(host.querySelector("a.org-row[href='/team-1']")).not.toBeNull();
    expect(host.querySelector("a.org-row[href='/account']")).toBeNull();
    const row = [...host.querySelectorAll(".org-row")].find((r) =>
      r.textContent?.includes("Old Team"),
    )!;
    expect(row.tagName).toBe("DIV");
    expect(row.textContent).toContain(
      "Its address, account, is now reserved, so it can’t open here until it has a new one.",
    );
  });

  it("opens the organization even when remembering it fails", async () => {
    serve({
      "GET /api/v1/me/organizations": () => page([membership(1)]),
      "PATCH /api/v1/me": () => problem(412, "precondition.failed"),
    });
    await render(<LiveSelectOrganization />);
    await act(async () => host.querySelector<HTMLAnchorElement>("a.org-row")!.click());
    await settle();
    expect(nav.pushed).toEqual(["/team-1"]);
  });

  it("never offers to start from nothing when the list can't be read", async () => {
    serve({
      "GET /api/v1/me/organizations": () => new Response("Internal Server Error", { status: 500 }),
    });
    await render(<LiveSelectOrganization />);
    expect(host.textContent).not.toContain("Choose where to work");
    expect(host.textContent).not.toContain("Create your personal workspace");
    expect(host.textContent).toContain("Something went wrong");
  });

  it("creates the personal workspace only when asked, and opens it", async () => {
    const personal = membership(5, {
      governance: "personal",
      slug: "personal-x",
      role: "org_owner",
    });
    serve({
      "PUT /api/v1/me/personal-workspace": () => json(200, organization(personal)),
      "PATCH /api/v1/me": () => json(200, ME),
    });
    await render(<LiveSelectOrganization />);
    expect(host.textContent).toContain("Choose where to work");
    expect(net.seen.some((r) => r.method === "PUT")).toBe(false);
    await act(async () => button("Create your personal workspace")!.click());
    await settle();
    expect(net.seen.filter((r) => r.method === "PUT").map(path)).toEqual([
      "/api/v1/me/personal-workspace",
    ]);
    expect(nav.pushed).toEqual(["/personal-x"]);
  });

  it("asks for a confirmed address before a personal workspace or an invitation", async () => {
    const invite = {
      id: id("inv", 1),
      organization_name: "Harbor",
      inviter_name: null,
      role: "member",
      email: ME.email,
      expires_at: "2026-12-30T10:00:00Z",
      member_of: null,
    };
    serve({ "GET /api/v1/me/invitations": () => page([invite]) }, unverified);
    await render(<LiveSelectOrganization />);
    expect(button("Create your personal workspace")!.disabled).toBe(true);
    expect(button("Accept")!.disabled).toBe(true);
    expect(host.textContent).toContain("Confirm your email address first");
  });

  it("joins an invited organization and opens it", async () => {
    const joined = membership(7);
    const invite = {
      id: id("inv", 1),
      organization_name: "Team 7",
      inviter_name: "Olivia",
      role: "member",
      email: ME.email,
      expires_at: "2026-12-30T10:00:00Z",
      member_of: null,
    };
    serve({
      "GET /api/v1/me/invitations": () => page([invite]),
      "POST /api/v1/invitations/accept": () => json(200, organization(joined)),
      "PATCH /api/v1/me": () => json(200, ME),
    });
    await render(<LiveSelectOrganization />);
    expect(host.textContent).toContain("from Olivia");
    await act(async () => button("Accept")!.click());
    await settle();
    expect(nav.pushed).toEqual(["/team-7"]);
  });

  it("refuses a reserved address before sending, and keeps the key for the same request", async () => {
    nav.pathname = "/auth/create-organization";
    let creates = 0;
    serve({
      "POST /api/v1/orgs": () =>
        ++creates === 1 ? problem(409, "resource.conflict") : problem(503, "service.unavailable"),
    });
    await render(<LiveCreateOrganization />);
    await typeInto("#org-name", "Auth");
    expect(host.querySelector<HTMLInputElement>("#org-slug")!.value).toBe("auth");
    await submit();
    expect(host.textContent).toContain("This address is reserved. Choose another.");
    expect(net.seen.some((r) => r.method === "POST")).toBe(false);

    await typeInto("#org-slug", "taken");
    await submit();
    expect(host.textContent).toContain("This address is taken. Choose another.");
    await submit();
    await typeInto("#org-slug", "other");
    await submit();
    const keys = net.seen
      .filter((r) => r.method === "POST")
      .map((r) => r.headers.get("Idempotency-Key"));
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("opens a new organization once it is created", async () => {
    nav.pathname = "/auth/create-organization";
    const m = membership(9, { slug: "acme", name: "Acme", role: "org_owner" });
    serve({
      "POST /api/v1/orgs": () => json(201, organization(m)),
      "PATCH /api/v1/me": () => json(200, ME),
    });
    await render(<LiveCreateOrganization />);
    await typeInto("#org-name", "Acme");
    await submit();
    expect(JSON.parse(net.bodies[net.seen.findIndex((r) => r.method === "POST")]!)).toEqual({
      name: "Acme",
      slug: "acme",
    });
    expect(nav.pushed).toEqual(["/acme"]);
  });

  it("shows the same state for an organization that doesn't exist and one of somebody else's", async () => {
    nav.pathname = "/elsewhere";
    serve({ "GET /api/v1/me/organizations": () => page([membership(1)]) });
    await render(
      <LiveWorkspaceLayout slug="elsewhere">
        <LiveOrganizationStart />
      </LiveWorkspaceLayout>,
    );
    expect(host.textContent).toContain("Organization not found");
    expect(net.seen.some((r) => path(r).startsWith("/api/v1/orgs/"))).toBe(false);
  });

  it("shows an organization, the platform's notices and what is planned", async () => {
    nav.pathname = "/team-1";
    const m = membership(1, { role: "org_owner" });
    serve({
      "GET /api/v1/me/organizations": () => page([m]),
      [`GET /api/v1/orgs/${m.id}`]: () => json(200, organization(m)),
      "GET /api/v1/notices": () =>
        json(200, {
          changes_paused: true,
          notices: [
            {
              id: id("ntc", 1),
              kind: "maintenance",
              title: "Database upgrade",
              message: "Tonight from 22:00 UTC.",
              starts_at: "2026-12-24T22:00:00Z",
              ends_at: null,
            },
          ],
        }),
    });
    await render(
      <LiveWorkspaceLayout slug="team-1">
        <LiveOrganizationStart />
      </LiveWorkspaceLayout>,
    );
    await settle();
    expect(host.querySelector("h1")?.textContent).toBe("Team 1");
    expect(host.textContent).toContain("Your role: Owner.");
    expect(host.textContent).toContain("Changes are paused");
    expect(host.textContent).toContain("Database upgrade");
    expect(host.textContent).toContain("Planned");
    expect(host.textContent).not.toMatch(/Sample|simulat|Preview|Northwind/i);
  });

  it("says who may create the first project, as the permission matrix has it", async () => {
    nav.pathname = "/team-1";
    const m = membership(1, { role: "auditor", permissions: [] });
    serve({
      "GET /api/v1/me/organizations": () => page([m]),
      [`GET /api/v1/orgs/${m.id}`]: () => json(200, organization(m)),
    });
    await render(
      <LiveWorkspaceLayout slug="team-1">
        <LiveOrganizationStart />
      </LiveWorkspaceLayout>,
    );
    await settle();
    // project.create belongs to owners, admins and members: the same words as the Projects pages.
    const matrix = JSON.parse(
      readFileSync(
        resolve(process.cwd(), "../../packages/contracts/authz/permission-matrix.v1.json"),
        "utf8",
      ),
    ) as { actions: Record<string, { allow: string[] }> };
    expect(matrix.actions["project.create"]!.allow).toEqual(["org_owner", "org_admin", "member"]);
    expect(host.querySelector("main")?.textContent).toContain(
      "An owner, admin or member can create one",
    );
    expect(host.querySelector("main a[href='/team-1/projects/new']")).toBeNull();
  });

  it("shows a suspended organization as closed", async () => {
    nav.pathname = "/team-1";
    const m = membership(1, { status: "suspended" });
    serve({ "GET /api/v1/me/organizations": () => page([m]) });
    await render(
      <LiveWorkspaceLayout slug="team-1">
        <LiveOrganizationStart />
      </LiveWorkspaceLayout>,
    );
    expect(host.textContent).toContain("Team 1 is suspended");
    // Everything in it would be refused, so nothing in it is asked for.
    expect(net.seen.some((r) => path(r).startsWith("/api/v1/orgs/"))).toBe(false);
  });

  it("sends the root to the organization chosen last", async () => {
    nav.pathname = "/";
    const m = membership(2);
    serve({
      "GET /api/v1/me": () => json(200, { ...ME, last_organization_id: m.id }),
      "GET /api/v1/me/organizations": () => page([membership(1), m]),
    });
    await render(<LiveHome />);
    expect(nav.replaced).toEqual(["/team-2"]);
  });

  it("sends the root to the sign-in page when nobody is signed in", async () => {
    nav.pathname = "/";
    serve({ "GET /api/v1/auth/session": () => problem(401, "auth.unauthenticated") });
    await render(<LiveHome />);
    expect(nav.replaced).toEqual(["/auth/sign-in"]);
  });

  it("keeps an organization's address for after signing in", async () => {
    nav.pathname = "/team-1";
    serve({ "GET /api/v1/auth/session": () => problem(401, "auth.unauthenticated") });
    await render(
      <LiveWorkspaceLayout slug="team-1">
        <LiveOrganizationStart />
      </LiveWorkspaceLayout>,
    );
    expect(nav.replaced).toEqual(["/auth/sign-in?return=%2Fteam-1"]);
  });
});
