/**
 * The organization roles of the 3B catalogue (prompts/03b-identity-authorization-evidence-api.md),
 * for display only. The server returns each caller's effective permissions per organization; the
 * workspace shows or hides controls from that list and never derives a permission from a role name.
 */
export const ORG_ROLES = [
  "org_owner",
  "org_admin",
  "security_admin",
  "billing_admin",
  "auditor",
  "member",
] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const ORG_ROLE_LABELS: Record<OrgRole, string> = {
  org_owner: "Owner",
  org_admin: "Admin",
  security_admin: "Security analyst",
  billing_admin: "Billing manager",
  auditor: "Auditor",
  member: "Member",
};

export function isOrgRole(value: string | null | undefined): value is OrgRole {
  return (ORG_ROLES as readonly string[]).includes(value ?? "");
}
