import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleId } from "@/domain/roles";

/**
 * Journeys through the preview store. The store simulates decisions for the isolated fixture
 * preview only; these tests check that the simulation keeps the documented rules (separation of
 * duty, class C never self-approved, consent before content, append-only audit). They are not
 * evidence of server enforcement.
 */
type Store = typeof import("@/preview/store");
let store: Store;

const KEY = "af-admin-preview";
const REASON = "Synthetic test reason that a reviewer can read.";

function snapshot() {
  return JSON.parse(window.localStorage.getItem(KEY) ?? "null") as ReturnType<typeof current>;
}
function current() {
  return renderHook(() => store.usePreviewState()).result.current!;
}
function as(role: RoleId) {
  store.setPersona(role);
}

beforeEach(async () => {
  window.localStorage.clear();
  vi.resetModules();
  store = await import("@/preview/store");
});

describe("preview state", () => {
  it("starts from the seed, as the Platform Owner, and persists it", () => {
    expect(current().personaRole).toBe("platform_owner");
    expect(snapshot().version).toBe(current().version);
  });

  it("falls back to the seed when the stored persona is not one of the nine roles", async () => {
    const valid = current();
    window.localStorage.setItem(KEY, JSON.stringify({ ...valid, personaRole: "auditor" }));
    vi.resetModules();
    store = await import("@/preview/store");
    expect(current().personaRole).toBe("platform_owner");
  });

  it("falls back to the seed when the stored value is corrupt", async () => {
    window.localStorage.setItem(KEY, "{not json");
    vi.resetModules();
    store = await import("@/preview/store");
    expect(current().personaRole).toBe("platform_owner");
  });

  it("changes only the synthetic principal when the persona changes", () => {
    as("security_admin");
    expect(store.actorOf(current()).id).toBe("stf-sec");
    expect(store.actorOf(current()).roles).toContain("security_admin");
  });
});

describe("dual control", () => {
  it("a class B proposal waits for another person, refuses self-approval and executes on approval", () => {
    as("super_admin");
    const proposed = store.proposeReinstate("org-orbit", REASON);
    expect(proposed.ok).toBe(true);
    const id = proposed.approvalId!;
    expect(current().approvals.find((a) => a.id === id)!.state).toBe("proposed");

    const self = store.approve(id, REASON);
    expect(self.ok).toBe(false);
    expect(self.code).toBe("self_approval_prohibited");
    expect(current().audit.find((a) => a.id === self.auditId)!.outcome).toBe("denied");

    as("infra_admin");
    expect(store.approve(id, REASON).code).toBe("role_not_permitted");

    as("platform_owner");
    const done = store.approve(id, REASON);
    expect(done.ok).toBe(true);
    const s = current();
    expect(s.approvals.find((a) => a.id === id)!.state).toBe("executed");
    expect(s.orgs.find((o) => o.id === "org-orbit")!.status).toBe("active");
  });

  it("holds class B in cooling-off in single-operator mode and never completes it", () => {
    store.setApproverPool("single_operator");
    as("super_admin");
    const out = store.proposeReinstate("org-orbit", REASON);
    expect(out.code).toBe("single_operator_cooling_off");
    const a = current().approvals.find((x) => x.id === out.approvalId)!;
    expect(a.state).toBe("cooling_off");
    as("platform_owner");
    expect(store.approve(a.id, REASON).ok).toBe(false);
  });

  it("refuses an action whose role holds no verb and records the refusal", () => {
    as("finance_admin");
    const before = current().audit.length;
    const out = store.attempt("Suspend an organization", 3, "Northwind Labs");
    expect(out.ok).toBe(false);
    expect(out.code).toBe("role_not_permitted");
    const s = current();
    expect(s.audit.length).toBe(before + 1);
    expect(s.audit.at(-1)!.outcome).toBe("denied");
    expect(s.audit.at(-1)!.code).toBe("role_not_permitted");
  });
});

describe("break-glass", () => {
  it("is refused outright without an independent approver (class C)", () => {
    store.setApproverPool("single_operator");
    as("security_admin");
    const out = store.proposeBreakGlass("org-northwind", "One workspace, read only", REASON);
    expect(out.ok).toBe(false);
    expect(out.code).toBe("independent_approver_unavailable");
    expect(current().breakGlass.at(-1)!.state).toBe("refused");
  });

  it("issues no grant even when approved, because the maximum duration (OD-19) has no value", () => {
    as("security_admin");
    const out = store.proposeBreakGlass("org-northwind", "One workspace, read only", REASON);
    expect(out.ok).toBe(true);
    expect(current().breakGlass.at(-1)!.state).toBe("awaiting_approval");
    as("platform_owner");
    const approved = store.approve(out.approvalId!, REASON);
    expect(approved.message).toContain("no grant is issued");
    expect(current().breakGlass.at(-1)!.state).toBe("blocked_no_maximum");
  });

  it("cannot be requested by roles without P on row 28", () => {
    for (const role of ["super_admin", "support_agent", "platform_auditor"] as const) {
      as(role);
      expect(store.proposeBreakGlass("org-northwind", "scope", REASON).code, role).toBe(
        "role_not_permitted",
      );
    }
  });
});

describe("delegated access", () => {
  it("refuses content without a live consent grant and allows it only while one is live", () => {
    as("support_agent");
    const ticket = current().tickets.find(
      (t) => !current().consents.some((c) => c.ticketId === t.id),
    )!;
    expect(store.attemptContentView(ticket.id).code).toBe("consent_missing");

    expect(
      store.requestConsent(ticket.id, "Reproduce the failing run", "run logs, one workspace").ok,
    ).toBe(true);
    const consent = current().consents.at(-1)!;
    expect(consent.state).toBe("pending");
    expect(store.attemptContentView(ticket.id).code).toBe("consent_missing");

    store.simulateTenantDecision(consent.id, "granted");
    expect(store.attemptContentView(ticket.id).ok).toBe(true);

    store.simulateTenantDecision(consent.id, "expired");
    expect(store.attemptContentView(ticket.id).code).toBe("consent_expired");
  });

  it("never lets the Auditor or the Owner view delegated content", () => {
    for (const role of ["platform_auditor", "platform_owner"] as const) {
      as(role);
      const t = current().tickets[0]!;
      expect(store.attemptContentView(t.id).ok, role).toBe(false);
    }
  });
});

describe("audit trail", () => {
  it("only appends: earlier records never change and sequence numbers only grow", () => {
    const first = structuredClone(current().audit);
    as("super_admin");
    store.attempt("Grant to oneself", 9, "self");
    store.proposeReinstate("org-orbit", REASON);
    as("security_admin");
    store.attempt("Read signing key material", 42, "release signing key");
    const after = current().audit;
    expect(after.slice(0, first.length)).toEqual(first);
    const seqs = after.map((a) => a.seq);
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]!);
    expect(after.length).toBe(first.length + 3);
  });

  it("records class D attempts as denied for every role", () => {
    for (const role of ["platform_owner", "super_admin", "security_admin"] as const) {
      as(role);
      const out = store.attempt("Disable audit", 52, "audit trail");
      expect(out.code, role).toBe("action_prohibited");
    }
  });
});
