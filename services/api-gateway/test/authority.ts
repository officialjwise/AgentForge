// Who may do what, written by hand from the requirements and grouped by role. The permission
// matrix lists the same facts by action. Neither is derived from the other, so a change to one of
// them stops the tests until someone has made it twice.
const everyone = `approval.list approval.read approval.withdraw case.handover.read case.handover.request
 environment.read member.leave member.read organization.read project.read setting.read team.read`;
// Votes about requests that name the role. Whoever asked never has one.
const voting = "approval.agree approval.refuse";
const starting = "step.ask step.settle";
const builder = "project.create project.member.read";
const running = `${everyone} ${builder} ${voting} ${starting} step.folder audit.read entitlement.read environment.manage
 invitation.manage invitation.read member.manage organization.update project.archive
 project.member.manage project.update service_identity.disable service_identity.manage
 service_identity.read setting.write.general team.manage`;
const reading = "environment.read project.member.read project.read";
const seeingCase = "case.member.read case.read evidence.export.read";
const table: Record<string, string> = {
  org_owner: `${running} case.create case.handover.recover organization.convert
 setting.write.security support_access.decide support_access.read`,
  org_admin: `${running} support_access.read`,
  security_admin: `${everyone} ${seeingCase} ${voting} audit.read case.create case.handover.decide
 case.member.manage case.scope.update case.update evidence.export.approve invitation.read project.member.read
 service_identity.disable service_identity.read setting.write.security support_access.decide
 support_access.read`,
  billing_admin: `${everyone} entitlement.read`,
  auditor: `${everyone} audit.read invitation.read project.member.read service_identity.read
 support_access.read`,
  member: `${everyone} ${builder}`,
  project_admin: `${reading} ${voting} ${starting} environment.manage project.archive project.member.manage project.update`,
  project_maintainer: `${reading} ${voting} ${starting} environment.manage project.update`,
  project_developer: `${reading} step.ask`,
  project_viewer: reading,
  // Reading evidence is always tied to a role in that one case. No organization role implies it.
  case_lead: `${seeingCase} case.member.manage case.scope.update case.update
 evidence.export.approve evidence.export.request evidence.read_metadata evidence.read_raw
 evidence.verification.request`,
  case_investigator: `${seeingCase} evidence.export.request evidence.read_metadata
 evidence.read_raw evidence.verification.request`,
  case_viewer: `${seeingCase} evidence.read_metadata`,
  // For the owner of a personal workspace, who gets no raw evidence and decides nothing.
  case_personal: `${seeingCase} evidence.export.request evidence.read_metadata
 evidence.verification.request`,
};
export const authority: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  Object.entries(table).map(([role, actions]) => [role, new Set(actions.split(/\s+/))]),
);
// The conditions on top of a role, and the actions each one applies to.
export const conditional: Readonly<Record<string, readonly string[]>> = {
  "recent second factor": [
    "case.handover.decide",
    "case.handover.recover",
    "case.handover.request",
    "case.member.manage",
    "case.scope.update",
    "evidence.export.approve",
    "evidence.read_raw",
    "organization.convert",
    "service_identity.manage",
    "setting.write.security",
    "step.folder",
    "step.settle",
    "support_access.decide",
  ],
  "recent second factor if the request wants one": ["approval.agree"],
  "one of the roles that the request names": ["approval.agree", "approval.refuse"],
  "whoever asked for the step": ["approval.withdraw"],
  "whoever asked for the step or can agree to it": ["approval.read"],
  "recent second factor for a privileged role": ["invitation.manage", "member.manage"],
  "nobody changes their own role or gives more than they may": [
    "case.handover.decide",
    "case.member.manage",
    "invitation.manage",
    "member.manage",
    "project.member.manage",
  ],
  "someone else asked": [
    "approval.agree",
    "approval.refuse",
    "case.handover.decide",
    "evidence.export.approve",
  ],
  // Working together needs an organization that is governed together.
  "managed organization": [
    "case.member.manage",
    "invitation.manage",
    "member.manage",
    "project.member.manage",
  ],
  // Cases from the time when the organization was one person's workspace.
  "asked by that person": ["case.handover.request"],
  "that person is gone": ["case.handover.recover"],
  "that person, an owner or a security administrator": ["case.handover.read"],
  "production environment": ["environment.manage"],
  "private project": [
    "environment.manage",
    "environment.read",
    "project.archive",
    "project.member.manage",
    "project.member.read",
    "project.read",
    "project.update",
    "step.ask",
    "step.settle",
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
const recorded =
  `approval.read audit.read case.handover.read case.member.read case.read evidence.export.read
 evidence.read_metadata`.split(/\s+/);
export const consequential = (action: string) =>
  !/\.(read|read_metadata|list)$/.test(action) || recorded.includes(action);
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
export const privileged = [
  "org_owner",
  "org_admin",
  "security_admin",
  "billing_admin",
  "case_personal",
];
// The one role that means nothing in an organization with more than one governor.
export const personal = "case_personal";
// The most a service identity can be allowed to do.
export const serviceMay =
  "audit.read entitlement.read environment.read organization.read project.create project.read project.update team.read".split(
    " ",
  );
