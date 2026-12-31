import type { Approval } from "@/api/approvals";
import type { Review } from "@/api/reviews";
import type { StaffMe } from "@/api/roles";
import type { StaffSession } from "@/api/session";
import type { StaffMemberDetail } from "@/api/staff";

/** Answers of the administration API for tests, in the shapes of its contract. */
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

export const problem = (status: number, code: string, more: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      type: "about:blank",
      title: "Refused",
      status,
      code,
      retryable: false,
      correlation_id: `ref-${status}`,
      ...more,
    }),
    { status, headers: { "Content-Type": "application/problem+json" } },
  );

const ID = "0".repeat(26);

export const SESSION: StaffSession = {
  staff: { id: `stf_${ID}`, name: "Test Person", email: "person@staff.example" },
  csrf_token: "token-1",
  signed_in_at: "2026-12-27T10:00:00Z",
  acr: "mfa",
  step_up: { acr: "mfa", window_seconds: 300, fresh_until: null },
  expires_at: "2026-12-27T18:00:00Z",
  idle_timeout_seconds: 900,
};

export function staffMe(...roles: string[]): StaffMe {
  return {
    ...SESSION.staff,
    roles: roles.map((role) => ({
      id: `sga_${ID}`,
      role,
      origin: "api",
      granted_at: "2026-12-01T10:00:00Z",
      expires_at: null,
    })),
    abilities: [],
    policy_version: "test",
    created_at: "2026-12-01T10:00:00Z",
  } as StaffMe;
}

/** Somebody else's open request, which this person may decide. */
export function approval(more: Partial<Approval> = {}): Approval {
  return {
    id: `apr_${ID}`,
    kind: "test",
    title: "Give a member of staff a role",
    action: "staff.elevate",
    class: "C",
    mode: "dual",
    state: "proposed",
    target: { type: "staff", id: `stf_${"1".repeat(26)}`, label: "Second Person" },
    tenant_id: null,
    subject: null,
    changes: [{ field: "role", from: null, to: "Release Manager" }],
    reason: "Takes over the releases next week.",
    requested_by: { staff_id: `stf_${"2".repeat(26)}`, name: "Third Person" },
    requested_role: "super_administrator",
    requested_at: "2026-12-27T09:00:00Z",
    expires_at: "2026-12-30T09:00:00Z",
    held_until: null,
    decided_by: null,
    decided_role: null,
    decided_at: null,
    decision_reason: null,
    closed_at: null,
    close_reason: null,
    executed_at: null,
    can: ["approve", "reject"],
    ...more,
  };
}

/** Something that somebody else did at once, which this person may review. */
export function review(more: Partial<Review> = {}): Review {
  return {
    id: `rvw_${ID}`,
    kind: "protective_action",
    action: "staff.suspend",
    target: { type: "staff", id: `stf_${"1".repeat(26)}` },
    tenant_id: null,
    audit_id: `pae_${ID}`,
    approval_id: null,
    actor: { staff_id: `stf_${"2".repeat(26)}`, name: "Third Person" },
    created_at: "2026-12-27T09:00:00Z",
    reviewed_by: null,
    reviewed_at: null,
    result: null,
    note: null,
    can_complete: true,
    ...more,
  };
}

/** A member of staff with one role that runs out. */
export function member(more: Partial<StaffMemberDetail> = {}): StaffMemberDetail {
  return {
    id: `stf_${"1".repeat(26)}`,
    name: "Second Person",
    email: "second@staff.example",
    status: "active",
    invited: false,
    invited_by: { staff_id: `stf_${ID}`, name: "Test Person" },
    roles: [
      {
        id: `sga_${"1".repeat(26)}`,
        role: "security_administrator",
        origin: "api",
        granted_at: "2026-12-01T10:00:00Z",
        expires_at: "2027-03-01T10:00:00Z",
      },
    ],
    former_roles: [],
    authenticators: [],
    active_sessions: 1,
    account: "ready",
    last_signed_in_at: "2026-12-27T08:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
    ...more,
  };
}

/**
 * A computer's width, for `onTestFinished`: the answer puts the old window back. The setup's window is
 * a phone, where the menu is in the closed drawer.
 */
export function onAComputer(): () => void {
  const phone = window.matchMedia;
  window.matchMedia = (query) =>
    ({
      matches: query.includes("min-width"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
  return () => {
    window.matchMedia = phone;
  };
}
