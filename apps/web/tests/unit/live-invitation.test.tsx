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

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[] }));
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
  usePathname: () => "/auth/invitation",
  useSearchParams: () => new URLSearchParams(),
}));

import type { InvitationOffer, Me } from "@/api/account";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import { lookupInvitation } from "@/api/invitations";
import { openFirst } from "@/api/organizations";
import { forgetInvitationLinkToken, LiveInvitation } from "@/components/live/invitation";

const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;
const TOKEN = "A".repeat(43);
const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" },
  });
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json(status, {
    type: "about:blank",
    title: "Refused",
    status,
    code,
    retryable: false,
    correlation_id: "req_test",
    ...extra,
  });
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
const session = (email = ME.email, verified = true): Session =>
  ({
    user: { id: ME.id, name: ME.name, display_name: null, email, email_verified: verified },
    csrf_token: "tok_test",
    signed_in_at: "2026-12-24T07:00:00Z",
    second_factor_at: null,
    expires_at: null,
    idle_timeout_seconds: null,
  }) as Session;
const OFFER: InvitationOffer = {
  id: id("inv", 1),
  organization_name: "Kestrel",
  inviter_name: "Grace",
  role: "member",
  email: "Ada@Example.test",
  expires_at: "2026-12-30T10:00:00Z",
  member_of: null,
};
const ORG = {
  id: id("org", 4),
  tenant_id: id("tnt", 4),
  slug: "kestrel",
  name: "Kestrel",
  status: "active",
  governance: "managed",
  revision: 1,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  role: "member",
  permissions: [],
  policy_version: "1",
};

describe("the invitation API", () => {
  it("sends the link's token once, in the body, without a session", async () => {
    net.seen = [];
    net.bodies = [];
    net.route = () => json(200, OFFER);
    const result = await lookupInvitation(createApiClient({ baseUrl: "http://localhost" }), TOKEN);
    expect(result.ok).toBe(true);
    expect(net.seen.map((r) => [r.method, path(r)])).toEqual([
      ["POST", "/api/v1/invitations/lookup"],
    ]);
    expect(new URL(net.seen[0]!.url).search).toBe("");
    expect(JSON.parse(net.bodies[0]!)).toEqual({ token: TOKEN });
  });

  it("sends the root back to an invitation opened before signing in", async () => {
    net.seen = [];
    net.route = (r) =>
      path(r) === "/api/v1/invitations/pending" ? json(200, OFFER) : json(200, ME);
    const result = await openFirst(createApiClient({ baseUrl: "http://localhost" }));
    expect(result.ok && result.data).toBe("/auth/invitation");
    net.seen = [];
    net.route = (r) =>
      path(r) === "/api/v1/invitations/pending"
        ? problem(404, "resource.not_found")
        : json(200, ME);
    const none = await openFirst(createApiClient({ baseUrl: "http://localhost" }));
    expect(none.ok && none.data).toBe("/auth/select-organization");
  });
});

describe("the live invitation page", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    nav.replaced = [];
    nav.pushed = [];
    forgetInvitationLinkToken();
    window.history.replaceState(null, "", "/auth/invitation");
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
  async function open(hash = "") {
    window.history.replaceState(null, "", `/auth/invitation${hash}`);
    await act(async () => {
      root = createRoot(host);
      root.render(<LiveInvitation />);
    });
    await settle();
    await settle();
  }
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  function serve(over: Record<string, (r: Request) => Response>, s: Session | null) {
    net.route = (r) => {
      const key = `${r.method} ${path(r)}`;
      if (over[key]) return over[key](r);
      if (key === "GET /api/v1/auth/session")
        return s ? json(200, s) : problem(401, "auth.unauthenticated");
      if (key === "GET /api/v1/me") return json(200, ME);
      throw new Error(`unexpected ${key}`);
    };
  }

  it("takes the token out of the address at once and sends it once", async () => {
    serve({ "POST /api/v1/invitations/lookup": () => json(200, OFFER) }, null);
    await open(`#token=${TOKEN}`);
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain(TOKEN);
    const lookups = net.seen.filter((r) => path(r) === "/api/v1/invitations/lookup");
    expect(lookups).toHaveLength(1);
    expect(net.seen.every((r) => !r.url.includes(TOKEN))).toBe(true);
    expect(host.textContent).toContain("Join Kestrel");
    expect(host.textContent).toContain("Grace invited");
  });

  it("asks somebody signed out to sign in, with no return address the API would refuse", async () => {
    serve({ "POST /api/v1/invitations/lookup": () => json(200, OFFER) }, null);
    await open(`#token=${TOKEN}`);
    const signIn = [...host.querySelectorAll<HTMLAnchorElement>("a")].find(
      (a) => a.textContent === "Sign in to accept",
    )!;
    expect(signIn.getAttribute("href")).toBe("/api/v1/auth/login");
    expect(button("Accept")).toBeUndefined();
  });

  it("shows one state for every link that can't be used", async () => {
    serve({ "POST /api/v1/invitations/lookup": () => problem(404, "resource.not_found") }, null);
    await open(`#token=${TOKEN}`);
    expect(host.textContent).toContain("This invitation can’t be used");
    expect(host.textContent).not.toContain("Kestrel");
  });

  it("asks nothing without a link or a session", async () => {
    serve({}, null);
    await open();
    expect(host.textContent).toContain("This invitation can’t be used");
    expect(net.seen.map(path)).toEqual(["/api/v1/auth/session"]);
  });

  it("finds the invitation remembered from the link after signing in", async () => {
    serve({ "GET /api/v1/invitations/pending": () => json(200, OFFER) }, session());
    await open();
    expect(host.textContent).toContain("Join Kestrel");
    expect(button("Accept and join")!.disabled).toBe(false);
  });

  it("says when the invitation is for another address, and offers no Accept", async () => {
    serve(
      { "GET /api/v1/invitations/pending": () => json(200, OFFER) },
      session("bob@example.test"),
    );
    await open();
    expect(host.textContent).toContain("Different account");
    expect(button("Accept")).toBeUndefined();
  });

  it("says when the person already belongs to the organization", async () => {
    serve(
      {
        "GET /api/v1/invitations/pending": () =>
          json(200, { ...OFFER, member_of: { id: ORG.id, slug: "kestrel" } }),
      },
      session(),
    );
    await open();
    expect(host.textContent).toContain("You’re already a member");
    expect(host.querySelector("a[href='/kestrel']")).not.toBeNull();
  });

  it("asks for a confirmed address before accepting", async () => {
    serve({ "GET /api/v1/invitations/pending": () => json(200, OFFER) }, session(ME.email, false));
    await open();
    expect(host.textContent).toContain("Confirm your email address first");
    expect(button("Accept and join")!.disabled).toBe(true);
  });

  it("accepts by the invitation's ID, remembers the organization and opens it", async () => {
    serve(
      {
        "GET /api/v1/invitations/pending": () => json(200, OFFER),
        "POST /api/v1/invitations/accept": () => json(200, ORG),
        "PATCH /api/v1/me": () => json(200, ME),
      },
      session(),
    );
    await open();
    await act(async () => button("Accept and join")!.click());
    await settle();
    const accept = net.seen.findIndex((r) => path(r) === "/api/v1/invitations/accept");
    expect(JSON.parse(net.bodies[accept]!)).toEqual({ invitation_id: OFFER.id });
    expect(net.seen[accept]!.headers.get("Idempotency-Key")).toBeTruthy();
    const patch = net.seen.findIndex((r) => r.method === "PATCH");
    expect(JSON.parse(net.bodies[patch]!)).toEqual({ last_organization_id: ORG.id });
    expect(nav.pushed).toEqual(["/kestrel"]);
  });

  it("asks before declining, then says it is done", async () => {
    serve(
      {
        "GET /api/v1/invitations/pending": () => json(200, OFFER),
        "POST /api/v1/invitations/decline": () => json(204, null),
      },
      session(),
    );
    await open();
    await act(async () => button("Decline")!.click());
    expect(net.seen.some((r) => path(r) === "/api/v1/invitations/decline")).toBe(false);
    const confirm = [...host.querySelectorAll("button")].filter((b) => b.textContent === "Decline");
    await act(async () => confirm[confirm.length - 1]!.click());
    await settle();
    expect(net.seen.some((r) => path(r) === "/api/v1/invitations/decline")).toBe(true);
    expect(host.textContent).toContain("Invitation declined");
  });
});
