import type { Operation } from "../../api/operation";
import {
  change,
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
  revision,
  text,
  time,
} from "../../api/schema";
const signIn = "Sign-in",
  account = "Your account";
// What a person can do about their account at the identity provider, and its name for it.
export const actions = {
  update_profile: "UPDATE_PROFILE",
  update_email: "UPDATE_EMAIL",
  update_password: "UPDATE_PASSWORD",
  add_authenticator: "CONFIGURE_TOTP",
  add_passkey: "webauthn-register",
  replace_recovery_codes: "CONFIGURE_RECOVERY_AUTHN_CODES",
  link_google: "idp_link:google",
  link_github: "idp_link:github",
} as const;
export const startSignIn = {
  id: "startSignIn",
  method: "GET",
  path: "/api/v1/auth/login",
  tag: signIn,
  summary: "Send the browser to the sign-in page",
  description:
    "Open it as a page, not with fetch. When the sign-in is done, the browser returns to `return` with a session cookie. When it fails, it returns to /auth/sign-in with `error`: cancelled, expired, unavailable, account_disabled, registration_closed or failed. After an `action`, the return address carries `action` and `action_status` (completed, cancelled or failed).",
  access: "public",
  status: 302,
  cookies: true,
  query: {
    return: { type: "string", minLength: 1, maxLength: 1024 },
    login_hint: email,
    provider: oneOf("google", "github"),
    // create: open the registration. login: ask again even if the provider still knows the person.
    prompt: oneOf("create", "login"),
    // mfa: insist on a second factor now. It is the answer to auth.step_up_required.
    acr: oneOf("mfa"),
    action: oneOf(...(Object.keys(actions) as (keyof typeof actions)[])),
  },
} as const satisfies Operation;
const parameter = { type: "string", maxLength: 2048 } as const;
export const finishSignIn = {
  id: "finishSignIn",
  method: "GET",
  path: "/api/v1/auth/callback",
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
export const listSignInMethods = {
  id: "listSignInMethods",
  method: "GET",
  path: "/api/v1/auth/providers",
  tag: signIn,
  summary: "Which ways to sign in are offered",
  access: "public",
  status: 200,
  response: named(
    "SignInMethods",
    record({
      methods: list(
        record({ id: oneOf("password", "google", "github", "sso"), available: flag }),
        10,
      ),
      self_registration: flag,
    }),
  ),
} as const satisfies Operation;
// A stored address is shown as it is, even where a request would not accept it.
const address = { type: "string", maxLength: 254 } as const;
export const getSession = {
  id: "getSession",
  method: "GET",
  path: "/api/v1/auth/session",
  tag: signIn,
  summary: "Who is signed in",
  description:
    "Answers 401 when nobody is. A page reads the CSRF token here and sends it as X-CSRF-Token with every request that changes something. The token, the end and the idle time are null for a request with an access token.",
  access: "user",
  status: 200,
  response: named(
    "Session",
    record({
      user: record({
        id: id("usr"),
        name: nullable(text(200)),
        display_name: nullable(text(100)),
        email: nullable(address),
        email_verified: flag,
      }),
      csrf_token: nullable({ type: "string", maxLength: 64 } as const),
      signed_in_at: nullable(time),
      // The last time a second factor was used in this session.
      second_factor_at: nullable(time),
      expires_at: nullable(time),
      idle_timeout_seconds: nullable(integer(60, 86400)),
    }),
  ),
} as const satisfies Operation;
export const receiveLogout = {
  id: "receiveLogout",
  method: "POST",
  path: "/api/v1/auth/backchannel-logout",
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
  always: true,
} as const satisfies Operation;
export const signOut = {
  id: "signOut",
  method: "POST",
  path: "/api/v1/sessions/current/revoke",
  tag: signIn,
  summary: "Sign out",
  description:
    "Ends this sign-in everywhere it was used, including a command line that was approved in this browser. `end_session_url` is null when the identity provider confirmed the end. Otherwise send the browser there.",
  access: "user",
  status: 200,
  cookies: true,
  response: named(
    "SignedOut",
    record({ end_session_url: nullable({ type: "string", maxLength: 2048 } as const) }),
  ),
  always: true,
} as const satisfies Operation;

const profile = {
  display_name: nullable(text(100)),
  title: nullable(text(100)),
  time_zone: nullable(text(64)),
  last_organization_id: nullable(id("org")),
} as const;
const me = named(
  "Me",
  record({
    id: id("usr"),
    name: nullable(text(200)),
    email: nullable(address),
    email_verified: flag,
    ...profile,
    revision,
    created_at: time,
    updated_at: time,
  }),
);
export const getMe = {
  id: "getMe",
  method: "GET",
  path: "/api/v1/me",
  tag: account,
  summary: "Read your profile",
  description:
    "Name and email belong to the identity provider. Change them with an `action` of the sign-in.",
  access: "user",
  status: 200,
  response: me,
} as const satisfies Operation;
export const updateMe = {
  id: "updateMe",
  method: "PATCH",
  path: "/api/v1/me",
  tag: account,
  summary: "Change your profile",
  description:
    "Null clears a member. The time zone is an IANA name. The last organization only decides what opens first and must be one of yours.",
  access: "user",
  status: 200,
  body: named("UpdateMe", change(profile)),
  response: me,
  revision: true,
} as const satisfies Operation;
export const listMySessions = {
  id: "listMySessions",
  method: "GET",
  path: "/api/v1/me/sessions",
  tag: account,
  summary: "List where you are signed in",
  access: "user",
  status: 200,
  paged: true,
  response: page(
    "AccountSessionPage",
    named(
      "AccountSession",
      record({
        id: id("ses"),
        clients: {
          ...list({ type: "string", maxLength: 64 } as const, 8),
          description:
            "The client ID of every application that used this sign-in, the first one first: forge-web is a browser, forge-cli the command line. Expect others. A list to choose words from, not to show.",
        },
        device: {
          ...nullable(text(80)),
          description:
            "A short description made to be shown as it is, such as Firefox on macOS. Null when the application did not say. An address or a place is never recorded.",
        },
        second_factor: flag,
        signed_in_at: time,
        last_active_at: time,
        current: flag,
      }),
    ),
  ),
} as const satisfies Operation;
export const endMySession = {
  id: "endMySession",
  method: "DELETE",
  path: "/api/v1/me/sessions/{session_id}",
  tag: account,
  summary: "End one of your sessions",
  description: "Your current session is refused with reason current_session. Sign out instead.",
  access: "user",
  status: 204,
  recent: true,
  params: { session_id: id("ses") },
  errors: ["resource.not_found", "resource.conflict"],
  always: true,
} as const satisfies Operation;
export const endOtherSessions = {
  id: "endOtherSessions",
  method: "POST",
  path: "/api/v1/me/sessions/revoke-others",
  tag: account,
  summary: "End every session except this one",
  access: "user",
  status: 204,
  recent: true,
  always: true,
} as const satisfies Operation;
export const identityOperations = [
  startSignIn,
  finishSignIn,
  listSignInMethods,
  getSession,
  receiveLogout,
  signOut,
  getMe,
  updateMe,
  listMySessions,
  endMySession,
  endOtherSessions,
] as const;
