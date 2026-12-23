import type { Operation } from "../../api/operation";
import { resources } from "../../common/support";
import {
  id,
  integer,
  list,
  named,
  nullable,
  oneOf,
  page,
  person,
  record,
  text,
  time,
} from "../../api/schema";
const tag = "Support access";
const org = { org_id: id("org") } as const;
const grant = { ...org, grant_id: id("sup") } as const;
export const supportView = named(
  "OrganizationSupportAccess",
  record({
    id: grant.grant_id,
    // consent: the organization decides. emergency: the platform decided, for a reason that could not
    // wait, and tells the organization.
    kind: oneOf("consent", "emergency"),
    // lapsed: nobody answered in time. withdrawn: support took the request back.
    state: oneOf("requested", "active", "declined", "withdrawn", "lapsed", "ended", "expired"),
    // Null: the settings of the organization, its teams and all of its projects, also private ones.
    project: nullable(record({ id: id("prj"), name: text(200) })),
    // Emergency access opens this one kind of content and no other. Null: everything in its scope.
    resource: nullable(oneOf(...resources)),
    // The one person at AgentForge who can use it.
    requested_by: text(200),
    purpose: text(500),
    minutes: integer(5, 4320),
    requested_at: time,
    // A request that nobody answers is over then.
    lapses_at: time,
    decided_by: nullable(person),
    decided_at: nullable(time),
    expires_at: nullable(time),
    ended_at: nullable(time),
    ended_by: nullable(oneOf("customer", "staff", "platform")),
    // What you can do with it at this moment.
    can: list(oneOf("grant", "decline", "revoke"), 2),
  }),
);
export const listOrganizationSupportAccess = {
  id: "listOrganizationSupportAccess",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/support-access",
  tag,
  summary: "List what support asked for and may read",
  description:
    "The newest first. Support can only read, never cases or evidence, and everything it reads stands in your audit trail as support.read.",
  access: "user",
  action: "support_access.read",
  status: 200,
  params: org,
  query: { state: oneOf("requested", "active", "declined", "withdrawn", "ended") },
  paged: true,
  response: page("OrganizationSupportAccessPage", supportView),
} as const satisfies Operation;
const decision = {
  method: "POST",
  tag,
  access: "user",
  action: "support_access.decide",
  status: 200,
  params: grant,
  response: supportView,
  idempotent: true,
  errors: ["resource.conflict"],
} as const;
export const grantSupportAccess = {
  ...decision,
  id: "grantSupportAccess",
  path: "/api/v1/orgs/{org_id}/support-access/{grant_id}/grant",
  summary: "Let support read",
  description:
    "The person named in the request can read what it names from now on, for the minutes it names. You can end it earlier.",
} as const satisfies Operation;
export const declineSupportAccess = {
  ...decision,
  id: "declineSupportAccess",
  path: "/api/v1/orgs/{org_id}/support-access/{grant_id}/decline",
  summary: "Decline a request of support",
  always: true,
} as const satisfies Operation;
export const revokeSupportAccess = {
  ...decision,
  id: "revokeSupportAccess",
  path: "/api/v1/orgs/{org_id}/support-access/{grant_id}/revoke",
  summary: "End what support may read",
  description:
    "At once: the next request of support is refused. Emergency access is ended by the platform alone.",
  always: true,
} as const satisfies Operation;
export const supportOperations = [
  listOrganizationSupportAccess,
  grantSupportAccess,
  declineSupportAccess,
  revokeSupportAccess,
] as const;
