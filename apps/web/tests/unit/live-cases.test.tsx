import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => {
  const state = {
    route: ((): Response => {
      throw new Error("no route set");
    }) as (request: Request) => Response | Promise<Response>,
    seen: [] as Request[],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    state.seen.push(request.clone());
    return state.route(request);
  }) as typeof fetch;
  return state;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, back() {}, prefetch() {} }),
  usePathname: () => "/team-1/investigations",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import CasePageRoute from "@/app/(live)/[org]/investigations/[investigation]/page.live";
import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import { isCaseId, type Case, type CaseMember, type CaseSummary } from "@/api/cases";
import { appendCases, LiveCase, LiveCases } from "@/components/live/cases";
import { liveCrumbs } from "@/components/live/workspace/shell";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import {
  CASE_PURPOSES,
  CASE_REASON_MAX,
  CASE_ROLES,
  caseReason,
  caseReasonError,
  scopePeriod,
} from "@/lib/live-cases";
import { sameScreenSettingsLocation } from "@/lib/settings-sections";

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
const pageOf = (data: unknown[], next: string | null = null) =>
  json(200, { data, page: { next_cursor: next, has_more: next !== null } });

const ORG = id("org", 1);
const membership = (permissions: string[]): Membership => ({
  id: ORG,
  tenant_id: id("tnt", 1),
  slug: "team-1",
  name: "Team 1",
  status: "active",
  governance: "managed",
  revision: 1,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  role: "member",
  permissions,
  policy_version: "1",
  joined_at: "2026-12-02T10:00:00Z",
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
const summary = (n: number, over: Partial<CaseSummary> = {}): CaseSummary => ({
  id: id("case", n),
  title: `Case ${n}`,
  status: "open",
  purpose: "incident_investigation",
  revision: 1,
  role: "case_lead",
  permissions: ["case.member.read", "case.read", "case.scope.update", "case.update"],
  policy_version: "1",
  member_count: 2,
  scope_confirmed: true,
  created_by: { user_id: id("usr", 2), name: "Bo Example" },
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
  closed_at: null,
  ...over,
});
const whole = (over: Partial<Case> = {}): Case => ({
  ...summary(1),
  description: "Unexpected sign-ins on the build server.",
  scope: {
    revision: 1,
    status: "open",
    purpose: "incident_investigation",
    source_ids: ["src-build-1", "src-build-2"],
    ingested_from: "2026-12-01T00:00:00.000Z",
    ingested_until: null,
    evidence_ranges: null,
    reason: null,
    changed_by: { user_id: id("usr", 2), name: null },
    changed_at: "2026-12-20T10:00:00Z",
  },
  awaiting_handover: false,
  ...over,
});
const person = (n: number, over: Partial<CaseMember> = {}): CaseMember => ({
  user_id: id("usr", n),
  name: `Person ${n}`,
  email: `p${n}@example.test`,
  role: "case_investigator",
  granted_at: "2026-12-21T10:00:00Z",
  revision: 1,
  ...over,
});
const path = (r: Request) => new URL(r.url).pathname;
const query = (r: Request) => Object.fromEntries(new URL(r.url).searchParams);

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

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
async function show(ui: React.ReactNode, permissions = ["case.read"]) {
  root = createRoot(host);
  act(() =>
    root!.render(
      <LiveSessionProvider session={SESSION}>
        <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
          <LiveOrganizationProvider membership={membership(permissions)}>
            {ui}
          </LiveOrganizationProvider>
        </SettingsNavProvider>
      </LiveSessionProvider>,
    ),
  );
  await settle();
}
const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!found) throw new Error(`no button ${name}`);
  return found;
};
const click = async (name: string) => {
  act(() => button(name).click());
  await settle();
};
const type = (el: HTMLTextAreaElement | HTMLSelectElement, value: string) =>
  act(() => {
    const proto =
      el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });

describe("the words for cases", () => {
  const { schemas } = (
    JSON.parse(
      readFileSync(
        join(process.cwd(), "../../packages/contracts/openapi/control-plane.v1.json"),
        "utf8",
      ),
    ) as {
      components: {
        schemas: Record<
          "CaseSummary" | "CaseMember" | "CaseDecision",
          { properties: Record<string, { enum: string[]; pattern: string; maxLength: number }> }
        >;
      };
    }
  ).components;
  const reasonRule = schemas.CaseDecision.properties.reason!;
  it("name every purpose and case role of the contract", () => {
    expect(Object.keys(CASE_PURPOSES).sort()).toEqual(
      [...schemas.CaseSummary.properties.purpose!.enum].sort(),
    );
    expect(Object.keys(CASE_ROLES).sort()).toEqual(
      [...schemas.CaseMember.properties.role!.enum].sort(),
    );
    expect(CASE_REASON_MAX).toBe(reasonRule.maxLength);
  });

  it("send a reason as one line, and refuse one the contract would", () => {
    const pattern = new RegExp(reasonRule.pattern);
    expect(caseReason("  New\nsign-ins\tseen ")).toBe("New sign-ins seen");
    expect(pattern.test(caseReason("  New\nsign-ins\tseen "))).toBe(true);
    expect(caseReasonError("New\nsign-ins")).toBeNull();
    expect(caseReasonError(" \n ")).toBe("Give a reason.");
    expect(caseReasonError("x".repeat(CASE_REASON_MAX + 1))).toMatch(/at most 512/);
    expect(caseReasonError("a\u202eb")).toMatch(/can’t be shown/);
    expect(pattern.test("a\u202eb")).toBe(false);
  });

  it("say a scope's period with its open ends", () => {
    const from = "2026-12-01T00:00:00.000Z";
    const until = "2026-12-09T13:30:00.000Z";
    expect(scopePeriod({ ingested_from: from, ingested_until: until })).toBe(
      "From 2026-12-01 00:00 UTC until 2026-12-09 13:30 UTC",
    );
    expect(scopePeriod({ ingested_from: from, ingested_until: null })).toMatch(/with no end$/);
    expect(scopePeriod({ ingested_from: null, ingested_until: until })).toMatch(/with no start$/);
    expect(scopePeriod({ ingested_from: null, ingested_until: null })).toBe("No limit in time");
  });
});

describe("the list of cases", () => {
  it("lists the open cases first, each with the person's own role in it", async () => {
    net.route = () => pageOf([summary(1), summary(2, { role: null, member_count: 1 })]);
    await show(<LiveCases />);
    expect(path(net.seen[0]!)).toBe(`/api/v1/orgs/${ORG}/cases`);
    expect(query(net.seen[0]!)).toEqual({ limit: "25", status: "open" });
    const rows = [...host.querySelectorAll("li")].map((r) => r.textContent);
    expect(rows[0]).toMatch(/Case 1.*Incident investigation.*you: Lead.*2 people/);
    expect(rows[1]).toMatch(/you have no role in it.*1 person/);
    expect(host.querySelector("li a")?.getAttribute("href")).toBe(
      `/team-1/investigations/${id("case", 1)}`,
    );
  });

  it("asks the server for another status, and offers every status when nothing matches", async () => {
    net.route = () => pageOf([]);
    await show(<LiveCases />);
    expect(host.textContent).toContain("Nothing matches these filters.");
    expect(host.textContent).not.toContain("No cases");
    await click("Clear filters");
    expect(query(net.seen[1]!)).toEqual({ limit: "25" });
    expect(host.textContent).toContain("No cases");
    type(host.querySelector("select")!, "closed");
    await settle();
    expect(query(net.seen[2]!)).toEqual({ limit: "25", status: "closed" });
  });

  it("reads on from the cursor and repeats no case", async () => {
    net.route = (r) =>
      query(r).cursor ? pageOf([summary(2), summary(3)]) : pageOf([summary(1), summary(2)], "c2");
    await show(<LiveCases />);
    await click("Show more");
    expect(query(net.seen[1]!).cursor).toBe("c2");
    expect(host.querySelectorAll("li")).toHaveLength(3);
    expect(appendCases([summary(1)], [summary(1), summary(4)]).map((c) => c.title)).toEqual([
      "Case 1",
      "Case 4",
    ]);
  });

  it("shows a failed read as failed, never as no cases", async () => {
    net.route = () => problem(503, "service.unavailable");
    await show(<LiveCases />);
    expect(host.textContent).toContain("AgentForge is unavailable for a moment");
    expect(host.textContent).not.toMatch(/No cases|Nothing matches/);
  });

  it("reads nothing for somebody who may read no case", async () => {
    await show(<LiveCases />, ["member.read"]);
    expect(host.textContent).toContain("You are not in a case");
    expect(net.seen).toHaveLength(0);
  });
});

describe("one case", () => {
  const serve = (value: Case, members: () => Response = () => pageOf([person(2)])) => {
    net.route = (r) => (path(r).endsWith("/members") ? members() : json(200, value));
  };

  it("shows its scope and its people, and asks for no evidence", async () => {
    serve(whole());
    await show(<LiveCase caseId={id("case", 1)} />);
    expect(host.querySelector("h1")?.textContent).toBe("Case 1");
    expect(host.textContent).toContain("src-build-1, src-build-2");
    expect(host.textContent).toContain("From 2026-12-01 00:00 UTC, with no end");
    expect(host.textContent).toContain("someone with no name on record");
    expect(host.textContent).toMatch(/Person 2.*Investigator/);
    expect(host.textContent).toContain("This doesn’t mean there is none.");
    expect(net.seen.map(path)).toEqual([
      `/api/v1/orgs/${ORG}/cases/${id("case", 1)}`,
      `/api/v1/orgs/${ORG}/cases/${id("case", 1)}/members`,
    ]);
  });

  it("says when the scope is not confirmed", async () => {
    serve(whole({ scope_confirmed: false }));
    await show(<LiveCase caseId={id("case", 1)} />);
    expect(host.textContent).toContain("The scope isn’t confirmed yet");
  });

  it("leaves the people out when the case's permissions do", async () => {
    serve(whole({ permissions: ["case.read"] }));
    await show(<LiveCase caseId={id("case", 1)} />);
    expect(host.textContent).not.toContain("People");
    expect(net.seen).toHaveLength(1);
  });

  it("shows people that couldn't be read as a failure, not as nobody", async () => {
    serve(whole(), () => problem(503, "service.unavailable"));
    await show(<LiveCase caseId={id("case", 1)} />);
    expect(host.textContent).toContain("AgentForge is unavailable for a moment");
    expect(host.textContent).not.toContain("Nobody has been added yet");
  });

  it("answers the same for a missing case and one the person may not read", async () => {
    net.route = () => problem(404, "resource.not_found");
    await show(<LiveCase caseId={id("case", 9)} />);
    expect(host.querySelector("h1")?.textContent).toBe("Case not found");
    expect(host.textContent).toContain("that you can read");
  });

  it("opens only at an address a case can have", async () => {
    expect(isCaseId(id("case", 1))).toBe(true);
    for (const bad of ["inv-4", "case_1", id("usr", 1), `${id("case", 1)}x`]) {
      expect(isCaseId(bad)).toBe(false);
      await expect(
        CasePageRoute({ params: Promise.resolve({ investigation: bad }) }),
      ).rejects.toThrow("NOT_FOUND");
    }
  });

  it("is under Investigations in the breadcrumb", () => {
    expect(liveCrumbs("/investigations", "/team-1", null)).toEqual([{ label: "Investigations" }]);
    expect(liveCrumbs(`/investigations/${id("case", 1)}`, "/team-1", null)).toEqual([
      { label: "Investigations", href: "/team-1/investigations" },
      { label: "Case" },
    ]);
  });
});

describe("reopening a case", () => {
  const closed = whole({
    status: "closed",
    closed_at: "2026-12-22T10:00:00Z",
    permissions: ["case.member.read", "case.read", "case.scope.update"],
  });
  const reopenPath = `/api/v1/orgs/${ORG}/cases/${id("case", 1)}/reopen`;
  const posts = () => net.seen.filter((r) => path(r) === reopenPath);
  const reason = () => document.getElementById("reopen-reason") as HTMLTextAreaElement;

  /** Answers reads with `value()` and the reopening with `answer()`. */
  function serve(answer: () => Response, value: () => Case = () => closed) {
    net.route = (r) =>
      path(r) === reopenPath
        ? answer()
        : path(r).endsWith("/members")
          ? pageOf([])
          : path(r).endsWith("/auth/session")
            ? json(200, SESSION)
            : json(200, value());
  }

  it("is offered only when the case's permissions allow it", async () => {
    serve(
      () => json(200, whole()),
      () => ({ ...closed, permissions: ["case.read"] }),
    );
    await show(<LiveCase caseId={id("case", 1)} />);
    expect(host.textContent).toContain("This case is closed");
    expect(host.textContent).toContain("No evidence can be read, verified or exported");
    expect([...document.querySelectorAll("button")].map((b) => b.textContent)).not.toContain(
      "Reopen case…",
    );
  });

  it("needs a reason, sends it once with its key, and reads the case again", async () => {
    let now = closed;
    serve(
      () => {
        now = whole({ scope_confirmed: false });
        return json(200, now);
      },
      () => now,
    );
    await show(<LiveCase caseId={id("case", 1)} />);
    await click("Reopen case…");
    await click("Reopen case");
    expect(document.body.textContent).toContain("Give a reason.");
    expect(posts()).toHaveLength(0);
    type(reason(), "New sign-ins\nseen");
    await click("Reopen case");
    expect(posts()).toHaveLength(1);
    expect(await posts()[0]!.json()).toEqual({ reason: "New sign-ins seen" });
    expect(posts()[0]!.headers.get("Idempotency-Key")).toMatch(/^[!-~]{16,128}$/);
    expect(host.textContent).not.toContain("This case is closed");
    expect(host.textContent).toContain("The scope isn’t confirmed yet");
  });

  it("asks for the second factor, and sends the same request again with the same key", async () => {
    serve(() => problem(401, "auth.step_up_required"));
    await show(<LiveCase caseId={id("case", 1)} />);
    await click("Reopen case…");
    type(reason(), "New sign-ins");
    await click("Reopen case");
    expect(document.body.textContent).toContain("Confirm with a second factor");
    await click("Reopen case");
    type(reason(), "Another reason");
    await click("Reopen case");
    const keys = posts().map((r) => r.headers.get("Idempotency-Key"));
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(host.textContent).toContain("This case is closed");
  });

  it("says when the plan has no room, with the plan's limits for those who may read them", async () => {
    serve(() => problem(403, "entitlement.limit_reached"));
    await show(<LiveCase caseId={id("case", 1)} />, ["case.read", "entitlement.read"]);
    await click("Reopen case…");
    type(reason(), "New sign-ins");
    await click("Reopen case");
    expect(document.body.textContent).toContain("Your plan has no room for another case");
    expect(button("See plan limits")).toBeTruthy();
    expect(host.textContent).toContain("This case is closed");
  });
});
