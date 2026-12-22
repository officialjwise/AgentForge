import { describe, expect, it } from "vitest";
import {
  decideApprove,
  decideGrant,
  decideInitiate,
  eligibleApprovers,
  grantRow,
  initialProposalState,
  reasonError,
} from "@/domain/decide";
import { matrixRow } from "@/domain/matrix";
import { PANELS, panelForPath, panelVisible } from "@/domain/panels";
import { ROLE_IDS, type RoleId } from "@/domain/roles";
import type { Approval, Principal } from "@/domain/types";
import { STAFF } from "@/preview/fixtures";

/**
 * The preview's simulated decisions. They mirror docs/security/platform-administration.md so the
 * console can explain a refusal; they are not enforcement, and passing here says nothing about the
 * server (3C decides every request).
 */
function principal(
  roles: RoleId[],
  id = `p-${roles.join("-") || "none"}`,
  status: Principal["status"] = "active",
): Principal {
  return {
    id,
    name: id,
    email: `${id}@example.invalid`,
    roles,
    status,
    origin: "api",
    authenticator: "virtual passkey (preview)",
  };
}

function approval(row: number, proposerId: string, extra: Partial<Approval> = {}): Approval {
  return {
    id: "APR-T1",
    kind: "org_reinstate",
    row,
    cls: "B",
    title: "test",
    summary: "test",
    proposerId,
    state: "proposed",
    mode: "dual",
    reason: "A reason long enough to read.",
    createdAt: "2026-12-21T09:00:00Z",
    target: { kind: "organization", id: "org-x", label: "Org X" },
    ...extra,
  } as Approval;
}

describe("decideInitiate", () => {
  it("refuses class D rows to every role, the Platform Owner included", () => {
    for (const row of [9, 29, 42, 52]) {
      for (const role of ROLE_IDS) {
        const d = decideInitiate(principal([role]), row);
        expect(d.ok, `${role} row ${row}`).toBe(false);
        expect(d.code).toBe("action_prohibited");
      }
    }
  });

  it("allows a protective action (class A) only to roles holding X", () => {
    expect(decideInitiate(principal(["super_admin"]), 3).ok).toBe(true);
    expect(decideInitiate(principal(["security_admin"]), 3).ok).toBe(true);
    const owner = decideInitiate(principal(["platform_owner"]), 3);
    expect(owner.ok).toBe(false);
    expect(owner.code).toBe("role_not_permitted");
    expect(owner.message).toContain("Held by: Super Administrator, Security Administrator");
  });

  it("treats rotation as the executing verb for provider credentials (row 14)", () => {
    expect(decideInitiate(principal(["security_admin"]), 14).ok).toBe(true);
    expect(decideInitiate(principal(["ai_ops_admin"]), 14).ok).toBe(true);
    expect(decideInitiate(principal(["platform_owner"]), 14).ok).toBe(false);
  });

  it("needs W for routine changes and P for class B or C proposals", () => {
    expect(decideInitiate(principal(["infra_admin"]), 18).ok).toBe(true);
    expect(decideInitiate(principal(["security_admin"]), 18).ok).toBe(false);
    expect(decideInitiate(principal(["super_admin"]), 4).ok).toBe(true);
    // The Owner approves reinstatement but does not propose it.
    expect(decideInitiate(principal(["platform_owner"]), 4).ok).toBe(false);
    expect(decideInitiate(principal(["finance_admin"]), 33).ok).toBe(true);
  });

  it("needs a consent verb (K) for delegated content, which the Auditor never holds", () => {
    expect(decideInitiate(principal(["support_agent"]), 27).ok).toBe(true);
    expect(decideInitiate(principal(["platform_auditor"]), 27).ok).toBe(false);
    expect(decideInitiate(principal(["platform_owner"]), 27).ok).toBe(false);
  });

  it("refuses an inactive principal whatever its roles", () => {
    const d = decideInitiate(principal(["super_admin"], "p-sus", "suspended"), 3);
    expect(d.code).toBe("principal_inactive");
  });

  it("combines the verbs of every role a principal holds", () => {
    // Row 3 (suspend an organization): neither Infrastructure nor Release holds X; Security does.
    expect(decideInitiate(principal(["infra_admin", "release_manager"]), 3).ok).toBe(false);
    expect(decideInitiate(principal(["infra_admin", "security_admin"]), 3).ok).toBe(true);
  });
});

describe("decideApprove", () => {
  it("never lets a proposer approve their own proposal (row 9)", () => {
    const sec = principal(["security_admin"], "p-sec");
    const d = decideApprove(sec, approval(4, "p-sec"));
    expect(d.code).toBe("self_approval_prohibited");
    expect(d.row).toBe(9);
  });

  it("never lets anyone approve a grant to themselves", () => {
    const owner = principal(["platform_owner"], "p-owner");
    const d = decideApprove(
      owner,
      approval(7, "p-super", {
        kind: "role_grant",
        ref: { principalId: "p-owner", role: "release_manager" },
      }),
    );
    expect(d.code).toBe("self_grant_prohibited");
  });

  it("allows only roles holding A on the row", () => {
    expect(decideApprove(principal(["platform_owner"], "p-owner"), approval(4, "p-super")).ok).toBe(
      true,
    );
    expect(decideApprove(principal(["security_admin"], "p-sec"), approval(4, "p-super")).ok).toBe(
      true,
    );
    const d = decideApprove(principal(["infra_admin"], "p-infra"), approval(4, "p-super"));
    expect(d.code).toBe("role_not_permitted");
  });
});

describe("initialProposalState", () => {
  const staff = STAFF;

  it("enters the dual-control queue when another eligible approver exists", () => {
    const out = initialProposalState("B", 4, "stf-super", staff, "dual");
    expect(out.state).toBe("proposed");
    expect(eligibleApprovers(4, "stf-super", staff).length).toBeGreaterThan(0);
  });

  it("holds class B in governed single-operator mode without completing it (OD-17 has no value)", () => {
    const out = initialProposalState("B", 4, "stf-super", staff, "single_operator");
    expect(out.state).toBe("cooling_off");
    expect(out.mode).toBe("single_operator");
    expect(out.decision.code).toBe("single_operator_cooling_off");
  });

  it("refuses class C without an independent approver and never falls back to self-approval", () => {
    const out = initialProposalState("C", 28, "stf-sec", staff, "single_operator");
    expect(out.state).toBe("refused_no_independent_approver");
    expect(out.decision.ok).toBe(false);
    expect(out.decision.code).toBe("independent_approver_unavailable");
  });

  it("never counts the proposer or an inactive principal as an approver", () => {
    const sec = staff.find((p) => p.id === "stf-sec")!;
    const approvers = eligibleApprovers(28, "stf-sec", staff);
    expect(approvers.some((p) => p.id === sec.id)).toBe(false);
    expect(approvers.every((p) => p.status === "active")).toBe(true);
  });
});

describe("decideGrant", () => {
  const owner = principal(["platform_owner"], "p-owner");

  it("refuses a grant to oneself", () => {
    expect(decideGrant(owner, owner, "security_admin").code).toBe("self_grant_prohibited");
  });

  it("keeps the Platform Auditor apart from every other role", () => {
    expect(
      decideGrant(owner, principal(["platform_auditor"], "p-aud"), "release_manager").code,
    ).toBe("role_conflict");
    expect(decideGrant(owner, principal(["support_agent"], "p-sup"), "platform_auditor").code).toBe(
      "role_conflict",
    );
  });

  it("keeps Finance Administrator and Super Administrator apart", () => {
    expect(decideGrant(owner, principal(["super_admin"], "p-s"), "finance_admin").code).toBe(
      "role_conflict",
    );
    expect(decideGrant(owner, principal(["finance_admin"], "p-f"), "super_admin").code).toBe(
      "role_conflict",
    );
  });

  it("refuses grants to suspended principals and duplicate grants", () => {
    expect(decideGrant(owner, principal([], "p-x", "suspended"), "support_agent").code).toBe(
      "principal_inactive",
    );
    expect(decideGrant(owner, principal(["support_agent"], "p-y"), "support_agent").code).toBe(
      "invalid_value",
    );
  });

  it("routes Owner, Super and Security grants to row 8 (class C) and the rest to row 7", () => {
    expect(grantRow("platform_owner")).toBe(8);
    expect(grantRow("super_admin")).toBe(8);
    expect(grantRow("security_admin")).toBe(8);
    expect(grantRow("support_agent")).toBe(7);
  });
});

describe("reasonError", () => {
  it("requires a reason a reviewer can read", () => {
    expect(reasonError("")).toBeDefined();
    expect(reasonError("too short")).toBeDefined();
    expect(reasonError("x".repeat(501))).toBeDefined();
    expect(reasonError("Customer confirmed the issue is resolved.")).toBeUndefined();
  });
});

describe("panel visibility", () => {
  it("shows the Platform Owner bootstrap and recovery through the ceremony row", () => {
    expect(panelVisible(["platform_owner"], "recovery")).toBe(true);
  });

  it("shows every role the overview and the audit trail", () => {
    for (const role of ROLE_IDS) {
      expect(panelVisible([role], "overview"), role).toBe(true);
      expect(panelVisible([role], "audit"), role).toBe(true);
    }
  });

  it("hides a panel when none of its rows has a cell for the role", () => {
    for (const p of PANELS) {
      for (const role of ROLE_IDS) {
        const expected = p.rows.some(
          (row) => matrixRow(row).cells[role].replace(/[¹²³]/g, "").trim() !== "—",
        );
        expect(panelVisible([role], p.id), `${role} on ${p.id}`).toBe(expected);
      }
    }
    expect(panelVisible(["finance_admin"], "releases")).toBe(false);
    expect(panelVisible(["release_manager"], "finance")).toBe(false);
  });

  it("maps nested paths to their panel", () => {
    expect(panelForPath("/")?.id).toBe("overview");
    expect(panelForPath("/configuration/security.policy.egress.default")?.id).toBe("configuration");
    expect(panelForPath("/security/events/SEC-5521")?.id).toBe("security");
    expect(panelForPath("/nowhere")).toBeUndefined();
  });
});
