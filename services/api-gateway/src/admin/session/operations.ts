import type { Operation } from "../../api/operation";
import {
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
import { abilities, address, grant } from "../schemas";
const signIn = "Staff authentication",
  account = "Your staff account";
export const startSignIn = {
  id: "startStaffSignIn",
  method: "GET",
  path: "/admin/v1/auth/login",
  tag: signIn,
  summary: "Send the browser to the staff sign-in page",
  description:
    "Open it as a page, not with fetch. When the sign-in is done, the browser returns to `return` on the console with a session cookie. When it fails, it returns to /auth/sign-in with the same `return` and with `error`: cancelled, expired, unavailable, account_disabled or failed. It always asks for the second factor, so it is also the answer to auth.step_up_required: open it with the address of the page that the change was made on, then send the change again with the same Idempotency-Key. add_passkey registers another passkey on the way, and the return address then carries `action` and `action_status` (completed, cancelled or failed).",
  access: "public",
  status: 302,
  cookies: true,
  query: {
    return: { type: "string", minLength: 1, maxLength: 1024 },
    action: oneOf("add_passkey"),
  },
} as const satisfies Operation;
const parameter = { type: "string", maxLength: 2048 } as const;
export const finishSignIn = {
  id: "finishStaffSignIn",
  method: "GET",
  path: "/admin/v1/auth/callback",
  tag: signIn,
  summary: "Finish a sign-in",
  description: "The identity provider sends the browser here. Nothing else calls it.",
  access: "public",
  status: 302,
  cookies: true,
  tolerant: true,
  query: {
    code: parameter,
    state: parameter,
    iss: parameter,
    session_state: parameter,
    error: parameter,
    error_description: parameter,
    kc_action: parameter,
    kc_action_status: parameter,
  },
} as const satisfies Operation;
export const getSession = {
  id: "getStaffSession",
  method: "GET",
  path: "/admin/v1/auth/session",
  tag: signIn,
  summary: "Who is signed in",
  description:
    "Answers 401 when nobody is. The console reads the CSRF token here and sends it as X-CSRF-Token with every request that changes something.",
  access: "user",
  status: 200,
  response: named(
    "StaffSession",
    record({
      staff: record({
        id: id("stf"),
        name: nullable(text(200)),
        email: nullable(address),
      }),
      csrf_token: { type: "string", maxLength: 64 },
      signed_in_at: time,
      // pwd, mfa, or phr for a passkey or a security key.
      acr: nullable(oneOf("pwd", "mfa", "phr")),
      step_up: record({
        // What a change needs, and until when the last use of the second factor covers one.
        acr: oneOf("mfa", "phr"),
        window_seconds: integer(60, 900),
        fresh_until: nullable(time),
      }),
      expires_at: time,
      idle_timeout_seconds: integer(60, 86400),
    }),
  ),
} as const satisfies Operation;
export const receiveLogout = {
  id: "receiveStaffLogout",
  method: "POST",
  path: "/admin/v1/auth/backchannel-logout",
  tag: signIn,
  summary: "Take note that a session ended at the identity provider",
  description: "OpenID Connect Back-Channel Logout. The signed token is the only credential.",
  access: "public",
  status: 200,
  form: true,
  unmetered: true,
  body: {
    type: "object",
    required: ["logout_token"],
    properties: { logout_token: { type: "string", minLength: 1, maxLength: 8192 } },
  },
  errors: ["dependency.unavailable"],
} as const satisfies Operation;
export const signOut = {
  id: "signOutStaff",
  method: "POST",
  path: "/admin/v1/sessions/current/revoke",
  tag: signIn,
  summary: "Sign out",
  description:
    "Send it with fetch, never as a form: the answer carries the next address as data, so the console's policy can keep forms to its own origin. The session is over when the answer arrives. `end_session_url` is null when the identity provider confirmed the end as well. Otherwise open that address as a page; it leads back to /auth/signed-out.",
  access: "user",
  status: 200,
  cookies: true,
  response: named(
    "StaffSignedOut",
    record({ end_session_url: nullable({ type: "string", maxLength: 2048 } as const) }),
  ),
} as const satisfies Operation;
export const getMe = {
  id: "getStaffMe",
  method: "GET",
  path: "/admin/v1/me",
  tag: account,
  summary: "Read who you are and what you may do",
  description:
    "The abilities are for showing and hiding controls. Every request is decided again, and a role that has run out is gone from this list and from every decision at the same moment.",
  access: "user",
  status: 200,
  response: named(
    "StaffMe",
    record({
      id: id("stf"),
      name: nullable(text(200)),
      email: nullable(address),
      roles: list(grant, 9),
      abilities,
      policy_version: text(40),
      created_at: time,
    }),
  ),
} as const satisfies Operation;
export const listMySessions = {
  id: "listMyStaffSessions",
  method: "GET",
  path: "/admin/v1/me/sessions",
  tag: account,
  summary: "List where you are signed in",
  access: "user",
  status: 200,
  paged: true,
  response: page(
    "StaffAccountSessionPage",
    named(
      "StaffAccountSession",
      record({
        id: id("ses"),
        // Such as Firefox on macOS. An address or a place is never recorded.
        device: nullable(text(80)),
        signed_in_at: time,
        last_active_at: time,
        current: flag,
      }),
    ),
  ),
} as const satisfies Operation;
export const endMySession = {
  id: "endMyStaffSession",
  method: "DELETE",
  path: "/admin/v1/me/sessions/{session_id}",
  tag: account,
  summary: "End one of your sessions",
  description: "Your current session is refused with reason current_session. Sign out instead.",
  access: "user",
  status: 204,
  params: { session_id: id("ses") },
  errors: ["resource.not_found", "resource.conflict"],
} as const satisfies Operation;
export const sessionOperations = [
  startSignIn,
  finishSignIn,
  getSession,
  receiveLogout,
  signOut,
  getMe,
  listMySessions,
  endMySession,
] as const;
