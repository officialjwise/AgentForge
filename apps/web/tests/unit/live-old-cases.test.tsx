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
}));

import type { Membership } from "@/api/account";
import type { Session } from "@/api/auth";
import type { CaseHandover, HistoricalCase } from "@/api/cases";
import { LiveCases } from "@/components/live/cases";
import { LiveOrganizationProvider } from "@/components/live/settings/organization";
import { LiveSessionProvider } from "@/components/live/settings/shared";
import { SettingsNavProvider } from "@/components/settings/settings-context";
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
    title: code,
    status,
    code,
    ...(reason ? { reason } : {}),
    retryable: status >= 500,
    correlation_id: "req_test",
  });
const pageOf = (data: unknown[]) =>
  json(200, { data, page: { next_cursor: null, has_more: false } });

const ORG = id("org", 1);
const ME = id("usr", 1);
const CASE = id("case", 1);
const HANDOVER = id("hov", 1);
const BASE = `/api/v1/orgs/${ORG}/historical-cases`;
const SESSION = {
  user: {
    id: ME,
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
const membership = (permissions: string[]) =>
  ({
    id: ORG,
    tenant_id: id("tnt", 1),
    slug: "team-1",
    name: "Team 1",
    status: "active",
    governance: "managed",
    revision: 1,
    created_at: "2026-12-02T10:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    role: "org_owner",
    permissions,
    policy_version: "1",
    joined_at: "2026-12-02T10:00:00Z",
  }) as Membership;
const handover = (over: Partial<CaseHandover> = {}): CaseHandover => ({
  id: HANDOVER,
  status: "pending",
  recovery: false,
  lead: { user_id: id("usr", 3), name: "Cleo Example" },
  reason: "The team takes this over.",
  requested_by: { user_id: id("usr", 2), name: "Bo Example" },
  requested_at: "2026-12-24T10:00:00Z",
  expires_at: "2026-12-31T10:00:00Z",
  decided_by: null,
  decided_at: null,
  decision_reason: null,
  approver_available: true,
  ...over,
});
const old = (over: Partial<HistoricalCase> = {}): HistoricalCase => ({
  id: CASE,
  created_at: "2026-11-01T10:00:00Z",
  title: null,
  scope: null,
  handover: null,
  ...over,
});
const FORMER = ["case.handover.read", "case.handover.request", "member.read"];
const OWNER = ["case.handover.read", "case.handover.recover", "member.read"];
const DECIDER = ["case.handover.decide", "case.handover.read", "member.read"];
const path = (r: Request) => new URL(r.url).pathname;
const posts = () => net.seen.filter((r) => r.method === "POST");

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
async function show(permissions: string[], row: HistoricalCase | null, answer?: () => Response) {
  net.route = (r) => {
    if (r.method === "POST") return answer!();
    if (path(r) === BASE) return pageOf(row ? [row] : []);
    if (path(r).endsWith("/members"))
      return pageOf([
        { user_id: ME, name: "Ada Example", email: "ada@example.test" },
        { user_id: id("usr", 3), name: "Cleo Example", email: "cleo@example.test" },
      ]);
    if (path(r).endsWith("/auth/session")) return json(200, SESSION);
    throw new Error(`unexpected ${r.method} ${path(r)}`);
  };
  root = createRoot(host);
  act(() =>
    root!.render(
      <LiveSessionProvider session={SESSION}>
        <SettingsNavProvider linkLocation={sameScreenSettingsLocation}>
          <LiveOrganizationProvider membership={membership(permissions)}>
            <LiveCases />
          </LiveOrganizationProvider>
        </SettingsNavProvider>
      </LiveSessionProvider>,
    ),
  );
  await settle();
}
const names = () => [...document.querySelectorAll("button")].map((b) => b.textContent ?? "");
const click = async (start: string) => {
  const found =
    [...document.querySelectorAll("button")].find((b) => b.textContent === start) ??
    [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(start));
  if (!found) throw new Error(`no button ${start}`);
  act(() => found.click());
  await settle();
};
const fill = (elementId: string, value: string) =>
  act(() => {
    const el = document.getElementById(elementId) as HTMLTextAreaElement | HTMLSelectElement;
    const select = el instanceof HTMLSelectElement;
    const proto = select ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
  });

describe("old cases from a personal workspace", () => {
  it("are read only for somebody the API lets read them", async () => {
    await show(["member.read"], old());
    expect(host.textContent).not.toContain("Cases from the personal workspace");
    expect(net.seen).toHaveLength(0);
  });

  it("show no title when the API gives none, and offer nothing to someone who only reads", async () => {
    await show(["case.handover.read"], old({ handover: handover() }));
    expect(host.textContent).toContain("Title not shown to you");
    expect(host.textContent).toMatch(/asked by Bo Example, lead Cleo Example/);
    expect(names().filter((n) => /Ask|Approve|Reject/.test(n))).toEqual([]);
  });

  it("say when nobody can approve, and stay silent when the API doesn't know", async () => {
    await show(FORMER, old({ handover: handover({ approver_available: false }) }));
    expect(host.textContent).toContain("Nobody can approve this at the moment");
    act(() => root!.unmount());
    await show(
      FORMER,
      old({ handover: handover({ status: "expired", approver_available: null }) }),
    );
    expect(host.textContent).not.toContain("Nobody can approve");
  });

  it("are asked for by the person whose workspace it was, with a lead and a reason", async () => {
    await show(FORMER, old({ title: "Lost laptop" }), () => json(201, handover()));
    expect(host.textContent).toContain("Lost laptop");
    await click("Ask to open…");
    await click("Send request");
    expect(document.body.textContent).toContain("Choose who will lead the case.");
    expect(document.body.textContent).toContain("Give a reason.");
    expect(posts()).toHaveLength(0);
    fill("handover-lead", ME);
    fill("handover-reason", "The team\ntakes this over.");
    await click("Send request");
    expect(posts().map(path)).toEqual([`${BASE}/${CASE}/handovers`]);
    expect(await posts()[0]!.json()).toEqual({
      lead_id: ME,
      reason: "The team takes this over.",
    });
    expect(posts()[0]!.headers.get("Idempotency-Key")).toMatch(/^[!-~]{16,128}$/);
    expect(net.seen.filter((r) => path(r) === BASE)).toHaveLength(2);
    expect(document.getElementById("handover-reason")).toBeNull();
  });

  it("are asked for by an owner through recovery, and the refusal is explained", async () => {
    await show(OWNER, old(), () => problem(403, "policy.denied", "personal_owner_present"));
    expect(host.textContent).toContain("only once the person whose workspace it was has left");
    await click("Ask to open…");
    fill("handover-lead", id("usr", 3));
    fill("handover-reason", "They left.");
    await click("Send request");
    expect(posts().map(path)).toEqual([`${BASE}/${CASE}/recovery`]);
    expect(document.body.textContent).toContain("is still a member: only they can ask");
  });

  it("are decided by somebody who neither asked nor would lead", async () => {
    const offered = () => names().filter((n) => /^(Approve|Reject)/.test(n)).length;
    await show(DECIDER, old({ handover: handover() }));
    expect(offered()).toBe(2);
    for (const over of [
      { requested_by: { user_id: ME, name: "Ada Example" } },
      { lead: { user_id: ME, name: "Ada Example" } },
      { status: "rejected" as const },
    ]) {
      act(() => root!.unmount());
      await show(DECIDER, old({ handover: handover(over) }));
      expect(offered()).toBe(0);
    }
  });

  it("are approved without a reason, and the same request goes again after the second factor", async () => {
    let answers = 0;
    await show(DECIDER, old({ handover: handover() }), () =>
      answers++
        ? json(200, handover({ status: "approved" }))
        : problem(401, "auth.step_up_required"),
    );
    await click("Approve…");
    await click("Approve");
    expect(document.body.textContent).toContain("Confirm with a second factor");
    await click("Approve");
    expect(posts().map(path)).toEqual(
      Array(2).fill(`${BASE}/${CASE}/handovers/${HANDOVER}/approve`),
    );
    const keys = posts().map((r) => r.headers.get("Idempotency-Key"));
    expect(keys[1]).toBe(keys[0]);
    expect(document.getElementById("decide-title")).toBeNull();
  });

  it("are named in every dialog, by their ID when no title is given", async () => {
    const dialog = () => document.querySelector("dialog")?.textContent ?? "";
    for (const [permissions, button] of [
      [FORMER, "Ask again…"],
      [DECIDER, "Approve…"],
      [DECIDER, "Reject…"],
    ] as const) {
      for (const title of ["Lost laptop", null]) {
        await show([...permissions], old({ title, handover: handover() }));
        await click(button);
        expect(dialog(), button).toContain(title ?? "Title not shown to you");
        expect(dialog(), button).toContain(CASE);
        act(() => root!.unmount());
        root = null;
      }
    }
  });

  it("are rejected only with a reason", async () => {
    await show(DECIDER, old({ handover: handover() }), () =>
      json(200, handover({ status: "rejected" })),
    );
    await click("Reject…");
    await click("Reject");
    expect(posts()).toHaveLength(0);
    fill("handover-reason", "Not needed.");
    await click("Reject");
    expect(posts().map(path)).toEqual([`${BASE}/${CASE}/handovers/${HANDOVER}/reject`]);
    expect(await posts()[0]!.json()).toEqual({ reason: "Not needed." });
  });
});
