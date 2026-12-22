// Who may do what, written by hand from the requirements and grouped by role. The permission
// matrix lists the same facts by action. Neither is derived from the other, so a change to one of
// them stops the tests until someone has made it twice.
const everyone =
  "environment.read member.leave member.read organization.read project.read setting.read team.read";
const builder = "project.create project.member.read";
const running = `${everyone} ${builder} audit.read entitlement.read environment.manage
 invitation.manage invitation.read member.manage organization.update project.archive
 project.member.manage project.update service_identity.disable service_identity.manage
 service_identity.read setting.write.general team.manage`;
const reading = "environment.read project.member.read project.read";
const seeingCase = "case.member.read case.read evidence.export.read";
const table: Record<string, string> = {
  org_owner: `${running} case.create setting.write.security`,
  org_admin: running,
  security_admin: `${everyone} ${seeingCase} audit.read case.create case.member.manage
 case.scope.update case.update evidence.export.approve invitation.read project.member.read
 service_identity.disable service_identity.read setting.write.security`,
  billing_admin: `${everyone} entitlement.read`,
  auditor: `${everyone} audit.read invitation.read project.member.read service_identity.read`,
  member: `${everyone} ${builder}`,
  project_admin: `${reading} environment.manage project.archive project.member.manage project.update`,
  project_maintainer: `${reading} environment.manage project.update`,
  project_developer: reading,
  project_viewer: reading,
  // Reading evidence is always tied to a role in that one case. No organization role implies it.
  case_lead: `${seeingCase} case.member.manage case.scope.update case.update
 evidence.export.approve evidence.export.request evidence.read_metadata evidence.read_raw
 evidence.verification.request`,
  case_investigator: `${seeingCase} evidence.export.request evidence.read_metadata
 evidence.read_raw evidence.verification.request`,
  case_viewer: `${seeingCase} evidence.read_metadata`,
};
export const authority: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  Object.entries(table).map(([role, actions]) => [role, new Set(actions.split(/\s+/))]),
);
// The conditions on top of a role, and the actions each one applies to.
export const conditional: Readonly<Record<string, readonly string[]>> = {
  "recent second factor": [
    "case.member.manage",
    "case.scope.update",
    "evidence.export.approve",
    "evidence.read_raw",
    "service_identity.manage",
    "setting.write.security",
  ],
  "recent second factor for a privileged role": ["invitation.manage", "member.manage"],
  "nobody changes their own role or gives more than they may": [
    "case.member.manage",
    "invitation.manage",
    "member.manage",
    "project.member.manage",
  ],
  "someone else asked": ["evidence.export.approve"],
  "production environment": ["environment.manage"],
  "private project": [
    "environment.manage",
    "environment.read",
    "project.archive",
    "project.member.manage",
    "project.member.read",
    "project.read",
    "project.update",
  ],
  "role in the case": [
    "evidence.export.request",
    "evidence.read_metadata",
    "evidence.read_raw",
    "evidence.verification.request",
  ],
};
// Every look at a case, at evidence or at the audit trail is recorded. Holders of a privileged role
// need a second factor for those, as they do before they change anything.
const recorded = `audit.read case.member.read case.read evidence.export.read
 evidence.read_metadata`.split(/\s+/);
export const consequential = (action: string) =>
  !/\.(read|read_metadata)$/.test(action) || recorded.includes(action);
// Which roles somebody in a role may give to others, or take away from them.
const inProjects = "project_admin project_maintainer project_developer project_viewer";
const inCases = "case_lead case_investigator case_viewer";
export const gives: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries({
    org_owner: `org_owner org_admin security_admin billing_admin auditor member ${inProjects}`,
    org_admin: `org_admin auditor member ${inProjects}`,
    project_admin: inProjects,
    security_admin: inCases,
    case_lead: inCases,
  }).map(([role, list]) => [role, list.split(" ")]),
);
export const privileged = ["org_owner", "org_admin", "security_admin", "billing_admin"];
// The most a service identity can be allowed to do.
export const serviceMay =
  "audit.read entitlement.read environment.read organization.read project.create project.read project.update team.read".split(
    " ",
  );
