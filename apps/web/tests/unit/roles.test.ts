import { describe, expect, it } from "vitest";
import { ORG_ROLES, ORG_ROLE_LABELS, isOrgRole, type OrgRole } from "@/lib/roles";
import { PREVIEW_ROLES, PREVIEW_TO_ORG_ROLE, ROLE_LABELS } from "@/preview/capabilities";

/**
 * Synthetic principal with the 3B `auditor` role, kept here, apart from the preview fixtures, so no
 * preview screen depends on it. Its permissions are whatever the server returns; the list below is
 * a placeholder until the 3B matrix names the auditor's actions (ledger, open item 3).
 */
const AUDITOR_FIXTURE: {
  userId: string;
  orgId: string;
  role: OrgRole;
  permissions: readonly string[];
} = {
  userId: "usr_sample_auditor",
  orgId: "org_sample_audit",
  role: "auditor",
  permissions: ["workspace.read", "member.read", "setting.read"],
};

describe("3B organization roles", () => {
  it("are the six roles of the 3B catalogue", () => {
    expect([...ORG_ROLES]).toEqual([
      "org_owner",
      "org_admin",
      "security_admin",
      "billing_admin",
      "auditor",
      "member",
    ]);
  });

  it("map one to one from the five preview roles, and the auditor has no preview role", () => {
    const mapped = PREVIEW_ROLES.map((r) => PREVIEW_TO_ORG_ROLE[r]);
    expect(new Set(mapped).size).toBe(PREVIEW_ROLES.length);
    expect(mapped.sort()).toEqual([
      "billing_admin",
      "member",
      "org_admin",
      "org_owner",
      "security_admin",
    ]);
    expect(mapped).not.toContain("auditor");
  });

  it("keep the labels the preview already shows", () => {
    expect(ROLE_LABELS).toEqual({
      owner: "Owner",
      admin: "Admin",
      member: "Member",
      billing: "Billing manager",
      security: "Security analyst",
    });
  });
});

describe("auditor fixture", () => {
  it("is a valid 3B role with its own label", () => {
    expect(isOrgRole(AUDITOR_FIXTURE.role)).toBe(true);
    expect(ORG_ROLE_LABELS[AUDITOR_FIXTURE.role]).toBe("Auditor");
  });

  it("carries no write action in its placeholder permissions", () => {
    expect(AUDITOR_FIXTURE.permissions.every((a) => a.endsWith(".read"))).toBe(true);
  });

  it("rejects role names outside the catalogue", () => {
    for (const v of ["owner", "billing", "security", "", null, undefined, "AUDITOR"])
      expect(isOrgRole(v)).toBe(false);
  });
});
