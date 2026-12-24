import { limits } from "../../config/config";
import type { Operation } from "../../api/operation";
import {
  body,
  change,
  email,
  flag,
  id,
  integer,
  named,
  note,
  nullable,
  oneOf,
  page,
  person,
  record,
  revision,
  slug,
  text,
  time,
  list,
} from "../../api/schema";
const tenancy = "Organizations",
  people = "People",
  projects = "Projects";
// Phase 3A's three operations. Their published shape does not change.
export const createTenantBody = {
  type: "object",
  additionalProperties: false,
  required: ["slug", "display_name"],
  properties: {
    slug,
    display_name: {
      type: "string",
      pattern: "^(?!.*[\\u0000-\\u001f])\\S.*$",
      minLength: 1,
      maxLength: limits.name,
    },
  },
} as const;
const tenantStatus = oneOf("active", "suspended", "pending_deletion");
export const tenant = {
  type: "object",
  required: ["id", "slug", "display_name", "status", "created_at"],
  properties: {
    ...createTenantBody.properties,
    id: id("tnt"),
    status: tenantStatus,
    created_at: time,
  },
} as const;
export const tenantPage = {
  type: "object",
  properties: {
    data: { type: "array", items: tenant, maxItems: limits.maxPage },
    page: {
      type: "object",
      properties: { next_cursor: { type: ["string", "null"] }, has_more: { type: "boolean" } },
      required: ["next_cursor", "has_more"],
    },
  },
  required: ["data", "page"],
} as const;
export const createTenant = {
  id: "createTenant",
  method: "POST",
  path: "/api/v1/tenants",
  tag: "Tenants",
  summary: "Create an empty tenant",
  description: "Provisioning client only. People create an organization instead.",
  access: "principal",
  status: 201,
  body: createTenantBody,
  response: tenant,
  idempotent: true,
  serviceOnly: true,
  errors: ["resource.conflict", "auth.forbidden"],
} as const satisfies Operation;
export const listTenants = {
  id: "listTenants",
  method: "GET",
  path: "/api/v1/tenants",
  tag: "Tenants",
  summary: "List the tenants you belong to",
  access: "principal",
  status: 200,
  paged: true,
  response: tenantPage,
} as const satisfies Operation;
export const getTenant = {
  id: "getTenant",
  method: "GET",
  path: "/api/v1/tenants/{tenant_id}",
  tag: "Tenants",
  summary: "Read one tenant you belong to",
  access: "principal",
  status: 200,
  params: { tenant_id: id("tnt") },
  response: tenant,
  errors: ["resource.not_found"],
} as const satisfies Operation;

export const organizationRole = oneOf(
  "org_owner",
  "org_admin",
  "security_admin",
  "billing_admin",
  "auditor",
  "member",
);
export const projectRole = oneOf(
  "project_admin",
  "project_maintainer",
  "project_developer",
  "project_viewer",
);
const org = { org_id: id("org") } as const;
const project = { ...org, project_id: id("prj") } as const;
const member = { ...org, user_id: id("usr") } as const;
const permissionList = list({ type: "string", maxLength: 60 } as const, 200);
const access = {
  // Null for a service identity, which has actions instead of a role.
  role: nullable(organizationRole),
  permissions: permissionList,
  policy_version: { type: "string", maxLength: 40 },
} as const;
const organizationFields = {
  id: id("org"),
  tenant_id: id("tnt"),
  slug,
  name: text(limits.name),
  status: tenantStatus,
  // personal: one person governs it alone and nobody else can join. Everything else is managed.
  governance: oneOf("personal", "managed"),
  revision,
  created_at: time,
  updated_at: time,
  ...access,
} as const;
export const organization = named("Organization", record(organizationFields));
export const createOrganization = {
  id: "createOrganization",
  method: "POST",
  path: "/api/v1/orgs",
  tag: tenancy,
  summary: "Create an organization",
  description:
    "Creates the tenant, the organization, your owner role and the development entitlements together. The address (slug) is unique across AgentForge. One that AgentForge uses for its own pages is refused with the reason address_reserved.",
  access: "user",
  status: 201,
  body: named("CreateOrganization", body({ name: text(limits.name), slug })),
  response: organization,
  idempotent: true,
  // feature_off: the platform does not offer it at this moment.
  errors: ["resource.conflict", "quota.exceeded", "policy.denied"],
} as const satisfies Operation;
export const ensurePersonalWorkspace = {
  id: "ensurePersonalWorkspace",
  method: "PUT",
  path: "/api/v1/me/personal-workspace",
  tag: tenancy,
  summary: "Open your personal workspace",
  description:
    "Creates it the first time and returns the same one after that. A personal workspace is an organization that you govern alone: nobody else can join it, and in the cases you open there you get the limited role case_personal without a second person. It needs a confirmed email address. Each account and each address has one at most.",
  access: "user",
  status: 200,
  response: organization,
  errors: ["resource.conflict", "quota.exceeded", "policy.denied"],
} as const satisfies Operation;
export const getOrganization = {
  id: "getOrganization",
  method: "GET",
  path: "/api/v1/orgs/{org_id}",
  tag: tenancy,
  summary: "Read an organization and what you may do in it",
  access: "principal",
  action: "organization.read",
  status: 200,
  params: org,
  response: organization,
} as const satisfies Operation;
export const updateOrganization = {
  id: "updateOrganization",
  method: "PATCH",
  path: "/api/v1/orgs/{org_id}",
  tag: tenancy,
  summary: "Rename an organization or change its address",
  description:
    "An address that AgentForge uses for its own pages is refused with the reason address_reserved. An organization that already has one keeps it until you change it.",
  access: "user",
  action: "organization.update",
  status: 200,
  params: org,
  body: named("UpdateOrganization", change({ name: text(limits.name), slug })),
  response: organization,
  revision: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
export const convertOrganization = {
  id: "convertOrganization",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/convert",
  tag: tenancy,
  summary: "Turn a personal workspace into a managed organization",
  description:
    "After this other people can join and the rules for managed organizations apply. Nothing leads back. The cases from before stay as they are and close for everybody, you included, until their handover is approved: see listHistoricalCases. Open export requests are withdrawn. An organization that is managed already does not change.",
  access: "user",
  action: "organization.convert",
  fresh: true,
  status: 200,
  exclusive: true,
  params: org,
  response: organization,
  idempotent: true,
} as const satisfies Operation;

export const memberView = named(
  "Member",
  record({
    user_id: id("usr"),
    name: nullable(text(200)),
    email: nullable(email),
    role: organizationRole,
    teams: list(record({ id: id("team"), name: text(100) }), 200),
    joined_at: time,
    // The revision to send in If-Match when changing the role.
    revision,
    is_you: flag,
  }),
);
export const listMembers = {
  id: "listMembers",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/members",
  tag: people,
  summary: "List members",
  access: "user",
  action: "member.read",
  status: 200,
  params: org,
  query: { q: text(100), role: organizationRole },
  paged: true,
  response: page("MemberPage", memberView),
} as const satisfies Operation;
export const getMember = {
  id: "getMember",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/members/{user_id}",
  tag: people,
  summary: "Read one member",
  access: "user",
  action: "member.read",
  status: 200,
  params: member,
  response: memberView,
} as const satisfies Operation;
export const updateMember = {
  id: "updateMember",
  method: "PATCH",
  path: "/api/v1/orgs/{org_id}/members/{user_id}",
  tag: people,
  summary: "Change a member's role",
  description:
    "You cannot change your own role, give a role above your own, or demote the last owner.",
  access: "user",
  action: "member.manage",
  status: 200,
  exclusive: true,
  params: member,
  body: named("UpdateMember", body({ role: organizationRole })),
  response: memberView,
  revision: true,
  errors: ["policy.denied", "policy.self_elevation", "auth.step_up_required"],
} as const satisfies Operation;
export const removeMember = {
  id: "removeMember",
  method: "DELETE",
  path: "/api/v1/orgs/{org_id}/members/{user_id}",
  tag: people,
  summary: "Remove a member",
  description:
    "Ends every role and team membership the person has in this organization, including case roles.",
  access: "user",
  action: "member.manage",
  status: 204,
  exclusive: true,
  params: member,
  errors: ["policy.denied", "policy.self_elevation", "auth.step_up_required"],
} as const satisfies Operation;
export const leaveOrganization = {
  id: "leaveOrganization",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/leave",
  tag: people,
  summary: "Leave an organization",
  description: "The last owner cannot leave.",
  access: "user",
  action: "member.leave",
  status: 204,
  exclusive: true,
  params: org,
  errors: ["policy.denied"],
} as const satisfies Operation;

export const teamView = named(
  "Team",
  record({
    id: id("team"),
    name: text(100),
    description: note(500),
    member_count: integer(0, 1000000),
    revision,
    created_at: time,
    updated_at: time,
  }),
);
const team = { ...org, team_id: id("team") } as const;
export const listTeams = {
  id: "listTeams",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/teams",
  tag: people,
  summary: "List teams",
  access: "principal",
  action: "team.read",
  status: 200,
  params: org,
  query: { q: text(100) },
  paged: true,
  response: page("TeamPage", teamView),
} as const satisfies Operation;
export const createTeam = {
  id: "createTeam",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/teams",
  tag: people,
  summary: "Create a team",
  access: "user",
  action: "team.manage",
  status: 201,
  params: org,
  body: named("CreateTeam", body({ name: text(100), description: note(500) }, ["description"])),
  response: teamView,
  idempotent: true,
  errors: ["resource.conflict", "quota.exceeded"],
} as const satisfies Operation;
export const getTeam = {
  id: "getTeam",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/teams/{team_id}",
  tag: people,
  summary: "Read one team",
  access: "principal",
  action: "team.read",
  status: 200,
  params: team,
  response: teamView,
} as const satisfies Operation;
export const updateTeam = {
  id: "updateTeam",
  method: "PATCH",
  path: "/api/v1/orgs/{org_id}/teams/{team_id}",
  tag: people,
  summary: "Rename or describe a team",
  access: "user",
  action: "team.manage",
  status: 200,
  params: team,
  body: named("UpdateTeam", change({ name: text(100), description: note(500) })),
  response: teamView,
  revision: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
export const deleteTeam = {
  id: "deleteTeam",
  method: "DELETE",
  path: "/api/v1/orgs/{org_id}/teams/{team_id}",
  tag: people,
  summary: "Delete a team",
  description: "The members keep their own roles.",
  access: "user",
  action: "team.manage",
  status: 204,
  params: team,
} as const satisfies Operation;
export const teamMember = named(
  "TeamMember",
  record({
    user_id: id("usr"),
    name: nullable(text(200)),
    email: nullable(email),
    added_at: time,
  }),
);
export const listTeamMembers = {
  id: "listTeamMembers",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/teams/{team_id}/members",
  tag: people,
  summary: "List the members of a team",
  access: "user",
  action: "team.read",
  status: 200,
  params: team,
  paged: true,
  response: page("TeamMemberPage", teamMember),
} as const satisfies Operation;
const teamUser = { ...team, user_id: id("usr") } as const;
export const addTeamMember = {
  id: "addTeamMember",
  method: "PUT",
  path: "/api/v1/orgs/{org_id}/teams/{team_id}/members/{user_id}",
  tag: people,
  summary: "Add a member to a team",
  description: "Repeating it changes nothing.",
  access: "user",
  action: "team.manage",
  status: 204,
  exclusive: true,
  params: teamUser,
} as const satisfies Operation;
export const removeTeamMember = {
  id: "removeTeamMember",
  method: "DELETE",
  path: "/api/v1/orgs/{org_id}/teams/{team_id}/members/{user_id}",
  tag: people,
  summary: "Remove a member from a team",
  access: "user",
  action: "team.manage",
  status: 204,
  params: teamUser,
} as const satisfies Operation;

export const invitationView = named(
  "Invitation",
  record({
    id: id("inv"),
    email,
    role: organizationRole,
    // expired is derived from expires_at; the other values are stored.
    status: oneOf("pending", "accepted", "declined", "revoked", "expired"),
    invited_by: person,
    created_at: time,
    sent_at: time,
    send_count: integer(1, 1000),
    // Whether the newest message reached the mail server. Null once that is no longer known.
    delivery: nullable(oneOf("queued", "sent", "failed")),
    expires_at: time,
    revision,
  }),
);
const invitation = { ...org, invitation_id: id("inv") } as const;
export const listInvitations = {
  id: "listInvitations",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/invitations",
  tag: people,
  summary: "List invitations",
  access: "user",
  action: "invitation.read",
  status: 200,
  params: org,
  query: { status: oneOf("pending", "accepted", "declined", "revoked", "expired") },
  paged: true,
  response: page("InvitationPage", invitationView),
} as const satisfies Operation;
export const createInvitation = {
  id: "createInvitation",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/invitations",
  tag: people,
  summary: "Invite someone by email",
  description:
    "Sends an email with a single-use link. The link is never returned here. Seats are checked now and again when the invitation is accepted.",
  access: "user",
  action: "invitation.manage",
  status: 201,
  exclusive: true,
  params: org,
  body: named("CreateInvitation", body({ email, role: organizationRole })),
  response: invitationView,
  idempotent: true,
  errors: [
    "resource.conflict",
    "quota.exceeded",
    "rate_limit.exceeded",
    "entitlement.limit_reached",
    "policy.self_elevation",
    "auth.step_up_required",
  ],
} as const satisfies Operation;
export const resendInvitation = {
  id: "resendInvitation",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/invitations/{invitation_id}/resend",
  tag: people,
  summary: "Send an invitation again",
  description: "Issues a new link and a new expiry. The former link stops working.",
  access: "user",
  action: "invitation.manage",
  status: 202,
  exclusive: true,
  params: invitation,
  response: invitationView,
  idempotent: true,
  errors: [
    "resource.conflict",
    "rate_limit.exceeded",
    "entitlement.limit_reached",
    "policy.self_elevation",
    "auth.step_up_required",
  ],
} as const satisfies Operation;
export const revokeInvitation = {
  id: "revokeInvitation",
  method: "DELETE",
  path: "/api/v1/orgs/{org_id}/invitations/{invitation_id}",
  tag: people,
  summary: "Withdraw an invitation",
  access: "user",
  action: "invitation.manage",
  status: 204,
  exclusive: true,
  params: invitation,
  errors: ["resource.conflict", "policy.self_elevation", "auth.step_up_required"],
} as const satisfies Operation;

export const projectView = named(
  "Project",
  record({
    id: id("prj"),
    slug,
    name: text(limits.name),
    description: note(2000),
    visibility: oneOf("organization", "private"),
    status: oneOf("active", "archived"),
    role: nullable(projectRole),
    permissions: permissionList,
    policy_version: { type: "string", maxLength: 40 } as const,
    revision,
    created_at: time,
    updated_at: time,
  }),
);
export const listProjects = {
  id: "listProjects",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/projects",
  tag: projects,
  summary: "List projects",
  description: "A private project appears only to its members and to owners, admins and auditors.",
  access: "principal",
  action: "project.read",
  status: 200,
  params: org,
  query: { q: text(100), status: oneOf("active", "archived") },
  paged: true,
  response: page("ProjectPage", projectView),
} as const satisfies Operation;
const projectFields = {
  name: text(limits.name),
  slug,
  description: note(2000),
  visibility: oneOf("organization", "private"),
} as const;
export const createProject = {
  id: "createProject",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/projects",
  tag: projects,
  summary: "Create a project",
  description:
    "A person who creates a project becomes its admin. An address (slug) that AgentForge uses for its own pages is refused with the reason address_reserved.",
  access: "principal",
  action: "project.create",
  status: 201,
  exclusive: true,
  params: org,
  body: named("CreateProject", body(projectFields, ["description", "visibility"])),
  response: projectView,
  idempotent: true,
  errors: [
    "resource.conflict",
    "quota.exceeded",
    "entitlement.required",
    "entitlement.limit_reached",
  ],
} as const satisfies Operation;
export const getProject = {
  id: "getProject",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}",
  tag: projects,
  summary: "Read one project",
  access: "principal",
  action: "project.read",
  status: 200,
  params: project,
  response: projectView,
} as const satisfies Operation;
export const updateProject = {
  id: "updateProject",
  method: "PATCH",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}",
  tag: projects,
  summary: "Change a project",
  description:
    "An address that AgentForge uses for its own pages is refused with the reason address_reserved. A project that already has one keeps it until you change it.",
  access: "principal",
  action: "project.update",
  status: 200,
  params: project,
  body: named("UpdateProject", change(projectFields)),
  response: projectView,
  revision: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
export const archiveProject = {
  id: "archiveProject",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/archive",
  tag: projects,
  summary: "Archive a project",
  description: "An archived project can be read and restored, and not changed.",
  access: "user",
  action: "project.archive",
  status: 200,
  params: project,
  response: projectView,
  idempotent: true,
} as const satisfies Operation;
export const restoreProject = {
  id: "restoreProject",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/restore",
  tag: projects,
  summary: "Restore an archived project",
  description: "It counts again from then on, so the plan needs room for it.",
  access: "user",
  action: "project.archive",
  status: 200,
  exclusive: true,
  params: project,
  response: projectView,
  idempotent: true,
  errors: ["entitlement.required", "entitlement.limit_reached"],
} as const satisfies Operation;
export const projectMember = named(
  "ProjectMember",
  record({
    user_id: id("usr"),
    name: nullable(text(200)),
    email: nullable(email),
    role: projectRole,
    granted_at: time,
    revision,
  }),
);
export const listProjectMembers = {
  id: "listProjectMembers",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/members",
  tag: projects,
  summary: "List the people with a role in a project",
  access: "user",
  action: "project.member.read",
  status: 200,
  params: project,
  paged: true,
  response: page("ProjectMemberPage", projectMember),
} as const satisfies Operation;
const projectUser = { ...project, user_id: id("usr") } as const;
export const setProjectMember = {
  id: "setProjectMember",
  method: "PUT",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}",
  tag: projects,
  summary: "Give a member a role in a project",
  description: "The person must already belong to the organization. Repeating it changes nothing.",
  access: "user",
  action: "project.member.manage",
  status: 200,
  exclusive: true,
  params: projectUser,
  body: named("SetProjectMember", body({ role: projectRole })),
  response: projectMember,
  errors: ["policy.self_elevation", "resource.conflict"],
} as const satisfies Operation;
export const removeProjectMember = {
  id: "removeProjectMember",
  method: "DELETE",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}",
  tag: projects,
  summary: "Remove a person from a project",
  description: "This also works while the project is archived.",
  access: "user",
  action: "project.member.manage",
  status: 204,
  exclusive: true,
  params: projectUser,
  errors: ["policy.self_elevation"],
} as const satisfies Operation;
const environmentName = {
  type: "string",
  pattern: "^[a-z0-9][a-z0-9-]*$",
  minLength: 1,
  maxLength: 63,
} as const;
const environmentClass = oneOf("development", "test", "staging", "production");
export const environmentView = named(
  "Environment",
  record({
    id: id("env"),
    name: environmentName,
    class: environmentClass,
    revision,
    created_at: time,
    updated_at: time,
  }),
);
const environment = { ...project, environment_id: id("env") } as const;
export const listEnvironments = {
  id: "listEnvironments",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/environments",
  tag: projects,
  summary: "List the environments of a project",
  access: "principal",
  action: "environment.read",
  status: 200,
  params: project,
  paged: true,
  response: page("EnvironmentPage", environmentView),
} as const satisfies Operation;
export const createEnvironment = {
  id: "createEnvironment",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/environments",
  tag: projects,
  summary: "Add an environment",
  description:
    "The class cannot change later. A production environment needs an owner, admin or project admin and a fresh second factor.",
  access: "user",
  action: "environment.manage",
  status: 201,
  params: project,
  body: named("CreateEnvironment", body({ name: environmentName, class: environmentClass })),
  response: environmentView,
  idempotent: true,
  errors: ["resource.conflict", "quota.exceeded", "auth.step_up_required"],
} as const satisfies Operation;
export const updateEnvironment = {
  id: "updateEnvironment",
  method: "PATCH",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/environments/{environment_id}",
  tag: projects,
  summary: "Rename an environment",
  access: "user",
  action: "environment.manage",
  status: 200,
  params: environment,
  body: named("UpdateEnvironment", body({ name: environmentName })),
  response: environmentView,
  revision: true,
  errors: ["resource.conflict", "auth.step_up_required"],
} as const satisfies Operation;
export const deleteEnvironment = {
  id: "deleteEnvironment",
  method: "DELETE",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/environments/{environment_id}",
  tag: projects,
  summary: "Remove an environment",
  access: "user",
  action: "environment.manage",
  status: 204,
  params: environment,
  errors: ["auth.step_up_required", "resource.conflict"],
} as const satisfies Operation;

// What an invited person sees before joining. The organization's address is shown only to
// someone who already belongs to it.
export const invitationOffer = named(
  "InvitationOffer",
  record({
    id: id("inv"),
    organization_name: text(limits.name),
    inviter_name: nullable(text(200)),
    role: organizationRole,
    email,
    expires_at: time,
    member_of: nullable(record({ id: id("org"), slug })),
  }),
);
const invitationToken = { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } as const;
export const lookupInvitation = {
  id: "lookupInvitation",
  method: "POST",
  path: "/api/v1/invitations/lookup",
  tag: "Invitations",
  summary: "Read an invitation from its link",
  description:
    "Sets a short-lived cookie that remembers the invitation during sign-in. An unknown, expired, withdrawn or used link gives the same answer.",
  access: "public",
  optionalUser: true,
  status: 200,
  body: named("LookupInvitation", body({ token: invitationToken })),
  response: invitationOffer,
  cookies: true,
  errors: ["resource.not_found"],
  always: true,
} as const satisfies Operation;
export const pendingInvitation = {
  id: "pendingInvitation",
  method: "GET",
  path: "/api/v1/invitations/pending",
  tag: "Invitations",
  summary: "Read the invitation remembered during sign-in",
  access: "user",
  status: 200,
  response: invitationOffer,
  errors: ["resource.not_found"],
} as const satisfies Operation;
export const listMyInvitations = {
  id: "listMyInvitations",
  method: "GET",
  path: "/api/v1/me/invitations",
  tag: "Invitations",
  summary: "List invitations sent to your verified address",
  access: "user",
  status: 200,
  paged: true,
  response: page("InvitationOfferPage", invitationOffer),
} as const satisfies Operation;
// An empty body means the remembered invitation.
const answer = named(
  "AnswerInvitation",
  body({ token: invitationToken, invitation_id: id("inv") }, ["token", "invitation_id"]),
);
export const acceptInvitation = {
  id: "acceptInvitation",
  method: "POST",
  path: "/api/v1/invitations/accept",
  tag: "Invitations",
  summary: "Accept an invitation",
  description: "Your verified email address must be the invited one.",
  access: "user",
  status: 200,
  body: answer,
  response: organization,
  idempotent: true,
  cookies: true,
  errors: [
    "resource.not_found",
    "resource.conflict",
    "auth.forbidden",
    "entitlement.limit_reached",
    "tenant.suspended",
  ],
} as const satisfies Operation;
export const declineInvitation = {
  id: "declineInvitation",
  method: "POST",
  path: "/api/v1/invitations/decline",
  tag: "Invitations",
  summary: "Decline an invitation",
  access: "user",
  status: 204,
  body: answer,
  idempotent: true,
  cookies: true,
  errors: ["resource.not_found", "auth.forbidden"],
} as const satisfies Operation;
export const membership = named(
  "Membership",
  record({ ...organizationFields, role: organizationRole, joined_at: time }),
);
export const listMyOrganizations = {
  id: "listMyOrganizations",
  method: "GET",
  path: "/api/v1/me/organizations",
  tag: tenancy,
  summary: "List your organizations and what you may do in each",
  access: "user",
  status: 200,
  paged: true,
  response: page("MembershipPage", membership),
} as const satisfies Operation;
export const tenancyOperations = [
  listTenants,
  createTenant,
  getTenant,
  listMyOrganizations,
  createOrganization,
  ensurePersonalWorkspace,
  getOrganization,
  updateOrganization,
  convertOrganization,
  listMembers,
  getMember,
  updateMember,
  removeMember,
  leaveOrganization,
  listTeams,
  createTeam,
  getTeam,
  updateTeam,
  deleteTeam,
  listTeamMembers,
  addTeamMember,
  removeTeamMember,
  listInvitations,
  createInvitation,
  resendInvitation,
  revokeInvitation,
  lookupInvitation,
  pendingInvitation,
  listMyInvitations,
  acceptInvitation,
  declineInvitation,
  listProjects,
  createProject,
  getProject,
  updateProject,
  archiveProject,
  restoreProject,
  listProjectMembers,
  setProjectMember,
  removeProjectMember,
  listEnvironments,
  createEnvironment,
  updateEnvironment,
  deleteEnvironment,
] as const satisfies readonly Operation[];
