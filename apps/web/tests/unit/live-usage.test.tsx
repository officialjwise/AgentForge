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
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    state.seen.push(request);
    return state.route(request);
  }) as typeof fetch;
  return state;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/team-1",
  useSearchParams: () => new URLSearchParams("settings=usage"),
}));

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import { getEntitlements, type Entitlement, type Entitlements } from "@/api/entitlements";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { LiveUsagePanel } from "@/components/live/settings/usage";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import { liveSectionAccess } from "@/lib/live-sections";
import { describeUsage, ENTITLEMENT_LABELS, entitlementLabel } from "@/lib/live-usage";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";

const ORIGIN = "http://localhost:3200";
const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" },
  });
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
  permissions: ["entitlement.read"],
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

/** An item as the server builds it today: a measured count with no period. */
const item = (key: string, over: Partial<Entitlement> = {}): Entitlement => ({
  key,
  kind: "allowance",
  reading: "measured",
  used: 0,
  unit: key.replace("_", " "),
  period: null,
  limit_kind: "not_configured",
  limit: null,
  ...over,
});
const PLAN: Entitlements = {
  plan_code: "dev_unpriced",
  source: "manual_dev",
  valid_from: "2026-12-01T00:00:00Z",
  valid_until: null,
  items: [
    item("seats", { used: 3, limit_kind: "limited", limit: 25 }),
    item("projects", { used: 0 }),
    item("service_identities", { used: 2 }),
    item("cases", { limit_kind: "not_included", used: 0 }),
  ],
};

describe("the entitlements API", () => {
  it("reads the organization's plan and usage", async () => {
    net.route = () => json(200, PLAN);
    const result = await getEntitlements(createApiClient({ baseUrl: ORIGIN }), ORG);
    expect(result.ok && result.data).toEqual(PLAN);
    expect(new URL(net.seen.at(-1)!.url).pathname).toBe(`/api/v1/orgs/${ORG}/entitlements`);
  });
});

describe("how an entitlement reads", () => {
  it("names every key the server sends today, and shows another by its key", () => {
    const provider = readFileSync(
      join(process.cwd(), "../../services/api-gateway/src/entitlements/provider.ts"),
      "utf8",
    );
    const features = /export const features = \[([^\]]*)\]/.exec(provider)![1]!;
    const keys = ["seats", ...[...features.matchAll(/"([a-z_]+)"/g)].map((m) => m[1])];
    expect(Object.keys(ENTITLEMENT_LABELS).sort()).toEqual([...keys].sort());
    expect(entitlementLabel({ key: "gpu_minutes" })).toBe("gpu_minutes");
  });

  it("keeps a measured zero apart from unknown and unavailable usage", () => {
    expect(
      describeUsage(item("projects", { used: 0, limit_kind: "limited", limit: 10 })).value,
    ).toBe("0 of 10 projects");
    const unknown = describeUsage(item("projects", { reading: "unknown", used: null }));
    expect(unknown.value).toBe("Unknown, not zero");
    expect(unknown.meter).toBeNull();
    const unavailable = describeUsage(item("projects", { reading: "unavailable", used: null }));
    expect(unavailable.value).toBe("Unavailable, not zero");
    expect(unavailable.state).toBe("unavailable");
  });

  it("keeps unlimited, not configured, unknown and not included apart", () => {
    expect(describeUsage(item("seats", { used: 3, limit_kind: "unlimited" })).note).toBe(
      "No limit on this plan.",
    );
    expect(describeUsage(item("seats", { used: 3 })).note).toBe(
      "No limit is set for this organization.",
    );
    expect(describeUsage(item("seats", { used: 3, limit_kind: "unknown" })).state).toBe("unknown");
    expect(describeUsage(item("cases", { limit_kind: "not_included" })).value).toBe("Not in plan");
  });

  it("says how far a count is over its limit", () => {
    const v = describeUsage(item("seats", { used: 27, limit_kind: "limited", limit: 25 }));
    expect(v.state).toBe("exceeded");
    expect(v.over).toBe(2);
    expect(v.value).toBe("27 of 25 seats, 2 over");
  });
});

describe("the live Usage panel", () => {
  let root: Root | null = null;
  let host: HTMLDivElement;
  beforeEach(() => {
    net.seen = [];
    host = document.createElement("div");
    document.body.append(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
  });
  async function render(m: Membership = membership()) {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            <LiveOrganizationProvider membership={m}>
              <LiveUsagePanel />
            </LiveOrganizationProvider>
          </SettingsNavProvider>
        </LiveSessionProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("opens with entitlement.read", () => {
    expect(liveSectionAccess("usage", membership())).toBe("open");
    expect(liveSectionAccess("usage", membership({ permissions: [] }))).toBe("no-access");
  });

  it("shows the server's allowances, and only those", async () => {
    net.route = () => json(200, PLAN);
    await render();
    expect(host.textContent).toContain("Applies to everyone in Team 1");
    expect(host.textContent).toContain("No metered limits reported.");
    expect(host.textContent).toContain("Seats");
    expect(host.textContent).toContain("3 of 25 seats");
    expect(host.textContent).toContain("0 projects");
    expect(host.textContent).toContain("No limit is set for this organization.");
    expect(host.textContent).toContain("Service identities");
    expect(host.textContent).toContain("Not in plan");
    expect(host.textContent).toContain("Planned");
    expect(host.querySelectorAll('[role="meter"]')).toHaveLength(0);
    expect(host.textContent).not.toMatch(/Sample|simulat|Preview|tokens|currency/i);
  });

  it("draws a meter for a metered count against its limit, and warns when it is over", async () => {
    net.route = () =>
      json(200, {
        ...PLAN,
        items: [
          item("seats", { used: 27, limit_kind: "limited", limit: 25 }),
          item("task_minutes", {
            unit: "minutes",
            period: "month",
            used: 40,
            limit_kind: "limited",
            limit: 100,
          }),
          item("model_tokens", {
            unit: "tokens",
            period: "month",
            reading: "unknown",
            used: null,
            limit_kind: "limited",
            limit: 100,
          }),
        ],
      });
    await render();
    expect(host.textContent).toContain("Seats over the plan limit");
    const meters = [...host.querySelectorAll('[role="meter"]')];
    expect(meters).toHaveLength(1);
    expect(meters[0]!.getAttribute("aria-valuetext")).toBe("40 of 100 minutes");
    expect(host.textContent).toContain("Unknown, not zero");
  });

  it("shows a failed read as a refusal, never as zero usage", async () => {
    net.route = () =>
      json(503, {
        type: "about:blank",
        title: "Unavailable",
        status: 503,
        code: "service.unavailable",
        retryable: true,
        correlation_id: "req_test",
      });
    await render();
    expect(host.textContent).not.toContain("Included in your plan");
    expect(host.textContent).not.toMatch(/\b0\b/);
    expect(host.textContent).toContain("Try again");
  });
});
