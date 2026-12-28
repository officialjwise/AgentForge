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

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import { setCsrfToken } from "@/api/csrf";
import {
  findProject,
  PROJECT_LOOKUP_PAGES,
  projectQuery,
  setProjectArchived,
  updateProject,
  type Project,
} from "@/api/projects";
import { LiveActivity } from "@/components/live/activity";
import {
  LiveNewProject,
  LiveProject,
  LiveProjects,
  projectChange,
  projectFieldErrors,
  rebaseDraft,
} from "@/components/live/projects";
import { liveCrumbs, LiveWorkspaceLayout, projectSlugIn } from "@/components/live/workspace/shell";
import type { Problem } from "@/lib/problems";
import {
  isProjectSlug,
  projectBody,
  RESERVED_PROJECT_SLUGS,
  validateLiveProject,
} from "@/lib/project-address";
import { RESERVED_PROJECT_SLUGS as SHARED_RESERVED_PROJECT_SLUGS } from "@/lib/reserved-addresses";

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

const ORG: Membership = {
  id: id("org", 1),
  tenant_id: id("tnt", 1),
  slug: "team-1",
  name: "Team 1",
  status: "active",
  governance: "managed",
  revision: 1,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  role: "member",
  permissions: ["project.create"],
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
};

const project = (n: number, over: Partial<Project> = {}): Project => ({
  id: id("prj", n),
  slug: `project-${n}`,
  name: `Project ${n}`,
  description: "",
  visibility: "organization",
  status: "active",
  role: "project_admin",
  permissions: ["project.read", "project.update", "project.archive"],
  policy_version: "1",
  revision: 2,
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
  ...over,
});

describe("the projects API", () => {
  const client = createApiClient({ baseUrl: ORIGIN });
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
  });

  it("sends a search the contract takes, and leaves out what is blank", () => {
    expect(projectQuery({ q: "  ", status: null })).toEqual({});
    expect(projectQuery({ q: " a\u0007b\u202e ", status: "archived", limit: 25 })).toEqual({
      q: "ab",
      status: "archived",
      limit: 25,
    });
    expect(projectQuery({ q: "x".repeat(150) }).q).toHaveLength(100);
  });

  it("finds a project by its exact address, through a bounded number of pages", async () => {
    net.route = (r) => {
      const cursor = new URL(r.url).searchParams.get("cursor");
      // `q` matches inside names and addresses too, so an exact address can be on a later page.
      return cursor === "c1"
        ? page([project(2, { slug: "web" })])
        : page([project(1, { slug: "web-app" })], "c1");
    };
    const found = await findProject(client, ORG.id, "web");
    expect(found.ok && found.data).toEqual({
      project: expect.objectContaining({ id: id("prj", 2) }),
      complete: true,
    });
    expect(new URL(net.seen[0]!.url).searchParams.get("q")).toBe("web");

    // Every matching project read, none at this address: there is none.
    net.route = () => page([project(1, { slug: "web-app" })]);
    const none = await findProject(client, ORG.id, "web");
    expect(none.ok && none.data).toEqual({ project: null, complete: true });

    // Stopped at the limit with more to read: not found among those read, which is not "none".
    net.seen = [];
    net.route = () => page([project(1, { slug: "web-app" })], "more");
    const missing = await findProject(client, ORG.id, "web");
    expect(missing.ok && missing.data).toEqual({ project: null, complete: false });
    expect(net.seen).toHaveLength(PROJECT_LOOKUP_PAGES);
  });

  it("changes a project against the revision it read, and archives with its own key", async () => {
    net.route = () => json(200, project(1));
    await updateProject(client, ORG.id, project(1, { revision: 7 }), { name: "New" });
    expect(net.seen[0]!.method).toBe("PATCH");
    expect(net.seen[0]!.headers.get("If-Match")).toBe('"7"');
    expect(JSON.parse(net.bodies[0]!)).toEqual({ name: "New" });

    await setProjectArchived(client, ORG.id, id("prj", 1), true, "key-a");
    await setProjectArchived(client, ORG.id, id("prj", 1), false, "key-r");
    expect(net.seen.slice(1).map((r) => [path(r), r.headers.get("Idempotency-Key")])).toEqual([
      [`/api/v1/orgs/${ORG.id}/projects/${id("prj", 1)}/archive`, "key-a"],
      [`/api/v1/orgs/${ORG.id}/projects/${id("prj", 1)}/restore`, "key-r"],
    ]);
  });
});

describe("a project's address and fields", () => {
  it("follows the contract and keeps the app's own routes free", () => {
    expect(isProjectSlug("web-app")).toBe(true);
    expect(isProjectSlug("new")).toBe(false);
    expect(isProjectSlug("x")).toBe(false);
    expect(isProjectSlug("Web")).toBe(false);
    expect(isProjectSlug("x".repeat(64))).toBe(false);
  });

  it("reserves exactly the contract's list, which is exactly the fixed pages under a project", () => {
    const contract = JSON.parse(
      readFileSync(
        resolve(__dirname, "../../../../packages/contracts/addresses/reserved.v1.json"),
        "utf8",
      ),
    ) as { project: string[] };
    expect([...RESERVED_PROJECT_SLUGS].sort()).toEqual([...contract.project].sort());
    // The very list of lib/reserved-addresses, read from the contract, not a copy of it.
    expect(RESERVED_PROJECT_SLUGS).toBe(SHARED_RESERVED_PROJECT_SLUGS);
    // Every fixed segment after /{org}/projects in the live app (the preview has one catch-all).
    const projects = resolve(__dirname, "../../src/app/(live)/[org]/projects");
    const fixed = readdirSync(projects, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("["))
      .map((d) => d.name);
    expect(fixed.sort()).toEqual([...RESERVED_PROJECT_SLUGS].sort());
  });

  it("explains each refusal at its field, and sends what the contract takes", () => {
    const ok = { name: "Web", slug: "web", description: "", visibility: "private" as const };
    expect(validateLiveProject(ok)).toEqual({});
    expect(validateLiveProject({ ...ok, name: " " }).name).toBe("Enter a project name.");
    expect(validateLiveProject({ ...ok, slug: "new" }).slug).toBe(
      "This address is reserved. Choose another.",
    );
    expect(validateLiveProject({ ...ok, description: "a\nb" })).toEqual({});
    expect(validateLiveProject({ ...ok, description: "a\u0007" }).description).toMatch(/control/);
    expect(projectBody({ ...ok, name: " Web " })).toEqual({
      name: "Web",
      slug: "web",
      visibility: "private",
    });
  });

  it("puts a taken or reserved address beside its field, and an archived project apart", () => {
    const p = (status: number, code: string, extra = {}) =>
      problemBody(status, code, extra) as unknown as Problem;
    expect(projectFieldErrors(p(409, "resource.conflict"))).toEqual({
      slug: "This address is taken. Choose another.",
    });
    expect(projectFieldErrors(p(409, "resource.conflict", { reason: "address_reserved" }))).toEqual(
      { slug: "This address is reserved. Choose another." },
    );
    expect(projectFieldErrors(p(409, "resource.conflict", { reason: "archived" }))).toBeNull();
    expect(projectFieldErrors(p(412, "precondition.failed"))).toBeNull();
  });

  it("sends only what changed", () => {
    const read = project(1, { description: "Old" });
    const draft = { name: "Project 1", slug: "project-1", description: "", visibility: "private" };
    expect(projectChange(read, draft as never)).toEqual({ description: "", visibility: "private" });
    expect(
      projectChange(read, { ...draft, description: "Old", visibility: "organization" } as never),
    ).toEqual({});
  });
});

describe("the workspace frame's project", () => {
  it("knows a project page by its address", () => {
    expect(projectSlugIn("/projects/web")).toBe("web");
    expect(projectSlugIn("/projects/web/settings")).toBe("web");
    expect(projectSlugIn("/projects/new")).toBeNull();
    expect(projectSlugIn("/projects")).toBeNull();
    expect(projectSlugIn("/projects/%E0%A4%A")).toBeNull();
  });

  it("names where the page is", () => {
    expect(liveCrumbs("", "/team-1", null)).toEqual([]);
    expect(liveCrumbs("/projects", "/team-1", null)).toEqual([{ label: "Projects" }]);
    expect(liveCrumbs("/projects/new", "/team-1", null)).toEqual([
      { label: "Projects", href: "/team-1/projects" },
      { label: "New project" },
    ]);
    const scope = (loaded: never) => ({
      slug: "web",
      project: loaded,
      complete: true,
      reload: () => {},
    });
    expect(liveCrumbs("/projects/web", "/team-1", scope({ state: "loading" } as never))).toEqual([
      { label: "Projects", href: "/team-1/projects" },
      { label: "web" },
    ]);
    expect(
      liveCrumbs(
        "/projects/web",
        "/team-1",
        scope({ state: "done", data: project(1, { name: "Web" }) } as never),
      )[1],
    ).toEqual({ label: "Web" });
  });
});

describe("the live Projects pages", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    nav.replaced = [];
    nav.pushed = [];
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
  /** The page inside the workspace frame, at `pathname`: the session, the membership, the page. */
  async function render(pathname: string, node: React.ReactNode) {
    nav.pathname = pathname;
    await act(async () => {
      root = createRoot(host);
      root.render(<LiveWorkspaceLayout slug="team-1">{node}</LiveWorkspaceLayout>);
    });
    for (let i = 0; i < 4; i++) await settle();
  }
  const main = () => host.querySelector("main") ?? host;
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  const typeInto = async (selector: string, value: string) => {
    const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    const proto =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const posts = () => net.seen.filter((r) => r.method !== "GET");

  /** A backend for the signed-in member of Team 1, with overrides by method and path. */
  function serve(over: Record<string, (r: Request) => Response> = {}, org: Membership = ORG) {
    net.route = (r) => {
      const key = `${r.method} ${path(r)}`;
      if (over[key]) return over[key](r);
      if (key === "GET /api/v1/auth/session") return json(200, SESSION);
      if (key === "GET /api/v1/me/organizations") return page([org]);
      if (key === `GET /api/v1/orgs/${org.id}/projects`) return page([]);
      throw new Error(`unexpected ${key}`);
    };
  }

  it("lists the organization's projects in the frame, with a link to each", async () => {
    serve({
      [`GET /api/v1/orgs/${ORG.id}/projects`]: () =>
        page([project(1, { description: "The web app" }), project(2, { status: "archived" })]),
    });
    await render("/team-1/projects", <LiveProjects />);
    expect(host.querySelector("h1")?.textContent).toBe("Projects");
    const link = main().querySelector<HTMLAnchorElement>("a[href='/team-1/projects/project-1']");
    expect(link?.textContent).toBe("Project 1");
    expect(main().textContent).toContain("The web app");
    expect(main().textContent).toContain("2 projects");
    expect(main().querySelector("a[href='/team-1/projects/new']")?.textContent).toContain(
      "New project",
    );
    // The sidebar lists the same organization's active projects.
    expect(host.querySelector("nav a[href='/team-1/projects']")).not.toBeNull();
    expect(host.textContent).not.toMatch(/Sample|simulat|Preview|fixture|synthetic/i);
  });

  it("links Investigations for those who may read or open a case, or read an old one", async () => {
    const link = () =>
      host.querySelector('nav[aria-label="Primary"] a[href="/team-1/investigations"]');
    for (const [permissions, shown] of [
      [["member.read"], false],
      [["case.read"], true],
      [["case.create"], true],
      [["case.handover.read"], true],
    ] as const) {
      serve({}, { ...ORG, permissions: [...permissions] });
      await render("/team-1/projects", <LiveProjects />);
      expect(link() !== null, permissions[0]).toBe(shown);
      act(() => root?.unmount());
      root = null;
    }
  });

  it("links Recent activity in the sidebar only for a role that may read the audit trail", async () => {
    serve();
    await render("/team-1/projects", <LiveProjects />);
    expect(host.querySelector("nav a[href='/team-1/activity']")).toBeNull();
    act(() => root?.unmount());
    root = null;
    const auditor = { ...ORG, role: "auditor" as const, permissions: ["audit.read"] };
    serve(
      {
        [`GET /api/v1/orgs/${ORG.id}/audit-events`]: () =>
          json(200, { data: [], page: { next_cursor: null, has_more: false } }),
      },
      auditor,
    );
    await render("/team-1/activity", <LiveActivity />);
    const link = host.querySelector<HTMLAnchorElement>("nav a[href='/team-1/activity']");
    expect(link?.textContent).toContain("Recent activity");
    expect(link?.getAttribute("aria-current")).toBe("page");
    expect(host.querySelector("h1")?.textContent).toBe("Recent activity");
    expect(main().textContent).toContain("Nothing is recorded yet.");
  });

  it("leaves an organization at a reserved address out of the account menu", async () => {
    const old = { ...ORG, id: id("org", 2), slug: "api", name: "Old Team" };
    const other = { ...ORG, id: id("org", 3), slug: "team-3", name: "Team 3" };
    serve({ "GET /api/v1/me/organizations": () => page([ORG, old, other]) });
    await render("/team-1/projects", <LiveProjects />);
    await act(async () => host.querySelector<HTMLButtonElement>("button.account-area")!.click());
    const menu = host.querySelector("[role='menu'][aria-label='Account']")!;
    const links = [...menu.querySelectorAll<HTMLAnchorElement>("a[role='menuitem']")].map((a) =>
      a.getAttribute("href"),
    );
    expect(links).toContain("/team-1");
    expect(links).toContain("/team-3");
    expect(links).not.toContain("/api");
    expect(menu.textContent).not.toContain("Old Team");
  });

  it("searches through the API and shows more on request", async () => {
    serve({
      [`GET /api/v1/orgs/${ORG.id}/projects`]: (r) => {
        const s = new URL(r.url).searchParams;
        if (s.get("cursor") === "c2") return page([project(3)]);
        if (s.get("q") === "zzz") return page([]);
        return page([project(1), project(2)], s.get("limit") === "25" ? "c2" : null);
      },
    });
    await render("/team-1/projects", <LiveProjects />);
    expect(main().textContent).toContain("The first 2 projects");
    await act(async () => button("Show more projects")!.click());
    await settle();
    expect(main().querySelector("a[href='/team-1/projects/project-3']")).not.toBeNull();
    expect(button("Show more projects")).toBeUndefined();

    await typeInto("input[type='search']", "zzz");
    await act(async () =>
      main().querySelector<HTMLFormElement>("form[role='search']")!.requestSubmit(),
    );
    await settle();
    await settle();
    expect(main().textContent).toContain("Nothing matches these filters.");
    const searched = net.seen.filter((r) => new URL(r.url).searchParams.get("q") === "zzz");
    expect(searched).toHaveLength(1);
  });

  it("offers creating a project only to those whose permissions allow it", async () => {
    const viewer = { ...ORG, permissions: [] };
    serve({}, viewer);
    await render("/team-1/projects", <LiveProjects />);
    expect(main().textContent).toContain("No projects yet");
    expect(host.querySelector("a[href='/team-1/projects/new']")).toBeNull();
  });

  it("creates a project with one key per body, and opens it", async () => {
    let creates = 0;
    serve({
      [`POST /api/v1/orgs/${ORG.id}/projects`]: () =>
        ++creates === 1
          ? problem(409, "resource.conflict")
          : json(201, project(9, { slug: "web-app", name: "Web app" })),
    });
    await render("/team-1/projects/new", <LiveNewProject />);
    await typeInto("#project-name", "Web App");
    expect(host.querySelector<HTMLInputElement>("#project-slug")!.value).toBe("web-app");
    await act(async () => host.querySelector<HTMLFormElement>("form:not([role])")!.requestSubmit());
    await settle();
    expect(main().textContent).toContain("This address is taken. Choose another.");
    await act(async () => host.querySelector<HTMLFormElement>("form:not([role])")!.requestSubmit());
    await settle();
    const sent = posts();
    expect(sent).toHaveLength(2);
    // The same body is the same request, so it keeps its key.
    expect(sent[0]!.headers.get("Idempotency-Key")).toBe(sent[1]!.headers.get("Idempotency-Key"));
    expect(JSON.parse(net.bodies[net.seen.indexOf(sent[0]!)]!)).toEqual({
      name: "Web App",
      slug: "web-app",
      visibility: "private",
    });
    expect(nav.pushed).toEqual(["/team-1/projects/web-app"]);
  });

  it("refuses a reserved address before sending", async () => {
    serve();
    await render("/team-1/projects/new", <LiveNewProject />);
    await typeInto("#project-name", "New");
    await act(async () => host.querySelector<HTMLFormElement>("form:not([role])")!.requestSubmit());
    await settle();
    expect(main().textContent).toContain("This address is reserved. Choose another.");
    expect(posts()).toHaveLength(0);
  });

  it("says creating needs another role instead of showing the form", async () => {
    serve({}, { ...ORG, permissions: [] });
    await render("/team-1/projects/new", <LiveNewProject />);
    expect(main().textContent).toContain("You can't create projects with this role");
    expect(host.querySelector("#project-name")).toBeNull();
  });

  it("shows the same page for a project that doesn't exist and one the person may not see", async () => {
    serve();
    await render("/team-1/projects/hidden", <LiveProject />);
    expect(host.querySelector("h1")?.textContent).toBe("Project not found");
    expect(host.querySelector("a[href='/team-1/projects']")).not.toBeNull();
  });

  it("says the search stopped, not that there is no project, when it reached its limit", async () => {
    // Every page is full and has another after it, and none holds the exact address.
    serve({
      [`GET /api/v1/orgs/${ORG.id}/projects`]: () =>
        page([project(1, { slug: "far-away-2" })], "more"),
    });
    await render("/team-1/projects/far-away", <LiveProject />);
    expect(host.querySelector("h1")?.textContent).toBe("Couldn't find this project");
    expect(main().textContent).toContain(
      `It isn't among the first ${PROJECT_LOOKUP_PAGES * 100} projects whose name or address matches`,
    );
    expect(main().textContent).not.toContain("Project not found");
    expect(main().querySelector("a[href='/team-1/projects']")?.textContent).toBe("All projects");
  });

  it("changes a project against the revision it read, and after a 412 against the newer one", async () => {
    const p = project(1, { revision: 4 });
    // Somebody else renamed it meanwhile: the server is at revision 5 and refuses any other.
    const theirs = { ...p, name: "Project One", revision: 5 };
    serve({
      [`GET /api/v1/orgs/${ORG.id}/projects`]: () => page([p]),
      [`GET /api/v1/orgs/${ORG.id}/projects/${p.id}`]: () => json(200, theirs),
      [`PATCH /api/v1/orgs/${ORG.id}/projects/${p.id}`]: (r) =>
        r.headers.get("If-Match") === '"5"'
          ? json(200, { ...theirs, description: "Docs", revision: 6 })
          : problem(412, "precondition.failed"),
    });
    await render("/team-1/projects/project-1", <LiveProject />);
    expect(host.querySelector("h1")?.textContent).toBe("Project 1");
    expect(main().textContent).toContain("Your role: Project admin");
    await typeInto("#project-description", "Docs");
    await act(async () => button("Save changes")!.click());
    await settle();
    const first = posts()[0]!;
    expect(first.headers.get("If-Match")).toBe('"4"');
    expect(JSON.parse(net.bodies[net.seen.indexOf(first)]!)).toEqual({ description: "Docs" });
    expect(main().textContent).toContain("This project changed elsewhere");
    expect(main().textContent).not.toContain("Saved.");

    // "Reload and keep my changes" reads the project; their name shows, and the description typed here stays.
    await act(async () => button("Reload and keep my changes")!.click());
    await settle();
    await settle();
    expect(host.querySelector("h1")?.textContent).toBe("Project One");
    expect(host.querySelector<HTMLInputElement>("#project-name")?.value).toBe("Project One");
    expect(host.querySelector<HTMLTextAreaElement>("#project-description")?.value).toBe("Docs");
    expect(main().textContent).toContain("Updated to the latest version");
    expect(main().textContent).not.toContain("This project changed elsewhere");

    await act(async () => button("Save changes")!.click());
    await settle();
    const second = posts()[1]!;
    expect(second.headers.get("If-Match")).toBe('"5"');
    // Only the description: the name they gave it is not put back.
    expect(JSON.parse(net.bodies[net.seen.indexOf(second)]!)).toEqual({ description: "Docs" });
    expect(main().textContent).toContain("Saved.");
    expect(posts()).toHaveLength(2);
  });

  it("puts a draft on top of a newer version, keeping only the fields the person changed", () => {
    const before = { name: "A", slug: "a", description: "", visibility: "private" as const };
    const after = {
      name: "B",
      slug: "b",
      description: "Theirs",
      visibility: "organization" as const,
    };
    const draft = { ...before, description: "Mine" };
    expect(rebaseDraft(draft, before, after)).toEqual({ ...after, description: "Mine" });
    expect(rebaseDraft(before, before, after)).toEqual(after);
  });

  it("archives after a confirmation, and an archived project can be restored, not changed", async () => {
    const p = project(1);
    serve({
      [`GET /api/v1/orgs/${ORG.id}/projects`]: () => page([p]),
      [`POST /api/v1/orgs/${ORG.id}/projects/${p.id}/archive`]: () =>
        json(200, { ...p, status: "archived", revision: 3 }),
      [`POST /api/v1/orgs/${ORG.id}/projects/${p.id}/restore`]: () =>
        json(200, { ...p, status: "active", revision: 4 }),
    });
    await render("/team-1/projects/project-1", <LiveProject />);
    await act(async () => button("Archive project")!.click());
    expect(posts()).toHaveLength(0);
    const confirm = [...host.querySelectorAll(".inline-confirm button")].find(
      (b) => b.textContent === "Archive project",
    ) as HTMLButtonElement;
    await act(async () => confirm.click());
    await settle();
    expect(main().textContent).toContain("This project is archived");
    expect(host.querySelector("#project-name")).toBeNull();
    await act(async () => button("Restore project")!.click());
    await settle();
    expect(posts().map(path)).toEqual([
      `/api/v1/orgs/${ORG.id}/projects/${p.id}/archive`,
      `/api/v1/orgs/${ORG.id}/projects/${p.id}/restore`,
    ]);
    expect(host.querySelector("#project-name")).not.toBeNull();
  });

  it("shows an archived project without controls to those who may not restore it", async () => {
    const p = project(1, {
      status: "archived",
      role: "project_viewer",
      permissions: ["project.read"],
    });
    serve({ [`GET /api/v1/orgs/${ORG.id}/projects`]: () => page([p]) });
    await render("/team-1/projects/project-1", <LiveProject />);
    expect(main().textContent).toContain("An owner, an admin or a project admin can restore it.");
    expect(button("Restore project")).toBeUndefined();
    expect(button("Archive project")).toBeUndefined();
    expect(host.querySelector("#project-name")).toBeNull();
  });

  describe("a project's access and environments", () => {
    const person = (n: number, role = "project_developer") => ({
      user_id: id("usr", n),
      name: `Person ${n}`,
      email: `person${n}@example.test`,
      role,
      granted_at: "2026-12-11T10:00:00Z",
      revision: 1,
    });
    const orgMember = (n: number) => ({
      user_id: id("usr", n),
      name: `Person ${n}`,
      email: `person${n}@example.test`,
      role: "member",
      teams: [],
      joined_at: "2026-12-02T10:00:00Z",
      revision: 1,
      is_you: false,
    });
    const env = (n: number, over: Record<string, unknown> = {}) => ({
      id: id("env", n),
      name: `env-${n}`,
      class: "development",
      revision: 1,
      created_at: "2026-12-11T10:00:00Z",
      updated_at: "2026-12-11T10:00:00Z",
      ...over,
    });
    const READ = ["project.read", "project.member.read", "environment.read"];
    const MANAGE = [...READ, "project.member.manage", "environment.manage"];
    const base = (p: Project) => ({
      [`GET /api/v1/orgs/${ORG.id}/projects`]: () => page([p]),
      [`GET /api/v1/orgs/${ORG.id}/projects/${p.id}/members`]: () =>
        page([person(2, "project_admin")]),
      [`GET /api/v1/orgs/${ORG.id}/projects/${p.id}/environments`]: () =>
        page([env(1, { name: "prod", class: "production" })]),
      [`GET /api/v1/orgs/${ORG.id}/members`]: () => page([orgMember(2), orgMember(3)]),
    });

    it("shows who has which role, and the environments without values that have no source", async () => {
      const p = project(1, { permissions: READ, visibility: "private" });
      serve(base(p));
      await render("/team-1/projects/project-1", <LiveProject />);
      expect(main().textContent).toContain("Person 2");
      expect(main().textContent).toContain("Project admin");
      expect(main().textContent).toContain("Only the people here");
      expect(main().textContent).toContain("prod");
      expect(main().textContent).toContain("Production");
      expect(main().textContent).toContain("Health, address and region: not available yet");
      // Reading gives no controls.
      expect(button("Remove")).toBeUndefined();
      expect(button("Add environment")).toBeUndefined();
      expect(host.querySelector("#project-access-person")).toBeNull();
    });

    it("gives a person a role, changes one and removes one", async () => {
      const p = project(1, { permissions: MANAGE });
      serve({
        ...base(p),
        [`PUT /api/v1/orgs/${ORG.id}/projects/${p.id}/members/${id("usr", 3)}`]: () =>
          json(200, person(3, "project_viewer")),
        [`PUT /api/v1/orgs/${ORG.id}/projects/${p.id}/members/${id("usr", 2)}`]: () =>
          json(200, person(2, "project_maintainer")),
        [`DELETE /api/v1/orgs/${ORG.id}/projects/${p.id}/members/${id("usr", 2)}`]: () =>
          json(204, null),
      });
      await render("/team-1/projects/project-1", <LiveProject />);
      const choose = async (selector: string, value: string) => {
        const el = host.querySelector<HTMLSelectElement>(selector)!;
        await act(async () => {
          el.value = value;
          el.dispatchEvent(new Event("change", { bubbles: true }));
        });
      };
      // Person 2 already has a role, so only person 3 is offered.
      const offered = [...host.querySelectorAll("#project-access-person option")].map(
        (o) => o.textContent,
      );
      expect(offered).toEqual(["Choose a person…", "Person 3 (person3@example.test)"]);
      await choose("#project-access-person", id("usr", 3));
      await choose("#project-access-role", "project_viewer");
      await act(async () => button("Add")!.click());
      await settle();
      expect(JSON.parse(net.bodies[net.seen.indexOf(posts()[0]!)]!)).toEqual({
        role: "project_viewer",
      });
      expect(main().textContent).toContain("Person 3");

      const label = [...host.querySelectorAll("label")].find(
        (l) => l.textContent === "Role of Person 2",
      )!;
      const roleOf2 = host.ownerDocument.getElementById(label.htmlFor) as HTMLSelectElement;
      await act(async () => {
        roleOf2.value = "project_maintainer";
        roleOf2.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await settle();
      expect(posts()[1]!.method).toBe("PUT");
      await act(async () => button("Remove")!.click());
      await settle();
      expect(posts()[2]!.method).toBe("DELETE");
      // Gone from the list; the person can be given a role again.
      const listed = [...main().querySelectorAll(".sd-list-row")].map((r) => r.textContent);
      expect(listed.some((t) => t?.includes("Person 2"))).toBe(false);
    });

    it("adds, renames and deletes an environment, with a name the project already has at its field", async () => {
      const p = project(1, { permissions: MANAGE });
      let creates = 0;
      serve({
        ...base(p),
        [`POST /api/v1/orgs/${ORG.id}/projects/${p.id}/environments`]: () =>
          ++creates === 1 ? problem(409, "resource.conflict") : json(201, env(2, { name: "qa" })),
        [`PATCH /api/v1/orgs/${ORG.id}/projects/${p.id}/environments/${id("env", 2)}`]: () =>
          json(200, env(2, { name: "qa-2", revision: 2 })),
        [`DELETE /api/v1/orgs/${ORG.id}/projects/${p.id}/environments/${id("env", 2)}`]: () =>
          json(204, null),
      });
      await render("/team-1/projects/project-1", <LiveProject />);
      await typeInto("#environment-name", "Bad Name");
      await act(async () => button("Add environment")!.click());
      expect(main().textContent).toContain("lowercase letters");
      expect(posts()).toHaveLength(0);
      await typeInto("#environment-name", "qa");
      await act(async () => button("Add environment")!.click());
      await settle();
      expect(main().textContent).toContain(
        "This project already has an environment with this name.",
      );
      await act(async () => button("Add environment")!.click());
      await settle();
      // The same environment sent again keeps its key.
      expect(posts()[0]!.headers.get("Idempotency-Key")).toBe(
        posts()[1]!.headers.get("Idempotency-Key"),
      );
      expect(JSON.parse(net.bodies[net.seen.indexOf(posts()[1]!)]!)).toEqual({
        name: "qa",
        class: "development",
      });

      const renameQa = [...host.querySelectorAll("button")].find(
        (b) => b.textContent === "Rename qa",
      )!;
      await act(async () => renameQa.click());
      await typeInto(`#environment-rename-${id("env", 2)}`, "qa-2");
      await act(async () => button("Save")!.click());
      await settle();
      expect(posts()[2]!.headers.get("If-Match")).toBe('"1"');
      expect(main().textContent).toContain("qa-2");

      const deleteQa = [...host.querySelectorAll("button")].find(
        (b) => b.textContent === "Delete qa-2",
      )!;
      await act(async () => deleteQa.click());
      expect(posts()).toHaveLength(3);
      await act(async () => button("Delete environment")!.click());
      await settle();
      expect(posts()[3]!.method).toBe("DELETE");
      expect(main().textContent).not.toContain("qa-2");
    });

    it("renames an environment after a 412 against the revision read again, keeping the typed name", async () => {
      const p = project(1, { permissions: MANAGE });
      let reads = 0;
      serve({
        ...base(p),
        // Somebody else renamed it meanwhile: the server is at revision 3 and refuses any other.
        [`GET /api/v1/orgs/${ORG.id}/projects/${p.id}/environments`]: () =>
          ++reads === 1
            ? page([env(1, { name: "prod", class: "production" })])
            : page([env(1, { name: "prod-eu", class: "production", revision: 3 })]),
        [`PATCH /api/v1/orgs/${ORG.id}/projects/${p.id}/environments/${id("env", 1)}`]: (r) =>
          r.headers.get("If-Match") === '"3"'
            ? json(200, env(1, { name: "prod-2", class: "production", revision: 4 }))
            : problem(412, "precondition.failed"),
      });
      await render("/team-1/projects/project-1", <LiveProject />);
      const renameProd = [...host.querySelectorAll("button")].find(
        (b) => b.textContent === "Rename prod",
      )!;
      await act(async () => renameProd.click());
      const field = `#environment-rename-${id("env", 1)}`;
      await typeInto(field, "prod-2");
      await act(async () => button("Save")!.click());
      await settle();
      expect(posts()[0]!.headers.get("If-Match")).toBe('"1"');
      expect(main().textContent).toContain("This environment changed elsewhere");

      await act(async () => button("Reload")!.click());
      await settle();
      expect(reads).toBe(2);
      expect(main().textContent).toContain("Updated to the latest version");
      expect(host.querySelector<HTMLInputElement>(field)?.value).toBe("prod-2");
      expect(main().textContent).toContain("New name for prod-eu");

      await act(async () => button("Save")!.click());
      await settle();
      expect(posts()).toHaveLength(2);
      expect(posts()[1]!.headers.get("If-Match")).toBe('"3"');
      expect(JSON.parse(net.bodies[net.seen.indexOf(posts()[1]!)]!)).toEqual({ name: "prod-2" });
      expect(host.querySelector(field)).toBeNull();
      expect(main().textContent).toContain("prod-2");
      expect(main().textContent).not.toContain("This environment changed elsewhere");
    });

    it("reads the list again after a 412 even when rows were added since the first read", async () => {
      const p = project(1, { permissions: MANAGE });
      let reads = 0;
      serve({
        ...base(p),
        [`GET /api/v1/orgs/${ORG.id}/projects/${p.id}/environments`]: () =>
          ++reads === 1
            ? page([env(1, { name: "prod" })])
            : page([env(1, { name: "prod-eu", revision: 3 }), env(2, { name: "qa" })]),
        // Adding one replaces the first read's rows with the page's own list.
        [`POST /api/v1/orgs/${ORG.id}/projects/${p.id}/environments`]: () =>
          json(201, env(2, { name: "qa" })),
        [`PATCH /api/v1/orgs/${ORG.id}/projects/${p.id}/environments/${id("env", 1)}`]: (r) =>
          r.headers.get("If-Match") === '"3"'
            ? json(200, env(1, { name: "prod-2", revision: 4 }))
            : problem(412, "precondition.failed"),
      });
      await render("/team-1/projects/project-1", <LiveProject />);
      await typeInto("#environment-name", "qa");
      await act(async () => button("Add environment")!.click());
      await settle();
      await act(async () =>
        [...host.querySelectorAll("button")].find((b) => b.textContent === "Rename prod")!.click(),
      );
      await typeInto(`#environment-rename-${id("env", 1)}`, "prod-2");
      await act(async () => button("Save")!.click());
      await settle();
      await act(async () => button("Reload")!.click());
      await settle();
      await act(async () => button("Save")!.click());
      await settle();
      const renames = posts().filter((r) => r.method === "PATCH");
      expect(renames.map((r) => r.headers.get("If-Match"))).toEqual(['"1"', '"3"']);
      expect(main().textContent).toContain("prod-2");
    });

    it("says where the environment being renamed went when the list read again lacks it", async () => {
      const p = project(1, { permissions: MANAGE });
      let reads = 0;
      serve({
        ...base(p),
        // Read again, the first page no longer holds it; the second page does, at revision 3.
        [`GET /api/v1/orgs/${ORG.id}/projects/${p.id}/environments`]: (r) => {
          reads++;
          if (reads === 1) return page([env(1, { name: "prod" })]);
          return new URL(r.url).searchParams.get("cursor") === "c2"
            ? page([env(1, { name: "prod-eu", revision: 3 })])
            : page([env(5, { name: "alpha" })], "c2");
        },
        [`PATCH /api/v1/orgs/${ORG.id}/projects/${p.id}/environments/${id("env", 1)}`]: () =>
          problem(412, "precondition.failed"),
      });
      await render("/team-1/projects/project-1", <LiveProject />);
      await act(async () =>
        [...host.querySelectorAll("button")].find((b) => b.textContent === "Rename prod")!.click(),
      );
      const field = `#environment-rename-${id("env", 1)}`;
      await typeInto(field, "prod-2");
      await act(async () => button("Save")!.click());
      await settle();
      await act(async () => button("Reload")!.click());
      await settle();
      expect(host.querySelector(field)).toBeNull();
      expect(main().textContent).toContain(
        "The environment you were renaming is not in this list now",
      );
      expect(main().textContent).toContain("It may be further on");

      await act(async () => button("Show more environments")!.click());
      await settle();
      expect(host.querySelector<HTMLInputElement>(field)?.value).toBe("prod-2");
      expect(main().textContent).not.toContain("not in this list now");
    });

    it("says nothing was renamed when the environment is gone from the whole list", async () => {
      const p = project(1, { permissions: MANAGE });
      let reads = 0;
      serve({
        ...base(p),
        [`GET /api/v1/orgs/${ORG.id}/projects/${p.id}/environments`]: () =>
          ++reads === 1 ? page([env(1, { name: "prod" })]) : page([env(5, { name: "alpha" })]),
        [`PATCH /api/v1/orgs/${ORG.id}/projects/${p.id}/environments/${id("env", 1)}`]: () =>
          problem(412, "precondition.failed"),
      });
      await render("/team-1/projects/project-1", <LiveProject />);
      await act(async () =>
        [...host.querySelectorAll("button")].find((b) => b.textContent === "Rename prod")!.click(),
      );
      await typeInto(`#environment-rename-${id("env", 1)}`, "prod-2");
      await act(async () => button("Save")!.click());
      await settle();
      await act(async () => button("Reload")!.click());
      await settle();
      expect(main().textContent).toContain("Someone may have deleted it");
      expect(main().textContent).toContain("Nothing was renamed.");
      expect(posts()).toHaveLength(1);
    });

    it("shows both read-only in an archived project", async () => {
      const p = project(1, { permissions: MANAGE, status: "archived" });
      serve(base(p));
      await render("/team-1/projects/project-1", <LiveProject />);
      expect(main().textContent).toContain("Person 2");
      expect(main().textContent).toContain("prod");
      expect(button("Remove")).toBeUndefined();
      expect(button("Add environment")).toBeUndefined();
    });
  });
});
