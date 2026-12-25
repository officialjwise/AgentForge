import type { Operation } from "../../api/operation";
import {
  body,
  email,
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
import { address, colleague, grant, reason, role, settled } from "../schemas";
const tag = "Staff administration",
  own = "Your staff account";
const staff_id = id("stf");
const params = { staff_id };
// Until when a role is given. An owner's role has no end, the other two elevated roles need one.
const until = nullable({
  ...time,
  description:
    "When the role ends by itself. Required for super_administrator and security_administrator, up to the time that the setting staff.grant.elevated_longest allows. Null for platform_owner.",
} as const);
const status = oneOf("active", "suspended");
const member = named(
  "StaffMember",
  record({
    id: staff_id,
    name: nullable(text(200)),
    email: nullable(address),
    status,
    // Invited and has not signed in yet.
    invited: flag,
    roles: list(grant, 9),
    last_signed_in_at: nullable(time),
    created_at: time,
  }),
);
export const listStaff = {
  id: "listStaff",
  method: "GET",
  path: "/admin/v1/staff",
  tag,
  summary: "List the staff",
  access: "user",
  duty: "staff.read",
  status: 200,
  paged: true,
  query: {
    role,
    status,
    q: text(100),
  },
  response: page("StaffMemberPage", member),
} as const satisfies Operation;
export const authenticator = named(
  "StaffAuthenticator",
  record({
    id: id("atr"),
    kind: oneOf("passkey", "authenticator_app"),
    // The name that the person gave it. The identity provider keeps the key itself.
    label: nullable(text(100)),
    added_at: time,
    // Asked for here, and not yet carried out at the identity provider.
    being_removed: flag,
  }),
);
export const getStaff = {
  id: "getStaffMember",
  method: "GET",
  path: "/admin/v1/staff/{staff_id}",
  tag,
  summary: "Read a member of staff",
  access: "user",
  duty: "staff.read",
  status: 200,
  params,
  response: named(
    "StaffMemberDetail",
    record({
      id: staff_id,
      name: nullable(text(200)),
      email: nullable(address),
      status,
      invited: flag,
      invited_by: nullable(colleague),
      roles: list(grant, 9),
      former_roles: list(
        record({
          role,
          granted_at: time,
          ended_at: time,
          // Null when it ran out by itself.
          ended_by: nullable(colleague),
          reason: nullable(text(500)),
        }),
      ),
      authenticators: list(authenticator, 50),
      active_sessions: integer(0, 1000),
      // What the identity provider still has to do: being_prepared until it has the account.
      account: oneOf("ready", "being_prepared", "failed"),
      last_signed_in_at: nullable(time),
      created_at: time,
    }),
  ),
} as const satisfies Operation;
const governed = {
  tag,
  access: "user",
  status: 200,
  method: "POST",
  idempotent: true,
  response: settled,
} as const;
export const inviteStaff = {
  ...governed,
  id: "inviteStaff",
  path: "/admin/v1/staff/invitations",
  summary: "Invite somebody to the staff",
  description:
    "Asks for a new account with one role. A second person approves it: an owner. When it is carried out, the identity provider sends the address a link for the password and the passkey. An address that was invited and never signed in gets the link again. One that has signed in is refused with reason already_invited; give that person a role instead.",
  duty: ["staff.appoint", "staff.elevate"],
  body: body({ email, name: text(200), role, expires_at: until, reason }, ["expires_at"]),
} as const satisfies Operation;
export const grantRole = {
  ...governed,
  id: "grantStaffRole",
  path: "/admin/v1/staff/{staff_id}/grants",
  summary: "Give a member of staff a role",
  description:
    "Class B for a first role that is not elevated, class C otherwise. Refused with reason role_conflict for roles that nobody may hold together, and with self_grant for yourself. A role that somebody holds until a certain time can be given again for longer. The person's sessions end when it is carried out.",
  duty: ["staff.appoint", "staff.elevate"],
  params,
  body: body({ role, expires_at: until, reason }, ["expires_at"]),
} as const satisfies Operation;
export const revokeRole = {
  ...governed,
  id: "revokeStaffRole",
  path: "/admin/v1/staff/{staff_id}/grants/{grant_id}/revoke",
  summary: "Take a role away",
  description:
    "Carried out at once and reviewed afterwards. The last owner's role stays (reason last_owner), and nobody changes their own roles.",
  duty: "staff.grant.revoke",
  params: { staff_id, grant_id: id("sga") },
  body: body({ reason }),
} as const satisfies Operation;
export const suspendStaff = {
  ...governed,
  id: "suspendStaff",
  path: "/admin/v1/staff/{staff_id}/suspend",
  summary: "Suspend a member of staff",
  description:
    "Carried out at once and reviewed afterwards. Every session ends, their waiting requests are withdrawn and their support access ends. They keep their roles, and none of them counts until they are reinstated.",
  duty: "staff.suspend",
  params,
  body: body({ reason }),
} as const satisfies Operation;
export const reinstateStaff = {
  ...governed,
  id: "reinstateStaff",
  path: "/admin/v1/staff/{staff_id}/reinstate",
  summary: "Reinstate a member of staff",
  description:
    "Class B, or class C for somebody who holds one of the elevated roles. Roles that ran out meanwhile stay gone.",
  duty: ["staff.reinstate", "staff.reinstate.elevated"],
  params,
  body: body({ reason }),
} as const satisfies Operation;
export const revokeStaffSessions = {
  ...governed,
  id: "revokeStaffSessions",
  path: "/admin/v1/staff/{staff_id}/sessions/revoke",
  summary: "End every session of a member of staff",
  description: "Carried out at once and reviewed afterwards. The person can sign in again.",
  duty: "staff.sessions.revoke",
  params,
  body: body({ reason }),
} as const satisfies Operation;
export const resetAuthenticators = {
  ...governed,
  id: "resetStaffAuthenticators",
  path: "/admin/v1/staff/{staff_id}/authenticators/reset",
  summary: "Remove the password and every authenticator of a member of staff",
  description:
    "For somebody who lost their passkeys, or whose account may be in the wrong hands. Class C: a second person has to approve it in every case. Every session ends, and nobody signs in as this person until the identity provider has done the work. If it cannot be done, the account from before may still work, so suspend the person first when somebody else may be in it. The person gets a new account at the identity provider and a link for a new password and a new passkey. The account from before is deleted, so nothing that was registered, sent or left open for it works any more. Somebody who is suspended stays so and gets the link when they are reinstated.",
  duty: "staff.authenticators.reset",
  params,
  body: body({ reason }),
} as const satisfies Operation;
export const listMyAuthenticators = {
  id: "listMyAuthenticators",
  method: "GET",
  path: "/admin/v1/me/authenticators",
  tag: own,
  summary: "List your passkeys and authenticator apps",
  description:
    "As the identity provider reported them last. A sign-in with action=add_passkey registers another passkey.",
  access: "user",
  status: 200,
  response: named("StaffAuthenticators", record({ data: list(authenticator, 50) })),
} as const satisfies Operation;
export const removeMyAuthenticator = {
  id: "removeMyAuthenticator",
  method: "DELETE",
  path: "/admin/v1/me/authenticators/{authenticator_id}",
  tag: own,
  summary: "Remove one of your passkeys or authenticator apps",
  description:
    "The identity provider removes it within a few seconds. Your last passkey stays (reason last_authenticator): register another one first.",
  access: "user",
  duty: "authenticator.manage",
  status: 200,
  idempotent: true,
  params: { authenticator_id: id("atr") },
  response: settled,
} as const satisfies Operation;
export const staffOperations = [
  listStaff,
  inviteStaff,
  getStaff,
  grantRole,
  revokeRole,
  suspendStaff,
  reinstateStaff,
  revokeStaffSessions,
  resetAuthenticators,
  listMyAuthenticators,
  removeMyAuthenticator,
] as const;
