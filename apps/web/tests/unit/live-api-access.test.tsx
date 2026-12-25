import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => {
  const state = {
    route: ((): Response => {
      throw new Error("no route set");
    }) as (request: Request) => Response,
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
  useSearchParams: () => new URLSearchParams("settings=api"),
}));

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { setCsrfToken } from "@/api/csrf";
import type { IssuedServiceIdentity, ServiceIdentity } from "@/api/service-identities";
import { LiveApiPanel } from "@/components/live/settings/api-access";
import { liveSearchIndex } from "@/components/live/settings/LiveSettingsDialog";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { liveSectionAccess } from "@/lib/live-sections";
import {
  parsePublicKey,
  serviceBody,
  serviceDraftErrors,
  SERVICE_ACTIONS,
  SERVICE_KINDS,
} from "@/lib/live-service-identities";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";

const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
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
  permissions: ["service_identity.read", "service_identity.manage", "service_identity.disable"],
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
const identity = (n: number, over: Partial<ServiceIdentity> = {}): ServiceIdentity => ({
  id: id("svc", n),
  name: `Program ${n}`,
  kind: "automation",
  status: "active",
  client_id: `client-synthetic-${n}`,
  credential: "client_secret",
  credential_issued_at: "2026-12-20T10:00:00Z",
  allowed_actions: ["project.read"],
  created_by: { user_id: id("usr", 1), name: "Ada Example" },
  revision: 1,
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
  ...over,
});
const issued = (
  n: number,
  secret: string | null,
  over: Partial<ServiceIdentity> = {},
): IssuedServiceIdentity => ({
  ...identity(n, over),
  issuer: "https://identity.example.test/realms/customer",
  client_secret: secret,
});
/** A synthetic coordinate in the contract's form; not a point of any real key. */
const C = "A".repeat(43);
const JWK = JSON.stringify({ kty: "EC", crv: "P-256", x: C, y: C });

describe("the words and checks for API Access", () => {
  const contract = JSON.parse(
    readFileSync(
      join(process.cwd(), "../../packages/contracts/openapi/control-plane.v1.json"),
      "utf8",
    ),
  ) as {
    components: {
      schemas: Record<
        string,
        { properties: Record<string, { enum?: string[]; items?: { enum?: string[] } }> }
      >;
    };
  };
  const create = contract.components.schemas.CreateServiceIdentity!.properties;

  it("offer exactly the contract's kinds and actions", () => {
    expect([...SERVICE_KINDS].sort()).toEqual([...create.kind!.enum!].sort());
    expect([...SERVICE_ACTIONS].sort()).toEqual([...create.allowed_actions!.items!.enum!].sort());
  });

  it("take a public key only, refusing a private one before anything is sent", () => {
    expect(parsePublicKey(JWK)).toEqual({ ok: true, key: { kty: "EC", crv: "P-256", x: C, y: C } });
    const priv = parsePublicKey(JSON.stringify({ kty: "EC", crv: "P-256", x: C, y: C, d: C }));
    expect(priv.ok).toBe(false);
    expect(!priv.ok && priv.error).toContain("private key");
    expect(parsePublicKey("not json").ok).toBe(false);
    expect(parsePublicKey(JSON.stringify({ kty: "RSA", n: "x", e: "AQAB" })).ok).toBe(false);
    expect(parsePublicKey(JSON.stringify({ kty: "EC", crv: "P-256", x: "short", y: C })).ok).toBe(
      false,
    );
  });

  it("check a draft and build the body in the contract's order", () => {
    const draft = {
      name: "  CI pipeline ",
      kind: "automation" as const,
      actions: ["team.read", "project.read"] as const,
      credential: "secret" as const,
      publicKey: "",
    };
    expect(serviceDraftErrors(draft)).toEqual({});
    expect(serviceBody(draft)).toEqual({
      name: "CI pipeline",
      kind: "automation",
      allowed_actions: ["project.read", "team.read"],
    });
    expect(Object.keys(serviceDraftErrors({ ...draft, name: " ", actions: [] }))).toEqual([
      "name",
      "actions",
    ]);
    expect(serviceDraftErrors({ ...draft, credential: "key" }).publicKey).toBeTruthy();
    expect(serviceBody({ ...draft, credential: "key", publicKey: JWK }).public_key).toEqual({
      kty: "EC",
      crv: "P-256",
      x: C,
      y: C,
    });
  });

  it("open with service_identity.read and leave the key policy out of search", () => {
    expect(liveSectionAccess("api", membership())).toBe("open");
    expect(liveSectionAccess("api", membership({ permissions: [] }))).toBe("no-access");
    const targets = liveSearchIndex(membership())
      .filter((e) => e.sectionId === "api")
      .map((e) => e.target);
    expect(targets).toContain("section-keys");
    expect(targets).not.toContain("section-key-policy");
  });
});

describe("the live API Access panel", () => {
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
              <LiveApiPanel />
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
  const typeInto = async (selector: string, value: string) => {
    const el = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const posts = () => net.seen.filter((r) => r.method === "POST");
  const LIST = `/api/v1/orgs/${ORG}/service-identities`;

  it("lists the service identities with their kind, client ID, credential and actions", async () => {
    net.route = () =>
      page([
        identity(1),
        identity(2, { status: "disabled", credential: "private_key", kind: "integration" }),
      ]);
    await render();
    expect(host.textContent).toContain("Program 1");
    expect(host.textContent).toContain("client-synthetic-1");
    expect(host.textContent).toContain("Read projects");
    expect(host.textContent).toContain("signs with its own key");
    expect(host.textContent).toContain("Disabled");
    expect(button("New credential…")).toBeTruthy();
    expect(host.textContent).not.toMatch(/Sample|simulat|Preview|expires|Key policy/i);
  });

  it("creates one and shows its secret once, then forgets it", async () => {
    net.route = (r) =>
      r.method === "GET"
        ? page([])
        : json(201, issued(3, "synthetic-secret-value", { name: "CI pipeline" }));
    await render();
    await click(button("New key"));
    await typeInto("#service-name", "CI pipeline");
    await click(button("Create key"));
    const sent = posts()[0]!;
    expect(path(sent)).toBe(LIST);
    expect(sent.headers.get("Idempotency-Key")).toMatch(/\S/);
    expect(JSON.parse(net.bodies[net.seen.indexOf(sent)]!)).toEqual({
      name: "CI pipeline",
      kind: "automation",
      allowed_actions: ["project.read"],
    });
    expect(host.textContent).toContain("CI pipeline created");
    expect(host.textContent).toContain("synthetic-secret-value");
    expect(JSON.stringify(localStorage)).not.toContain("synthetic-secret-value");
    expect(JSON.stringify(sessionStorage)).not.toContain("synthetic-secret-value");
    await click(button("I’ve stored the secret"));
    expect(host.textContent).not.toContain("synthetic-secret-value");
    // The listed identity carries neither the secret nor the issuer.
    expect(host.textContent).toContain("CI pipeline");
    expect(host.innerHTML).not.toContain("synthetic-secret-value");
  });

  it("sends the same key again for the same body, and says the secret was already shown", async () => {
    let n = 0;
    net.route = (r) => {
      if (r.method === "GET") return page([]);
      n += 1;
      return n === 1
        ? problem(503, "service.unavailable")
        : json(201, issued(3, null, { name: "CI pipeline" }));
    };
    await render();
    await click(button("New key"));
    await typeInto("#service-name", "CI pipeline");
    await click(button("Create key"));
    await click(button("Create key"));
    const [a, b] = posts();
    expect(a!.headers.get("Idempotency-Key")).toBe(b!.headers.get("Idempotency-Key"));
    expect(host.textContent).toContain("The secret was already shown");
  });

  it("sends a public key instead, and then never shows a secret", async () => {
    net.route = (r) =>
      r.method === "GET"
        ? page([])
        : json(201, issued(4, null, { name: "Signer", credential: "private_key" }));
    await render();
    await click(button("New key"));
    await typeInto("#service-name", "Signer");
    await act(async () => {
      host.querySelectorAll<HTMLInputElement>('input[name="service-credential"]')[1]!.click();
    });
    await typeInto(
      "#service-publicKey",
      JSON.stringify({ kty: "EC", crv: "P-256", x: C, y: C, d: C }),
    );
    await click(button("Create key"));
    expect(posts()).toHaveLength(0);
    expect(host.textContent).toContain("This is a private key");
    await typeInto("#service-publicKey", JWK);
    await click(button("Create key"));
    expect(JSON.parse(net.bodies[net.seen.indexOf(posts()[0]!)]!).public_key).toEqual({
      kty: "EC",
      crv: "P-256",
      x: C,
      y: C,
    });
    expect(host.textContent).toContain("There is no secret to show");
  });

  it("rotates after a confirmation, with its own key, and shows the new client ID", async () => {
    net.route = (r) =>
      r.method === "GET"
        ? page([identity(1)])
        : json(
            200,
            issued(1, "synthetic-rotated-secret", {
              client_id: "client-synthetic-1b",
              revision: 2,
            }),
          );
    await render();
    await click(button("Rotate…"));
    expect(posts()).toHaveLength(0);
    await click(
      [...host.querySelectorAll("button")].filter((b) => b.textContent === "Rotate").pop(),
    );
    expect(path(posts()[0]!)).toBe(`${LIST}/${id("svc", 1)}/rotate`);
    expect(posts()[0]!.headers.get("Idempotency-Key")).toMatch(/\S/);
    expect(host.textContent).toContain("New client ID");
    expect(host.textContent).toContain("client-synthetic-1b");
    expect(host.textContent).toContain("synthetic-rotated-secret");
    expect(host.textContent).toContain("stopped working at once");
  });

  it("disables after a confirmation and keeps the identity listed", async () => {
    net.route = (r) =>
      r.method === "GET"
        ? page([identity(1)])
        : json(200, identity(1, { status: "disabled", revision: 2 }));
    await render();
    await click(button("Disable"));
    expect(host.textContent).toContain("It is kept, because the audit trail names it.");
    await click(
      [...host.querySelectorAll("button")].filter((b) => b.textContent === "Disable").pop(),
    );
    expect(path(posts()[0]!)).toBe(`${LIST}/${id("svc", 1)}/disable`);
    expect(host.textContent).toContain("Disabled");
    expect(host.textContent).toContain("Program 1");
  });

  it("asks for a second factor when creating needs one", async () => {
    net.route = (r) =>
      r.method === "GET" ? page([]) : problem(401, "auth.step_up_required", "mfa");
    await render();
    await click(button("New key"));
    await typeInto("#service-name", "CI pipeline");
    await click(button("Create key"));
    const link = [...host.querySelectorAll("a")].find((a) =>
      a.textContent?.includes("Confirm with a second factor"),
    );
    expect(link?.getAttribute("href")).toContain("acr=mfa");
  });

  it("never writes the secret to storage, the address, the console or another request", async () => {
    const SECRET = "synthetic-secret-value";
    const logged: unknown[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        logged.push(...args);
      }),
    );
    const before = window.location.href;
    try {
      net.route = (r) => (r.method === "GET" ? page([]) : json(201, issued(3, SECRET)));
      await render();
      await click(button("New key"));
      await typeInto("#service-name", "CI pipeline");
      await click(button("Create key"));
      expect(host.textContent).toContain(SECRET);
      const at = net.seen.length;
      await click(button("I’ve stored the secret"));
      expect(JSON.stringify(localStorage)).not.toContain(SECRET);
      expect(JSON.stringify(sessionStorage)).not.toContain(SECRET);
      expect(document.cookie).not.toContain(SECRET);
      expect(window.location.href).toBe(before);
      expect(JSON.stringify(logged)).not.toContain(SECRET);
      // Only the list and the create went out: nothing reports the answer anywhere.
      expect(net.seen.map((r) => `${r.method} ${path(r)}`)).toEqual([
        `GET ${LIST}`,
        `POST ${LIST}`,
      ]);
      // Nothing sent after the answer carries it, in an address or a body.
      for (const [i, r] of net.seen.entries()) {
        if (i < at) continue;
        expect(r.url).not.toContain(SECRET);
        expect(net.bodies[i]).not.toContain(SECRET);
      }
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("keeps the secret only while the panel is open", async () => {
    const SECRET = "synthetic-secret-value";
    net.route = (r) => (r.method === "GET" ? page([]) : json(201, issued(3, SECRET)));
    await render();
    await click(button("New key"));
    await typeInto("#service-name", "CI pipeline");
    await click(button("Create key"));
    expect(host.textContent).toContain(SECRET);
    // Closing Settings or opening another page unmounts the panel; opening it again reads afresh.
    act(() => root?.unmount());
    root = null;
    expect(host.innerHTML).not.toContain(SECRET);
    net.route = () => page([identity(3)]);
    await render();
    expect(host.innerHTML).not.toContain(SECRET);
  });

  it("offers no copy action that could put the secret anywhere else", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      net.route = (r) =>
        r.method === "GET" ? page([]) : json(201, issued(3, "synthetic-secret-value"));
      await render();
      await click(button("New key"));
      await typeInto("#service-name", "CI pipeline");
      await click(button("Create key"));
      expect(
        [...host.querySelectorAll("button")].some((b) => /copy/i.test(b.textContent ?? "")),
      ).toBe(false);
      expect(writeText).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("sends nothing to rotate or disable until it is confirmed", async () => {
    net.route = () => page([identity(1)]);
    await render();
    await click(button("Disable"));
    await click(button("Cancel"));
    await click(button("Rotate…"));
    await click(button("Cancel"));
    expect(posts()).toHaveLength(0);
  });

  it("leaves the last word on a public key to the server", async () => {
    net.route = (r) => (r.method === "GET" ? page([]) : problem(422, "request.validation_failed"));
    await render();
    await click(button("New key"));
    await typeInto("#service-name", "Signer");
    await act(async () => {
      host.querySelectorAll<HTMLInputElement>('input[name="service-credential"]')[1]!.click();
    });
    // The form's check passes (the right shape), and the server still refuses the key.
    await typeInto("#service-publicKey", JWK);
    await click(button("Create key"));
    expect(posts()).toHaveLength(1);
    expect(host.textContent).not.toContain("Signer created");
    expect(host.querySelector('[role="alert"], [role="status"]')).toBeTruthy();
  });

  it("is read-only without the manage and disable actions", async () => {
    net.route = () => page([identity(1)]);
    await render(membership({ role: "auditor", permissions: ["service_identity.read"] }));
    expect(button("New key")).toBeUndefined();
    expect(button("Rotate…")).toBeUndefined();
    expect(button("Disable")).toBeUndefined();
    expect(host.textContent).toContain("Read-only for Auditor.");
  });
});
