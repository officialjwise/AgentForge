import type { OrgRole } from "./roles";

/**
 * One line per organization role, for people choosing a role. Written from the permission matrix
 * (packages/contracts/authz/permission-matrix.v1.json); a unit test holds each line to it. Display
 * only: the server decides every action from the membership's permissions.
 */
export const ORG_ROLE_SUMMARIES: Record<OrgRole, string> = {
  org_owner:
    "Everything an admin does, plus the organization’s security settings, its type and support access.",
  org_admin:
    "Manages people, teams, invitations, projects, environments, service identities and general settings.",
  security_admin:
    "Runs cases, approves evidence exports and changes security settings. Reads people, projects, settings and the audit trail.",
  billing_admin: "Reads the plan and its limits, people, projects and settings.",
  auditor: "Reads the audit trail, people, projects and settings, without changing them.",
  member: "Creates projects and works in the projects they belong to. Reads people and settings.",
};
