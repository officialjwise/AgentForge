import type { Operation } from "../../api/operation";
import {
  body,
  flag,
  id,
  integer,
  list,
  named,
  nullable,
  oneOf,
  page,
  record,
  text,
  time,
} from "../../api/schema";
import { address, colleague, reason, settled } from "../schemas";
const tag = "Customers";
const org_id = id("org"),
  user_id = id("usr");
const standing = oneOf("active", "suspended", "pending_deletion"),
  state = oneOf("active", "disabled");
const organizationFields = {
  id: org_id,
  tenant_id: id("tnt"),
  name: text(200),
  slug: text(63),
  status: standing,
  // Somebody's own workspace. It has one member.
  personal: flag,
  members: integer(0, 1000000),
  created_at: time,
};
const userFields = {
  id: user_id,
  name: nullable(text(200)),
  email: nullable(address),
  email_verified: flag,
  status: state,
  created_at: time,
};
const reads = { method: "GET", tag, access: "user", status: 200 } as const;
const search = { q: { ...text(100), description: "Part of a name or an address." } } as const;
export const listOrganizations = {
  ...reads,
  id: "listCustomerOrganizations",
  path: "/admin/v1/organizations",
  summary: "List the organizations of customers",
  duty: "organization.read",
  paged: true,
  query: { ...search, status: standing },
  response: page(
    "CustomerOrganizationPage",
    named("CustomerOrganization", record(organizationFields)),
  ),
} as const satisfies Operation;
export const getOrganization = {
  ...reads,
  id: "getCustomerOrganization",
  path: "/admin/v1/organizations/{org_id}",
  summary: "Read an organization",
  description:
    "What is needed to help it and to act on abuse. Its projects, settings, cases, evidence and audit trail are out of reach here, for every role.",
  duty: "organization.read",
  params: { org_id },
  response: named(
    "CustomerOrganizationDetail",
    record({
      ...organizationFields,
      plan_code: nullable(text(41)),
      seat_limit: nullable(integer(1, 1000000)),
      // Its owners and security administrators.
      contacts: list(
        record({
          user_id,
          name: nullable(text(200)),
          email: nullable(address),
          role: text(40),
          since: time,
        }),
        50,
      ),
      // Requests about it that wait for a decision.
      open_requests: list(id("apr"), 100),
    }),
  ),
} as const satisfies Operation;
export const getDiagnostics = {
  ...reads,
  id: "getOrganizationDiagnostics",
  path: "/admin/v1/organizations/{org_id}/diagnostics",
  summary: "Check an organization for known problems",
  description:
    "Looks at the state of the organization, never at its content. It needs the second factor again, like everything that support does about one customer.",
  duty: "diagnostics.read",
  params: { org_id },
  errors: ["auth.step_up_required"],
  response: named(
    "OrganizationDiagnostics",
    record({
      organization_id: org_id,
      checked_at: time,
      checks: list(
        record({
          name: oneOf(
            "standing",
            "owner",
            "sign_in",
            "platform_records",
            "identity_provider",
            "support_access",
          ),
          result: oneOf("in_order", "attention"),
          count: integer(0, 1000000),
          at: nullable(time),
          note: text(200),
        }),
        20,
      ),
    }),
  ),
} as const satisfies Operation;
const governed = {
  method: "POST",
  tag,
  access: "user",
  status: 200,
  idempotent: true,
  response: settled,
} as const;
const told =
  "The reason is shown to whoever it concerns: it stands in their own audit trail and in the email about it.";
export const suspendOrganization = {
  ...governed,
  id: "suspendOrganization",
  path: "/admin/v1/organizations/{org_id}/suspend",
  summary: "Suspend an organization",
  description:
    "Carried out at once and reviewed afterwards. Every request to the organization is refused with tenant.suspended until it is reinstated. Nothing of it is changed or deleted. " +
    told,
  duty: "organization.suspend",
  params: { org_id },
  body: body({ reason }),
} as const satisfies Operation;
export const reinstateOrganization = {
  ...governed,
  id: "reinstateOrganization",
  path: "/admin/v1/organizations/{org_id}/reinstate",
  summary: "Reinstate an organization",
  description: "Class B: somebody else approves it. " + told,
  duty: "organization.reinstate",
  params: { org_id },
  body: body({ reason }),
} as const satisfies Operation;
export const listUsers = {
  ...reads,
  id: "listCustomerUsers",
  path: "/admin/v1/users",
  summary: "List the accounts of customers",
  duty: "user.read",
  paged: true,
  query: { ...search, status: state },
  response: page("CustomerUserPage", named("CustomerUser", record(userFields))),
} as const satisfies Operation;
export const getUser = {
  ...reads,
  id: "getCustomerUser",
  path: "/admin/v1/users/{user_id}",
  summary: "Read a customer's account",
  duty: "user.read",
  params: { user_id },
  response: named(
    "CustomerUserDetail",
    record({
      ...userFields,
      organizations: list(
        record({ organization_id: org_id, name: text(200), role: text(40), since: time }),
      ),
      // Used within the last 30 minutes.
      active_sessions: integer(0, 100000),
      last_active_at: nullable(time),
      open_requests: list(id("apr"), 100),
    }),
  ),
} as const satisfies Operation;
const onUser = {
  ...governed,
  params: { user_id },
  body: body({ reason }),
} as const;
export const disableUser = {
  ...onUser,
  id: "disableUser",
  path: "/admin/v1/users/{user_id}/disable",
  summary: "Disable a customer's account",
  description:
    "Carried out at once and reviewed afterwards. Every session ends and the person cannot sign in. When support asks for it, the request waits for a super administrator or a security administrator. " +
    told,
  duty: "user.disable",
} as const satisfies Operation;
export const reinstateUser = {
  ...onUser,
  id: "reinstateUser",
  path: "/admin/v1/users/{user_id}/reinstate",
  summary: "Enable a customer's account again",
  description: "Class B: somebody else approves it. " + told,
  duty: "user.reinstate",
} as const satisfies Operation;
export const revokeUserSessions = {
  ...onUser,
  id: "revokeUserSessions",
  path: "/admin/v1/users/{user_id}/sessions/revoke",
  summary: "End every session of a customer",
  description:
    "Carried out at once and reviewed afterwards. The person can sign in again. When support asks for it, the request waits for a super administrator or a security administrator. " +
    told,
  duty: "user.sessions.revoke",
} as const satisfies Operation;
export const resetUserMfa = {
  ...onUser,
  id: "resetUserMfa",
  path: "/admin/v1/users/{user_id}/mfa/reset",
  summary: "Remove every way in which a customer signs in",
  description:
    "Class C: a second person has to approve it in every case. The person gets a new account at the identity provider, with the same name and address and nothing else. So the password, the second factor and connected Google and GitHub accounts are gone, every session is over, and no page or link from before works any more. In AgentForge everything stays as it is. The way back is “Forgot password?” on the sign-in page, whose link goes to the person's address. A disabled account can be reset as well, and stays disabled. Nobody can sign in to the account before the identity provider has done its part, and until then the request stays in state approved. " +
    told,
  duty: "user.mfa.reset",
} as const satisfies Operation;
const dataRequest = named(
  "DataRequest",
  record({
    id: id("dsr"),
    kind: oneOf("export", "deletion"),
    organization_id: nullable(org_id),
    user_id: nullable(user_id),
    // accepted: decided, and waiting for the service that will carry it out. blocked: nothing can happen
    // yet. legal_hold_unchecked: nobody can tell whether evidence of it is under a legal hold.
    state: oneOf("accepted", "blocked"),
    blocked_by: nullable(oneOf("legal_hold", "legal_hold_unchecked")),
    requested_by: colleague,
    approval_id: id("apr"),
    created_at: time,
  }),
);
export const listDataRequests = {
  ...reads,
  id: "listDataRequests",
  path: "/admin/v1/data-requests",
  summary: "List what customers asked for about their data",
  description:
    "Nothing carries these requests out yet: the export and deletion of customer data belong to a later phase.",
  duty: "data_request.read",
  paged: true,
  response: page("DataRequestPage", dataRequest),
} as const satisfies Operation;
export const openDataRequest = {
  ...governed,
  id: "openDataRequest",
  path: "/admin/v1/data-requests",
  summary: "Record a customer's request to receive or delete their data",
  description:
    "Class B: somebody else approves it. Name either the organization or the user. A deletion is recorded as blocked while legal holds cannot be checked.",
  duty: "data_request.open",
  body: body({ kind: oneOf("export", "deletion"), organization_id: org_id, user_id, reason }, [
    "organization_id",
    "user_id",
  ]),
} as const satisfies Operation;
export const customerOperations = [
  listOrganizations,
  getOrganization,
  getDiagnostics,
  suspendOrganization,
  reinstateOrganization,
  listUsers,
  getUser,
  disableUser,
  reinstateUser,
  revokeUserSessions,
  resetUserMfa,
  listDataRequests,
  openDataRequest,
] as const;
