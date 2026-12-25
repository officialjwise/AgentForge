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
import {
  createInvitation,
  deliveryNote,
  invitationEmailError,
  listInvitations,
  resendInvitation,
  revokeInvitation,
  type Invitation,
} from "@/api/invitations";
import { LiveInvitationsGroup } from "@/components/live/settings/invitations";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";

const ORIGIN = "http://localhost:3200";
const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": status >= 400 ? "application/problem+json" : "application/json",
      ...headers,
    },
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
  permissions: ["member.read", "invitation.read", "invitation.manage"],
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
  ...over,
});
const invitation = (n: number, over: Partial<Invitation> = {}): Invitation => ({
  id: id("inv", n),
  email: `guest${n}@example.test`,
  role: "member",
  status: "pending",
  invited_by: { user_id: id("usr", 1), name: "Ada Example" },
  created_at: "2026-12-20T10:00:00Z",
  sent_at: "2026-12-20T10:00:00Z",
  send_count: 1,
  delivery: "sent",
  expires_at: "2026-12-27T10:00:00Z",
  revision: 1,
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

describe("the organization's invitation API", () => {
  const client = createApiClient({ baseUrl: ORIGIN });
  beforeEach(() => {
    net.seen = [];
    net.bodies = [];
    setCsrfToken("tok_test");
  });

  it("lists pending invitations, or all of them without a status", async () => {
    net.route = () => page([invitation(1)]);
    await listInvitations(client, ORG, { status: "pending" });
    await listInvitations(client, ORG);
    expect(new URL(net.seen[0]!.url).searchParams.get("status")).toBe("pending");
    expect(new URL(net.seen[1]!.url).searchParams.has("status")).toBe(false);
  });

  it("invites with an Idempotency-Key and the CSRF token, and never receives a link", async () => {
    net.route = () => json(201, invitation(2));
    const result = await createInvitation(
      client,
      ORG,
      { email: "guest2@example.test", role: "auditor" },
      "key-1",
    );
    expect(result.ok).toBe(true);
    const sent = net.seen[0]!;
    expect(path(sent)).toBe(`/api/v1/orgs/${ORG}/invitations`);
    expect(sent.headers.get("Idempotency-Key")).toBe("key-1");
    expect(sent.headers.get("X-CSRF-Token")).toBe("tok_test");
    expect(JSON.parse(net.bodies[0]!)).toEqual({ email: "guest2@example.test", role: "auditor" });
  });

  it("resends with a key and revokes with no body", async () => {
    net.route = (r) =>
      r.method === "DELETE" ? json(204, null) : json(202, invitation(3, { send_count: 2 }));
    await resendInvitation(client, ORG, id("inv", 3), "key-2");
    await revokeInvitation(client, ORG, id("inv", 3));
    expect(path(net.seen[0]!)).toBe(`/api/v1/orgs/${ORG}/invitations/${id("inv", 3)}/resend`);
    expect(net.seen[0]!.headers.get("Idempotency-Key")).toBe("key-2");
    expect(net.seen[1]!.method).toBe("DELETE");
    expect(net.bodies[1]).toBe("");
  });

  it("checks an address with the contract's rule before sending", () => {
    expect(invitationEmailError("")).toBe("Enter an email address.");
    expect(invitationEmailError("  ")).toBe("Enter an email address.");
    expect(invitationEmailError("not-an-address")).toMatch(/like name@example.test/);
    expect(invitationEmailError("a b@example.test")).toMatch(/like name@example.test/);
    expect(invitationEmailError(" Guest@Example.test ")).toBeNull();
  });

  it("says what is known about the email, and nothing when nobody knows", () => {
    expect(deliveryNote("queued")).toBe("Email queued");
    expect(deliveryNote("sent")).toBe("Email sent");
    expect(deliveryNote("failed")).toBe("Email not delivered");
    expect(deliveryNote(null)).toBeNull();
  });
});

describe("the live Invitations group", () => {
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
              <LiveInvitationsGroup />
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
  const typeEmail = async (value: string) => {
    const input = host.querySelector<HTMLInputElement>("#invite-email")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const send = async () => {
    await act(async () =>
      host.querySelector<HTMLFormElement>("form.sd-inline-form")!.requestSubmit(),
    );
    await settle();
  };
  const posts = () =>
    net.seen.filter((r) => r.method === "POST" && path(r).endsWith("/invitations"));

  it("lists pending invitations with their expiry and what is known about the email", async () => {
    net.route = () => page([invitation(1, { delivery: "queued" })]);
    await render();
    expect(host.textContent).toContain("guest1@example.test");
    expect(host.textContent).toContain("by Ada Example");
    expect(host.textContent).toContain("expires");
    expect(host.textContent).toContain("Email queued");
    expect(host.textContent).not.toMatch(/days|simulat|No email is sent/i);
  });

  it("checks the address first and sends nothing it would refuse", async () => {
    net.route = () => page([]);
    await render();
    await typeEmail("nobody");
    await send();
    expect(host.textContent).toContain("Enter a complete email address, with an @ and a domain.");
    expect(posts()).toHaveLength(0);
  });

  it("invites, says what the API answered and reads the list again", async () => {
    let created = false;
    net.route = (r) => {
      if (r.method === "POST") {
        created = true;
        return json(201, invitation(2, { email: "guest2@example.test", delivery: "queued" }));
      }
      return page(created ? [invitation(2, { email: "guest2@example.test" })] : []);
    };
    await render();
    await typeEmail(" guest2@example.test ");
    await send();
    expect(JSON.parse(net.bodies[net.seen.indexOf(posts()[0]!)]!)).toEqual({
      email: "guest2@example.test",
      role: "member",
    });
    expect(host.textContent).toContain("Invited guest2@example.test as Member. Email queued.");
    expect(host.querySelectorAll(".sd-list-row")).toHaveLength(1);
  });

  it("sends the same body again with the same key only when the API says it may", async () => {
    let n = 0;
    net.route = (r) => {
      if (r.method !== "POST") return page([]);
      n += 1;
      return n === 1
        ? problem(503, "service.unavailable", { retryable: true })
        : n === 2
          ? problem(409, "resource.conflict", { reason: "already_invited" })
          : json(201, invitation(4));
    };
    await render();
    await typeEmail("guest4@example.test");
    await send();
    await send();
    await send();
    const keys = posts().map((r) => r.headers.get("Idempotency-Key"));
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("shows the API's refusal for a full plan or a person already invited", async () => {
    net.route = (r) =>
      r.method === "POST"
        ? problem(409, "resource.conflict", { reason: "already_invited" })
        : page([]);
    await render();
    await typeEmail("guest5@example.test");
    await send();
    expect(host.textContent).toContain("already has a pending invitation");
    expect(host.textContent).not.toContain("Invited guest5");
  });

  it("resends, and shows a refusal within a minute as the API gives it", async () => {
    let resends = 0;
    net.route = (r) => {
      if (r.method === "POST") {
        resends += 1;
        return resends === 1
          ? json(202, invitation(1, { send_count: 2 }))
          : problem(429, "rate_limit.exceeded", { retryable: true });
      }
      return page([invitation(1)]);
    };
    await render();
    await click(button("Resend"));
    expect(host.textContent).toContain("Sent again with a new link.");
    expect(host.textContent).toContain("sent 2 times");
    await click(button("Resend"));
    expect(host.textContent).not.toContain("Sent again with a new link.");
  });

  it("revokes after confirming", async () => {
    net.route = (r) => (r.method === "DELETE" ? json(204, null) : page([invitation(1)]));
    await render();
    await click(button("Revoke"));
    expect(host.textContent).toContain("The link in the email stops working.");
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Revoke"));
    expect(net.seen.some((r) => r.method === "DELETE")).toBe(true);
    expect(host.textContent).toContain("Revoked");
  });

  it("is read-only without invitation.manage, and closed without invitation.read", async () => {
    net.route = () => page([invitation(1)]);
    await render(membership({ role: "auditor", permissions: ["invitation.read"] }));
    expect(host.querySelector("#invite-email")).toBeNull();
    expect(button("Resend")).toBeUndefined();
    expect(host.textContent).toContain("Read-only for Auditor.");
    act(() => root?.unmount());
    root = null;
    net.seen = [];
    await render(membership({ role: "member", permissions: ["member.read"] }));
    expect(net.seen).toHaveLength(0);
    expect(host.textContent).toContain("Your role doesn’t include invitations.");
  });
});
