import type { Operation } from "../../api/operation";
import {
  body,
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
import { resources } from "../../common/support";
import { colleague, reason, settled } from "../schemas";
const tag = "Support access";
const grant_id = id("sup");
const minutes = integer(5, 4320);
// organization: its name and settings. teams: without their members. projects: with their environments.
const resource = oneOf(...resources);
const purpose = {
  ...text(500, 12),
  description: "Why support has to see it. The customer reads this before they decide.",
} as const;
export const access = named(
  "SupportAccess",
  record({
    id: grant_id,
    // consent: the customer agreed. emergency: two members of staff decided.
    kind: oneOf("consent", "emergency"),
    // lapsed: nobody answered in time. withdrawn: support took the request back.
    state: oneOf("requested", "active", "declined", "withdrawn", "lapsed", "ended", "expired"),
    organization: record({ organization_id: id("org"), name: text(200) }),
    // Without a project it is about the organization, its projects and its teams.
    project_id: nullable(id("prj")),
    // Emergency access opens this one kind of content and no other. Null: everything in its scope.
    resource: nullable(resource),
    // The only person who can use it.
    staff: colleague,
    purpose,
    minutes,
    requested_at: time,
    lapses_at: time,
    // When it began.
    started_at: nullable(time),
    expires_at: nullable(time),
    ended_at: nullable(time),
    ended_by: nullable(oneOf("customer", "staff", "platform")),
    approval_id: nullable(id("apr")),
    // Emergency access: when the customer hears of it, when they did, and which obligation delays it.
    customer_told: nullable(
      record({ planned_at: time, told_at: nullable(time), delay_reason: nullable(text(500)) }),
    ),
    // What you can do with it at this moment.
    can: list(oneOf("open", "end"), 2),
  }),
);
const reads = { method: "GET", tag, access: "user", status: 200 } as const;
export const listAccess = {
  ...reads,
  id: "listSupportAccess",
  path: "/admin/v1/support/access",
  summary: "List the access of support to customers' content",
  description: "Support sees its own requests, owners, security and auditors see all of them.",
  duty: "support.access.read",
  query: {
    state: oneOf("requested", "active", "declined", "withdrawn", "ended"),
    organization_id: id("org"),
  },
  paged: true,
  response: page("SupportAccessPage", access),
} as const satisfies Operation;
export const getAccess = {
  ...reads,
  id: "getSupportAccess",
  path: "/admin/v1/support/access/{grant_id}",
  summary: "Read a support access",
  description:
    "What was read with it stands in the audit trail: ask there for the entries whose authority is this ID.",
  duty: "support.access.read",
  params: { grant_id },
  response: access,
} as const satisfies Operation;
const does = { method: "POST", tag, access: "user", idempotent: true } as const;
export const requestAccess = {
  ...does,
  id: "requestSupportAccess",
  path: "/admin/v1/support/access",
  summary: "Ask a customer for access",
  description:
    "The owners and security administrators of the organization are asked, and one of them decides. It is for you alone, only for reading, and it ends by itself. Cases and evidence are never part of it.",
  duty: "support.access.request",
  status: 201,
  errors: ["tenant.suspended"],
  body: body({ organization_id: id("org"), project_id: id("prj"), purpose, minutes }, [
    "project_id",
  ]),
  response: access,
} as const satisfies Operation;
export const issueTicket = {
  ...does,
  id: "issueSupportTicket",
  path: "/admin/v1/support/access/{grant_id}/tickets",
  summary: "Get a ticket for an access",
  description:
    "The ticket opens the read-only addresses under /support/v1 of the customer API, sent as a bearer token. It lasts for minutes and ends with your session. It is shown once: a repeated request answers with null.",
  duty: "support.ticket.issue",
  status: 201,
  params: { grant_id },
  errors: ["approval.invalid", "tenant.suspended"],
  response: named(
    "SupportTicket",
    record({
      ticket: nullable({ type: "string", pattern: "^afs_[A-Za-z0-9_-]{43}$", maxLength: 47 }),
      expires_at: time,
      access,
    }),
  ),
} as const satisfies Operation;
export const endAccess = {
  ...does,
  id: "endSupportAccess",
  path: "/admin/v1/support/access/{grant_id}/end",
  summary: "End an access or take back a request",
  description:
    "At once, and for good. Support ends its own, security and super administrators end any. The customer reads it in their trail.",
  duty: "support.access.end",
  status: 200,
  params: { grant_id },
  body: body({ reason }),
  response: settled,
} as const satisfies Operation;
export const requestEmergency = {
  ...does,
  id: "requestEmergencyAccess",
  path: "/admin/v1/support/emergency-access",
  summary: "Ask for access without the customer's consent",
  description:
    "For an emergency that cannot wait. Another person approves it, never you. It is for you alone, for one organization and one kind of content, only for reading, limited in time and never renewed by itself, and cases and evidence are not part of it. project_id narrows projects down to one. The customer is told at once. Only a legal obligation can delay that: name it in delay, with its end. Every such access is looked at again afterwards.",
  duty: "support.access.emergency",
  status: 200,
  errors: ["tenant.suspended"],
  body: body(
    {
      organization_id: id("org"),
      resource,
      project_id: id("prj"),
      minutes,
      reason,
      delay: body({
        until: time,
        obligation: {
          ...text(500, 12),
          description: "The legal obligation that forbids to tell the customer earlier.",
        },
      }),
    },
    ["project_id", "delay"],
  ),
  response: settled,
} as const satisfies Operation;
export const supportOperations = [
  listAccess,
  getAccess,
  requestAccess,
  issueTicket,
  endAccess,
  requestEmergency,
] as const;
