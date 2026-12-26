import { readdirSync, readFileSync, statSync } from "node:fs";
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
  usePathname: () => "/team-1/activity",
  useSearchParams: () => new URLSearchParams(),
}));

import type { Membership } from "@/api/account";
import { listAuditEvents, verifyAuditEvents, type AuditEvent } from "@/api/audit";
import type { Session } from "@/api/auth";
import { createApiClient } from "@/api/client";
import {
  appendAuditEvents,
  LiveActivity,
  VERIFY_CALLS_PER_CLICK,
} from "@/components/live/activity";
import { liveCrumbs } from "@/components/live/workspace/shell";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import {
  AUDIT_READER_ROLES,
  AUDIT_TYPES,
  auditActionText,
  auditActorName,
  auditDetails,
} from "@/lib/live-audit";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";

const ORIGIN = "http://localhost:3200";
const id = (prefix: string, n: number) => `${prefix}_0${String(n).padStart(25, "a")}`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" },
  });
const problem = (status: number, code: string, extra: object = {}) =>
  json(status, {
    type: "about:blank",
    title: code,
    status,
    code,
    retryable: status >= 500,
    correlation_id: "req_test",
    ...extra,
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
  role: "auditor",
  permissions: ["audit.read", "member.read"],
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
const hash = (c: string) => `sha256:${c.repeat(64)}`;
const entry = (n: number, over: Partial<AuditEvent> = {}): AuditEvent => ({
  sequence: String(n),
  occurred_at: "2026-12-24T09:00:00Z",
  action: "team.created",
  outcome: "allowed",
  actor: { type: "user", id: id("usr", 1), name: "Ada Example" },
  client_id: null,
  session_ref: null,
  target: { type: "team", id: id("team", n) },
  details: { name: "Platform" },
  reason_code: null,
  policy_version: "1",
  decision_id: `dec_${n}`,
  correlation_id: `req_${n}`,
  entry_hash: hash("a"),
  previous_hash: n === 1 ? null : hash("b"),
  ...over,
});
const pageOf = (data: AuditEvent[], next: string | null = null) =>
  json(200, { data, page: { next_cursor: next, has_more: next !== null } });
const path = (r: Request) => new URL(r.url).pathname;
const query = (r: Request) => Object.fromEntries(new URL(r.url).searchParams);

describe("the audit API", () => {
  beforeEach(() => {
    net.seen = [];
  });

  it("lists entries with the contract's filters and cursor", async () => {
    net.route = () => pageOf([entry(2), entry(1)], "cur_2");
    const client = createApiClient({ baseUrl: ORIGIN });
    const first = await listAuditEvents(client, ORG, { action: "team", outcome: "denied" });
    expect(first.ok && first.data.nextCursor).toBe("cur_2");
    expect(path(net.seen[0]!)).toBe(`/api/v1/orgs/${ORG}/audit-events`);
    expect(query(net.seen[0]!)).toEqual({ limit: "25", action: "team", outcome: "denied" });
    await listAuditEvents(client, ORG, { action: null, outcome: null }, "cur_2");
    expect(query(net.seen[1]!)).toEqual({ limit: "25", cursor: "cur_2" });
  });

  it("checks the chain from the start, or on from an entry already checked", async () => {
    net.route = () =>
      json(200, {
        valid: true,
        checked: 0,
        last: null,
        first_invalid_sequence: null,
        complete: true,
        head: null,
      });
    const client = createApiClient({ baseUrl: ORIGIN });
    await verifyAuditEvents(client, ORG, null);
    expect(path(net.seen[0]!)).toBe(`/api/v1/orgs/${ORG}/audit-events/verification`);
    expect(query(net.seen[0]!)).toEqual({});
    await verifyAuditEvents(client, ORG, { sequence: "1000", entry_hash: hash("c") });
    expect(query(net.seen[1]!)).toEqual({ after: "1000", after_hash: hash("c") });
  });
});

/** Every file under a directory, recursively. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("how an entry reads", () => {
  it("labels only names the server writes, and shows another as it is", () => {
    const server = sources(join(process.cwd(), "../../services/api-gateway/src"))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    const labelled = [
      ...readFileSync(join(process.cwd(), "src/lib/live-audit.ts"), "utf8").matchAll(
        /^ {2}"([a-z_]+\.[a-z_.]+)": "/gm,
      ),
    ].map((m) => m[1]!);
    expect(labelled.length).toBeGreaterThan(20);
    // The server names a member who leaves or is removed as "member." + reason.
    expect(server).toContain('"member." + reason');
    for (const name of labelled) {
      const composed = name === "member.left" || name === "member.removed";
      expect(composed || server.includes(`"${name}"`), name).toBe(true);
    }
    expect(auditActionText("evidence.accessed")).toBeNull();
  });

  it("filters by the parts before a dot that the server writes", () => {
    for (const t of AUDIT_TYPES.filter((t) => t.value !== "all"))
      expect(t.value, t.label).toMatch(/^[a-z_]+$/);
    expect(AUDIT_TYPES.map((t) => t.value)).not.toContain("task");
  });

  it("names the roles that may read the trail as the permission matrix does", () => {
    const matrix = JSON.parse(
      readFileSync(
        join(process.cwd(), "../../packages/contracts/authz/permission-matrix.v1.json"),
        "utf8",
      ),
    ) as { actions: Record<string, { allow: string[] }> };
    expect([...AUDIT_READER_ROLES].sort()).toEqual([...matrix.actions["audit.read"]!.allow].sort());
  });

  it("says who acted without filling in a missing name", () => {
    expect(auditActorName({ type: "user", id: "x", name: "Ada" })).toBe("Ada");
    expect(auditActorName({ type: "platform", id: "x", name: null })).toBe("AgentForge staff");
    expect(auditActorName({ type: "service", id: "x", name: null })).toBe("An API key");
    expect(auditActorName({ type: "user", id: "x", name: null })).toBe(
      "A person with no name on record",
    );
    expect(auditActorName({ type: null, id: "x", name: null })).toBe("Unknown");
  });

  it("shows plain detail values and names the rest instead of unpacking them", () => {
    expect(
      auditDetails({ name: "Ops", count: 2, on: true, none: null, roles: ["a", "b"], deep: {} }),
    ).toEqual([
      { key: "name", value: "Ops" },
      { key: "count", value: "2" },
      { key: "on", value: "true" },
      { key: "none", value: "none" },
      { key: "roles", value: "a, b" },
      { key: "deep", value: "(more than one value)" },
    ]);
  });

  it("does not repeat an entry when a later page overlaps", () => {
    const rows = appendAuditEvents([entry(3), entry(2)], [entry(2), entry(1)]);
    expect(rows.map((r) => r.sequence)).toEqual(["3", "2", "1"]);
  });

  it("puts the page in the breadcrumb", () => {
    expect(liveCrumbs("/activity", "/team-1", null)).toEqual([{ label: "Recent activity" }]);
  });
});

describe("the live Recent activity page", () => {
  let host: HTMLDivElement;
  let root: Root | null = null;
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
  const settle = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  };
  async function render(m: Membership = membership()) {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <LiveSessionProvider session={SESSION}>
          <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
            <LiveOrganizationProvider membership={m}>
              <LiveActivity />
            </LiveOrganizationProvider>
          </SettingsNavProvider>
        </LiveSessionProvider>,
      );
    });
    await settle();
  }
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  const click = async (b: HTMLButtonElement | undefined) => {
    expect(b, "button").toBeTruthy();
    await act(async () => b!.click());
    await settle();
  };
  const choose = async (label: string, value: string) => {
    const field = [...host.querySelectorAll("label")].find((l) => l.textContent === label)!;
    const select = host.querySelector<HTMLSelectElement>(`#${CSS.escape(field.htmlFor)}`)!;
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
  };
  const lists = () => net.seen.filter((r) => path(r) === `/api/v1/orgs/${ORG}/audit-events`);
  const checks = () => net.seen.filter((r) => path(r).endsWith("/audit-events/verification"));

  it("lists the trail newest first, allowed and refused, with what each entry records", async () => {
    net.route = () =>
      pageOf([
        entry(3, {
          action: "member.manage",
          outcome: "denied",
          reason_code: "policy.denied",
          actor: { type: "user", id: id("usr", 2), name: "Grace Example" },
        }),
        entry(2, { action: "setting.changed", details: { key: "invitation.expiry" } }),
        entry(1, {
          action: "evidence.accessed",
          actor: { type: "platform", id: "stf_1", name: null },
        }),
      ]);
    await render();
    const text = host.textContent ?? "";
    expect(text).toContain("Grace Example was refused member.manage");
    expect(text).toContain("reason policy.denied");
    expect(text).toContain("Ada Example changed a setting");
    expect(text).toContain("AgentForge staff evidence.accessed");
    expect(text).toContain("3 entries");
    expect(host.querySelectorAll("li.list-row")).toHaveLength(3);
    expect(text).toContain("Details of entry 2");
    expect(text).toContain("invitation.expiry");
    expect(host.querySelectorAll("a")).toHaveLength(0);
    expect(text).not.toMatch(/Sample|simulat|Preview|Northwind|fixture|synthetic/i);
  });

  it("sends the type and outcome filters to the API, and offers to clear them", async () => {
    net.route = () => pageOf([]);
    await render();
    expect(host.textContent).toContain("Nothing is recorded yet.");
    await choose("Type", "team");
    await choose("Outcome", "denied");
    expect(query(lists().at(-1)!)).toEqual({ limit: "25", action: "team", outcome: "denied" });
    expect(host.textContent).toContain("Nothing matches these filters.");
    await click(button("Clear filters"));
    expect(query(lists().at(-1)!)).toEqual({ limit: "25" });
  });

  it("reads older entries with the cursor, without repeating any", async () => {
    let n = 0;
    net.route = () =>
      n++ === 0 ? pageOf([entry(3), entry(2)], "cur_2") : pageOf([entry(2), entry(1)]);
    await render();
    expect(host.textContent).toContain("The latest 2 entries");
    await click(button("Show older entries"));
    expect(query(lists().at(-1)!).cursor).toBe("cur_2");
    expect(host.querySelectorAll("li.list-row")).toHaveLength(3);
    expect(button("Show older entries")).toBeUndefined();
  });

  it("shows a failed read as a refusal, never as an empty trail", async () => {
    net.route = () => problem(503, "service.unavailable");
    await render();
    expect(host.textContent).not.toContain("Nothing is recorded yet.");
    expect(host.textContent).toContain("Try again");
  });

  it("reads nothing for a role without audit.read, and names the roles that have it", async () => {
    net.route = () => pageOf([]);
    await render(membership({ role: "member", permissions: ["member.read"] }));
    expect(net.seen).toHaveLength(0);
    expect(host.textContent).toContain("Not available for your role");
    expect(host.textContent).toContain(
      "Owners, admins, security admins and auditors can read the audit trail.",
    );
    expect(button("Check the chain")).toBeUndefined();
  });

  it("checks the chain on from each answer's last entry, and shows the head to note", async () => {
    let call = 0;
    net.route = (r) => {
      if (!path(r).endsWith("/verification")) return pageOf([entry(1)]);
      call++;
      return call === 1
        ? json(200, {
            valid: true,
            checked: 1000,
            last: { sequence: "1000", entry_hash: hash("c") },
            first_invalid_sequence: null,
            complete: false,
            head: null,
          })
        : json(200, {
            valid: true,
            checked: 5,
            last: { sequence: "1005", entry_hash: hash("d") },
            first_invalid_sequence: null,
            complete: true,
            head: { sequence: "1005", entry_hash: hash("d") },
          });
    };
    await render();
    await click(button("Check the chain"));
    expect(checks()).toHaveLength(2);
    expect(query(checks()[0]!)).toEqual({});
    expect(query(checks()[1]!)).toEqual({ after: "1000", after_hash: hash("c") });
    expect(host.textContent).toContain(
      "The chain is consistent: 1,005 entries checked, on the server.",
    );
    expect(host.textContent).toContain(hash("d"));
    expect(button("Check again")).toBeTruthy();
  });

  it("says where the chain breaks", async () => {
    net.route = (r) =>
      path(r).endsWith("/verification")
        ? json(200, {
            valid: false,
            checked: 41,
            last: { sequence: "41", entry_hash: hash("e") },
            first_invalid_sequence: "42",
            complete: false,
            head: null,
          })
        : pageOf([entry(1)]);
    await render();
    await click(button("Check the chain"));
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("The chain is not consistent");
    expect(alert?.textContent).toContain("The chain breaks at entry 42, after 41 entries checked.");
    expect(button("Go on checking")).toBeUndefined();
  });

  it("stops one click at its limit and offers to go on from there", async () => {
    let seq = 0;
    net.route = (r) => {
      if (!path(r).endsWith("/verification")) return pageOf([entry(1)]);
      seq += 1000;
      return json(200, {
        valid: true,
        checked: 1000,
        last: { sequence: String(seq), entry_hash: hash("f") },
        first_invalid_sequence: null,
        complete: false,
        head: null,
      });
    };
    await render();
    await click(button("Check the chain"));
    expect(checks()).toHaveLength(VERIFY_CALLS_PER_CLICK);
    expect(host.textContent).toContain(
      "Consistent so far: 10,000 entries checked, up to entry 10000.",
    );
    await click(button("Go on checking"));
    expect(checks()).toHaveLength(2 * VERIFY_CALLS_PER_CLICK);
    expect(query(checks()[VERIFY_CALLS_PER_CLICK]!)).toEqual({
      after: "10000",
      after_hash: hash("f"),
    });
    expect(host.textContent).toContain("20,000 entries checked");
  });

  it("shows a refused check as the API's refusal", async () => {
    net.route = (r) =>
      path(r).endsWith("/verification") ? problem(403, "policy.denied") : pageOf([entry(1)]);
    await render();
    await click(button("Check the chain"));
    expect(host.textContent).not.toContain("The chain is consistent");
  });

  const typeInto = async (id: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("says what a consistent chain shows, and that a replaced trail shows only against a noted head", async () => {
    net.route = () => pageOf([entry(1)]);
    await render();
    expect([...host.querySelectorAll("h2")].map((h) => h.textContent)).toContain(
      "Is the chain consistent?",
    );
    expect(host.textContent).toContain(
      "A consistent chain shows that no entry was changed without changing every later one.",
    );
    expect(host.textContent).toContain(
      "Whether the trail as a whole was replaced can be seen only against a head you noted earlier",
    );
    expect(host.textContent).not.toMatch(/trail is whole/i);
  });

  it("checks from a noted head, sent as after and after_hash, held to the contract before sending", async () => {
    net.route = (r) =>
      path(r).endsWith("/verification")
        ? json(200, {
            valid: true,
            checked: 3,
            last: { sequence: "45", entry_hash: hash("b") },
            first_invalid_sequence: null,
            complete: true,
            head: { sequence: "45", entry_hash: hash("b") },
          })
        : pageOf([entry(1)]);
    await render();
    await typeInto("trail-noted-sequence", "042");
    await typeInto("trail-noted-hash", "sha256:ABC");
    await click(button("Check from this head"));
    expect(checks()).toHaveLength(0);
    expect(host.textContent).toContain("Enter the entry's number");
    expect(host.textContent).toContain("Enter the hash as shown");

    await typeInto("trail-noted-sequence", " 42 ");
    await typeInto("trail-noted-hash", hash("a"));
    await click(button("Check from this head"));
    expect(checks()).toHaveLength(1);
    expect(query(checks()[0]!)).toEqual({ after: "42", after_hash: hash("a") });
    expect(host.textContent).toContain(
      "The head you noted is still in the trail with the same hash, and the 3 entries after it follow from it, checked on the server.",
    );
    expect(host.textContent).toContain(
      "With a consistent check from the oldest entry, this shows the trail up to that head was not replaced since you noted it.",
    );
  });

  it("says no entry was added after a noted head that is still the newest", async () => {
    net.route = (r) =>
      path(r).endsWith("/verification")
        ? json(200, {
            valid: true,
            checked: 0,
            last: { sequence: "42", entry_hash: hash("a") },
            first_invalid_sequence: null,
            complete: true,
            head: { sequence: "42", entry_hash: hash("a") },
          })
        : pageOf([entry(1)]);
    await render();
    await typeInto("trail-noted-sequence", "42");
    await typeInto("trail-noted-hash", hash("a"));
    await click(button("Check from this head"));
    expect(host.textContent).toContain(
      "The head you noted is still in the trail with the same hash, and no entry was added after it.",
    );
    expect(host.textContent).not.toContain("0 entries");
  });

  it("says a noted head is not in the trail when the server refuses it at its own number", async () => {
    // The server's answer for a head that is gone or has another hash: invalid at that entry.
    net.route = (r) =>
      path(r).endsWith("/verification")
        ? json(200, {
            valid: false,
            checked: 0,
            last: null,
            first_invalid_sequence: "42",
            complete: false,
            head: { sequence: "60", entry_hash: hash("c") },
          })
        : pageOf([entry(1)]);
    await render();
    await typeInto("trail-noted-sequence", "42");
    await typeInto("trail-noted-hash", hash("a"));
    await click(button("Check from this head"));
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("The head you noted is not in the trail");
    expect(alert?.textContent).toContain("Entry 42 is gone or no longer has the hash you noted.");
    expect(host.textContent).not.toContain("The chain is consistent");
  });
});
