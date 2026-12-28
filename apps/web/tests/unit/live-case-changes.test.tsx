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
    pushed: [] as string[],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    state.seen.push(request.clone());
    return state.route(request);
  }) as typeof fetch;
  return state;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (to: string) => void net.pushed.push(to),
    replace() {},
    back() {},
    prefetch() {},
  }),
  usePathname: () => "/team-1/investigations",
  useSearchParams: () => new URLSearchParams(),
}));

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import type { Case, CaseMember, CaseScope } from "@/api/cases";
import { GIVEN_ROLES } from "@/components/live/case-people";
import { LiveCase, LiveCases } from "@/components/live/cases";
import { CASE_DESCRIPTION_MAX, CASE_TITLE_MAX, LiveNewCase } from "@/components/live/new-case";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { liveCrumbs } from "@/components/live/workspace/shell";
import { SettingsNavProvider } from "@/components/settings/settings-context";
import {
  CASE_SOURCES_MAX,
  EMPTY_SCOPE,
  rebaseScope,
  scopeChanged,
  scopeDraft,
  scopeTerms,
  sourceIds,
  validateScope,
} from "@/lib/case-scope";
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
const pageOf = (data: unknown[]) =>
  json(200, { data, page: { next_cursor: null, has_more: false } });

const ORG = id("org", 1);
const CASE = id("case", 1);
const BASE = `/api/v1/orgs/${ORG}/cases`;
const membership = (permissions: string[], governance: "managed" | "personal" = "managed") =>
  ({
    id: ORG,
    tenant_id: id("tnt", 1),
    slug: "team-1",
    name: "Team 1",
    status: "active",
    governance,
    revision: 1,
    created_at: "2026-12-02T10:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    role: "member",
    permissions,
    policy_version: "1",
    joined_at: "2026-12-02T10:00:00Z",
  }) as Membership;
const session = (second_factor_at: string | null = null) =>
  ({
    user: {
      id: id("usr", 1),
      name: "Ada Example",
      display_name: null,
      email: "ada@example.test",
      email_verified: true,
    },
    csrf_token: "tok_test",
    signed_in_at: "2026-12-24T07:00:00Z",
    second_factor_at,
    expires_at: null,
    idle_timeout_seconds: null,
  }) as Session;
const LEAD = [
  "case.member.manage",
  "case.member.read",
  "case.read",
  "case.scope.update",
  "case.update",
];
const scope = (over: Partial<CaseScope> = {}): CaseScope => ({
  revision: 3,
  status: "open",
  purpose: "incident_investigation",
  source_ids: ["src-build-1", "src-build-2"],
  ingested_from: "2026-12-01T08:30:12.345Z",
  ingested_until: null,
  evidence_ranges: null,
  reason: null,
  changed_by: { user_id: id("usr", 2), name: "Bo Example" },
  changed_at: "2026-12-20T10:00:00Z",
  ...over,
});
const whole = (over: Partial<Case> = {}): Case => ({
  id: CASE,
  title: "Odd sign-ins",
  description: "",
  status: "open",
  purpose: "incident_investigation",
  revision: 1,
  role: "case_lead",
  permissions: LEAD,
  policy_version: "1",
  member_count: 2,
  scope_confirmed: true,
  created_by: { user_id: id("usr", 2), name: "Bo Example" },
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
  closed_at: null,
  scope: scope(),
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
const sent = (method: string, at?: string) =>
  net.seen.filter((r) => r.method === method && (!at || path(r) === at));

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  net.seen = [];
  net.pushed = [];
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
async function show(
  ui: React.ReactNode,
  as: Membership = membership(["case.read"]),
  signedIn: Session = session(),
) {
  root = createRoot(host);
  act(() =>
    root!.render(
      <LiveSessionProvider session={signedIn}>
        <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
          <LiveOrganizationProvider membership={as}>{ui}</LiveOrganizationProvider>
        </SettingsNavProvider>
      </LiveSessionProvider>,
    ),
  );
  await settle();
}
const names = () => [...document.querySelectorAll("button")].map((b) => b.textContent);
/** Closed dialogs are in the document too, so a name that is there twice needs its question. */
const click = async (name: string, question?: string) => {
  const within = question
    ? [...document.querySelectorAll('[role="group"]')].find(
        (g) => g.getAttribute("aria-label") === question,
      )
    : document;
  if (!within) throw new Error(`no question ${question}`);
  const found = [...within.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!found) throw new Error(`no button ${name}`);
  act(() => found.click());
  await settle();
};
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const field = (name: string) => document.getElementById(name) as Field;
const fill = async (el: Field, value: string) => {
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
  await settle();
};
/** The error a field shows, by what the field itself points at. */
const errorOf = (name: string) =>
  field(name).getAttribute("aria-invalid") === "true"
    ? (field(name).getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((x) => document.getElementById(x)?.textContent ?? "")
        .join(" ")
    : "";

describe("a scope as it is typed", () => {
  const contract = (
    JSON.parse(
      readFileSync(
        join(process.cwd(), "../../packages/contracts/openapi/control-plane.v1.json"),
        "utf8",
      ),
    ) as { components: { schemas: Record<string, { properties: Record<string, unknown> }> } }
  ).components.schemas;
  const rule = (schema: string, name: string) =>
    contract[schema]!.properties[name] as {
      maxItems: number;
      maxLength: number;
      items: { pattern: string };
      enum: string[];
      anyOf: { pattern?: string }[];
    };
  const draft = { ...EMPTY_SCOPE, purpose: "exercise" as const, sources: "a-1" };

  it("has the contract's limits", () => {
    expect(CASE_SOURCES_MAX).toBe(rule("CaseScopeInput", "source_ids").maxItems);
    expect(CASE_TITLE_MAX).toBe(rule("CreateCase", "title").maxLength);
    expect(CASE_DESCRIPTION_MAX).toBe(rule("CreateCase", "description").maxLength);
    expect(Object.keys(GIVEN_ROLES).sort()).toEqual([...rule("SetCaseMember", "role").enum].sort());
  });

  it("takes sources one per line, each once, and refuses what the contract would", () => {
    expect(sourceIds(" a-1\nb:2, a-1\n\n")).toEqual(["a-1", "b:2"]);
    const pattern = new RegExp(rule("CaseScopeInput", "source_ids").items.pattern);
    for (const s of ["a-1", "x".repeat(128), "x".repeat(129), "é", "a/b"])
      expect(validateScope({ ...draft, sources: s }).sources === undefined, s).toBe(
        pattern.test(s),
      );
    expect(validateScope({ ...draft, sources: " \n" }).sources).toBeDefined();
    const many = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`).join("\n");
    expect(validateScope({ ...draft, sources: many(100) })).toEqual({});
    expect(validateScope({ ...draft, sources: many(101) }).sources).toContain("There are 101");
  });

  it("sends its times in UTC, and refuses an end that isn't after the start", () => {
    const from = "2026-12-01T00:00";
    const terms = scopeTerms({ ...draft, from });
    expect(terms).toEqual({
      purpose: "exercise",
      source_ids: ["a-1"],
      ingested_from: "2026-12-01T00:00:00Z",
      ingested_until: null,
    });
    expect(terms.ingested_from).toMatch(
      new RegExp(rule("CaseScopeInput", "ingested_from").anyOf.find((x) => x.pattern)!.pattern!),
    );
    expect(validateScope({ ...draft, from, until: from }).until).toBeDefined();
    expect(validateScope({ ...draft, from, until: "2026-12-01T00:01" })).toEqual({});
  });

  it("gives back what nobody changed exactly as it was read", () => {
    const ranges = [{ first_evidence_id: id("evd", 1), last_evidence_id: id("evd", 2) }];
    const before = scope({ evidence_ranges: ranges });
    const same = scopeDraft(before);
    expect(scopeChanged(same, before)).toBe(false);
    expect(scopeChanged({ ...same, sources: "src-build-2 src-build-1" }, before)).toBe(false);
    const terms = scopeTerms({ ...same, purpose: "legal_matter" }, before);
    expect(terms.ingested_from).toBe("2026-12-01T08:30:12.345Z");
    expect(terms.evidence_ranges).toEqual(ranges);
  });

  it("keeps only the person's own changes on top of a newer scope", () => {
    const before = scope();
    const after = scope({ purpose: "legal_matter", source_ids: ["src-new"], revision: 4 });
    const mine = { ...scopeDraft(before), sources: "src-mine" };
    expect(rebaseScope(mine, before, after)).toEqual({
      ...scopeDraft(after),
      sources: "src-mine",
    });
  });
});

describe("opening a case", () => {
  const OPENER = membership(["case.create"]);
  const type = async () => {
    await fill(field("case-title"), "Odd sign-ins");
    await fill(field("case-purpose"), "incident_investigation");
    await fill(field("case-sources"), "src-build-1");
  };

  it("is offered to those who may, and the page refuses the others", async () => {
    net.route = () => pageOf([]);
    await show(<LiveCases />, OPENER);
    expect(host.querySelector('a[href="/team-1/investigations/new"]')?.textContent).toContain(
      "New case",
    );
    act(() => root!.unmount());
    await show(<LiveCases />);
    expect(host.querySelector('a[href="/team-1/investigations/new"]')).toBeNull();
    act(() => root!.unmount());
    await show(<LiveNewCase />);
    expect(host.textContent).toContain("You can’t open cases with this role");
    expect(field("case-title")).toBeNull();
  });

  it("says what is missing and sends nothing", async () => {
    await show(<LiveNewCase />, OPENER);
    await click("Open case");
    expect(errorOf("case-title")).toContain("Enter a title.");
    expect(errorOf("case-purpose")).toContain("Choose a purpose.");
    expect(errorOf("case-sources")).toContain("Enter at least one evidence source.");
    expect(document.activeElement).toBe(field("case-title"));
    expect(net.seen).toHaveLength(0);
  });

  it("goes to the case for somebody who can read it", async () => {
    net.route = () => json(201, whole({ role: null }));
    await show(<LiveNewCase />, OPENER);
    await type();
    await click("Open case");
    const [request] = sent("POST", BASE);
    expect(await request!.json()).toEqual({
      title: "Odd sign-ins",
      scope: {
        purpose: "incident_investigation",
        source_ids: ["src-build-1"],
        ingested_from: null,
        ingested_until: null,
      },
    });
    expect(request!.headers.get("Idempotency-Key")).toMatch(/^[!-~]{16,128}$/);
    expect(net.pushed).toEqual([`/team-1/investigations/${CASE}`]);
  });

  it("tells an owner who can't read it that it is open and what comes next", async () => {
    net.route = () => json(201, whole({ role: null, permissions: [] }));
    await show(<LiveNewCase />, OPENER);
    await type();
    await click("Open case");
    expect(net.pushed).toEqual([]);
    expect(host.textContent).toContain("The case is open");
    expect(host.textContent).toContain("you aren’t in it");
    expect(host.textContent).toContain(CASE);
  });

  it("says when a case waits for a handover", async () => {
    net.route = () => json(201, whole({ role: null, permissions: [], awaiting_handover: true }));
    await show(<LiveNewCase />, OPENER);
    await type();
    await click("Open case");
    expect(host.textContent).toContain("The case is waiting");
    expect(host.textContent).toContain("closed to everybody until a handover is approved");
    expect(host.textContent).not.toContain("The case is open");
  });

  it("shows a refusal at its field, and a full plan as such", async () => {
    net.route = () =>
      problem(422, "request.validation_failed", {
        errors: [{ pointer: "/scope/ingested_from", code: "invalid" }],
      });
    await show(<LiveNewCase />, OPENER);
    await type();
    await click("Open case");
    expect(errorOf("case-from")).toContain("This start can’t be accepted.");
    net.route = () => problem(403, "entitlement.limit_reached");
    await click("Open case");
    expect(errorOf("case-from")).toBe("");
    expect(host.textContent).toContain("Your plan has no room for another case");
    const keys = sent("POST", BASE).map((r) => r.headers.get("Idempotency-Key"));
    expect(keys[1]).toBe(keys[0]);
  });

  it("is under Investigations in the breadcrumb", () => {
    expect(liveCrumbs("/investigations/new", "/team-1", null)).toEqual([
      { label: "Investigations", href: "/team-1/investigations" },
      { label: "New case" },
    ]);
  });
});

/** Answers the reads of one case; a change goes to `change`. */
function serve(
  change: (r: Request) => Response,
  value = () => whole(),
  people = () => [person(3)],
) {
  net.route = (r) => {
    if (r.method !== "GET") return change(r);
    if (path(r).endsWith("/auth/session")) return json(200, session());
    if (path(r) === `${BASE}/${CASE}/members`) return pageOf(people());
    if (path(r) === `/api/v1/orgs/${ORG}/members`)
      return pageOf([1, 3, 4].map((n) => ({ ...person(n), role: "member" })));
    return json(200, value());
  };
}

describe("closing a case", () => {
  it("is offered only when the case's permissions allow it, and not twice", async () => {
    serve(
      () => json(200, whole()),
      () => whole({ permissions: ["case.read"] }),
    );
    await show(<LiveCase caseId={CASE} />);
    expect(names()).not.toContain("Close case…");
    act(() => root!.unmount());
    serve(
      () => json(200, whole()),
      () => whole({ status: "closed", closed_at: "2026-12-22T10:00:00Z" }),
    );
    await show(<LiveCase caseId={CASE} />);
    expect(names()).not.toContain("Close case…");
    expect(names()).not.toContain("Change scope…");
  });

  it("needs a reason, and reads the case again", async () => {
    let now = whole();
    serve(
      () => json(200, (now = whole({ status: "closed", closed_at: "2026-12-22T10:00:00Z" }))),
      () => now,
    );
    await show(<LiveCase caseId={CASE} />);
    await click("Close case…");
    await click("Close case");
    expect(errorOf("close-reason")).toContain("Give a reason.");
    expect(sent("POST")).toHaveLength(0);
    await fill(field("close-reason"), "Explained");
    await click("Close case");
    const [request, second] = sent("POST", `${BASE}/${CASE}/close`);
    expect(second).toBeUndefined();
    expect(await request!.json()).toEqual({ reason: "Explained" });
    expect(request!.headers.get("Idempotency-Key")).toMatch(/^[!-~]{16,128}$/);
    expect(host.textContent).toContain("This case is closed");
  });
});

describe("changing a case's scope", () => {
  const AT = `${BASE}/${CASE}/scope`;
  const ranges = [{ first_evidence_id: id("evd", 1), last_evidence_id: id("evd", 2) }];

  it("is offered only when the case's permissions allow it", async () => {
    serve(
      () => json(200, scope()),
      () => whole({ permissions: ["case.read", "case.update"] }),
    );
    await show(<LiveCase caseId={CASE} />);
    expect(names()).not.toContain("Change scope…");
  });

  it("sends the whole scope with its revision, and keeps a limit to single records", async () => {
    serve(
      () => json(200, scope({ revision: 4 })),
      () => whole({ scope: scope({ evidence_ranges: ranges }) }),
    );
    await show(<LiveCase caseId={CASE} />);
    await click("Change scope…");
    expect(host.textContent).toContain("also limited to single records");
    await fill(field("case-sources"), "src-build-1");
    await click("Save scope");
    expect(errorOf("scope-reason")).toContain("Give a reason.");
    expect(sent("PUT")).toHaveLength(0);
    await fill(field("scope-reason"), "One server is enough");
    await click("Save scope");
    const [request] = sent("PUT", AT);
    expect(request!.headers.get("If-Match")).toBe('"3"');
    expect(await request!.json()).toEqual({
      purpose: "incident_investigation",
      source_ids: ["src-build-1"],
      ingested_from: "2026-12-01T08:30:12.345Z",
      ingested_until: null,
      evidence_ranges: ranges,
      reason: "One server is enough",
    });
    expect(names()).toContain("Change scope…");
  });

  it("after somebody else's change, reads it and saves against the newer revision", async () => {
    let now = whole();
    let refuse = true;
    serve(
      () => (refuse ? problem(412, "precondition.failed") : json(200, scope({ revision: 5 }))),
      () => now,
    );
    await show(<LiveCase caseId={CASE} />);
    await click("Change scope…");
    await fill(field("case-sources"), "src-mine");
    await fill(field("scope-reason"), "Mine");
    await click("Save scope");
    expect(host.textContent).toContain("The scope changed elsewhere");
    now = whole({
      scope: scope({ revision: 4, purpose: "legal_matter", evidence_ranges: ranges }),
    });
    refuse = false;
    await click("Reload and keep my changes");
    expect(field("case-purpose").value).toBe("legal_matter");
    expect(field("case-sources").value).toBe("src-mine");
    await click("Save scope");
    const last = sent("PUT", AT).at(-1)!;
    expect(last.headers.get("If-Match")).toBe('"4"');
    expect(await last.json()).toMatchObject({
      purpose: "legal_matter",
      source_ids: ["src-mine"],
      evidence_ranges: ranges,
    });
  });

  it("asks for the second factor before anything is typed, unless it is recent", async () => {
    serve(
      () => json(200, scope()),
      () => whole({ permissions: ["case.read", "case.scope.update"] }),
    );
    await show(<LiveCase caseId={CASE} />);
    await click("Change scope…");
    expect(host.textContent).toContain("Confirm it’s you first");
    act(() => root!.unmount());
    await show(<LiveCase caseId={CASE} />, undefined, session(new Date().toISOString()));
    await click("Change scope…");
    expect(host.textContent).not.toContain("Confirm it’s you first");
    act(() => root!.unmount());
    const old = new Date(Date.now() - 16 * 60_000).toISOString();
    await show(<LiveCase caseId={CASE} />, undefined, session(old));
    await click("Change scope…");
    expect(host.textContent).toContain("Confirm it’s you first");
  });
});

describe("the people in a case", () => {
  const AT = (n: number) => `${BASE}/${CASE}/members/${id("usr", n)}`;
  const roleOf = (name: string) =>
    [...host.querySelectorAll("label")].find((l) => l.textContent === `Role of ${name}`)
      ?.control as HTMLSelectElement | undefined;

  it("can only be read without the permission to change them", async () => {
    serve(
      () => json(200, person(3)),
      () => whole({ permissions: ["case.read", "case.member.read"] }),
    );
    await show(<LiveCase caseId={CASE} />);
    expect(host.textContent).toContain("Person 3");
    expect(roleOf("Person 3")).toBeUndefined();
    expect(field("case-person")).toBeNull();
    expect(names().some((n) => n?.startsWith("Remove"))).toBe(false);
  });

  it("offers nobody a change of their own role, and no way in for themselves", async () => {
    serve(
      () => json(200, person(3)),
      undefined,
      () => [person(1, { role: "case_lead" }), person(3)],
    );
    await show(<LiveCase caseId={CASE} />);
    expect(host.textContent).toContain("Person 1 (you)");
    expect(roleOf("Person 1")).toBeUndefined();
    expect(roleOf("Person 3")).toBeDefined();
    const offered = [...field("case-person").querySelectorAll("option")].map((o) => o.value);
    expect(offered).toEqual(["", id("usr", 4)]);
  });

  it("adds somebody with a role, and shows the list the server has", async () => {
    let people = [person(3)];
    serve(
      () => {
        people = [person(3), person(4, { role: "case_viewer" })];
        return json(200, people[1]);
      },
      undefined,
      () => people,
    );
    await show(<LiveCase caseId={CASE} />);
    await fill(field("case-person"), id("usr", 4));
    await click("Add to case");
    const [request] = sent("PUT", AT(4));
    expect(await request!.json()).toEqual({ role: "case_viewer" });
    expect(document.activeElement?.textContent).toBe("Person 4 is in the case now: viewer.");
    expect(roleOf("Person 4")?.value).toBe("case_viewer");
  });

  it("changes a role, and keeps the old one when the server refuses", async () => {
    serve(() => problem(401, "auth.step_up_required"));
    await show(<LiveCase caseId={CASE} />, undefined, session(new Date().toISOString()));
    expect(host.textContent).not.toContain("Confirm with a second factor");
    await fill(roleOf("Person 3")!, "case_viewer");
    expect(await sent("PUT", AT(3))[0]!.json()).toEqual({ role: "case_viewer" });
    expect(host.textContent).toContain("Confirm with a second factor");
    expect(roleOf("Person 3")!.value).toBe("case_investigator");
  });

  it("asks before it makes somebody a lead, and sends nothing without an answer", async () => {
    let people = [person(3)];
    serve(
      () => {
        people = [person(3, { role: "case_lead" })];
        return json(200, people[0]);
      },
      undefined,
      () => people,
    );
    await show(<LiveCase caseId={CASE} />);
    roleOf("Person 3")!.focus();
    await fill(roleOf("Person 3")!, "case_lead");
    expect(host.textContent).toContain("Make Person 3 a lead of this case?");
    expect(roleOf("Person 3")!.value).toBe("case_investigator");
    // The question has a line of its own in the row; beside the controls it is too narrow on a phone.
    const question = host.querySelector('[aria-label="Make Person 3 a lead of this case?"]')!;
    expect(question.parentElement!.className).toBe("list-row");
    await click("Cancel", "Make Person 3 a lead of this case?");
    expect(host.textContent).not.toContain("Make Person 3 a lead of this case?");
    expect(document.activeElement).toBe(roleOf("Person 3"));
    expect(sent("PUT")).toHaveLength(0);
    await fill(roleOf("Person 3")!, "case_lead");
    expect(sent("PUT")).toHaveLength(0);
    await click("Make lead");
    expect(sent("PUT").map(path)).toEqual([AT(3)]);
    expect(await sent("PUT")[0]!.json()).toEqual({ role: "case_lead" });
    expect(host.textContent).toContain("Person 3 is lead now.");
    expect(roleOf("Person 3")!.value).toBe("case_lead");
  });

  it("asks before it takes the lead away, and says when the case then has none", async () => {
    let people = [person(3, { role: "case_lead" }), person(4)];
    serve(
      () => {
        people = [person(3, { role: "case_viewer" }), person(4)];
        return json(200, people[0]);
      },
      undefined,
      () => people,
    );
    await show(<LiveCase caseId={CASE} />);
    await fill(roleOf("Person 3")!, "case_viewer");
    expect(host.textContent).toContain("Change Person 3 from lead to viewer?");
    expect(host.textContent).toContain("The case then has no lead");
    expect(sent("PUT")).toHaveLength(0);
    await click("Change role");
    expect(await sent("PUT", AT(3))[0]!.json()).toEqual({ role: "case_viewer" });
    // A role below lead still applies at once.
    await fill(roleOf("Person 4")!, "case_viewer");
    expect(sent("PUT", AT(4))).toHaveLength(1);
  });

  it("asks before removing, and says when it leaves the case without a lead", async () => {
    let people = [person(3, { role: "case_lead" }), person(4)];
    serve(
      () => {
        people = [person(4)];
        return new Response(null, { status: 204 });
      },
      undefined,
      () => people,
    );
    await show(<LiveCase caseId={CASE} />);
    await click("Remove Person 4");
    expect(host.textContent).not.toContain("The case then has no lead");
    await click("Remove Person 3");
    expect(host.textContent).toContain("The case then has no lead");
    expect(sent("DELETE")).toHaveLength(0);
    await click("Remove");
    expect(sent("DELETE").map(path)).toEqual([AT(3)]);
    expect(host.textContent).toContain("Person 3 is no longer in the case.");
    expect(roleOf("Person 3")).toBeUndefined();
  });

  it("can be changed while the case is closed", async () => {
    serve(
      () => json(200, person(3)),
      () =>
        whole({
          status: "closed",
          closed_at: "2026-12-22T10:00:00Z",
          permissions: ["case.member.manage", "case.member.read", "case.read"],
        }),
    );
    await show(<LiveCase caseId={CASE} />);
    expect(field("case-person")).not.toBeNull();
  });
});
