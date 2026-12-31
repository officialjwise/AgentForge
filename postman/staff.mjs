// What the staff collection adds to the contracts: the order of the folders, realistic bodies, and the
// workflows with the exact answer that each step has to give. It is no part of what customers get.
import { exampleId, published } from "./contract.mjs";

const issuer = "http://localhost:58080/realms/agentforge-staff";

export const name = "AgentForge staff API";
export const about = [
  "For the platform's own staff: the administration API as published in `packages/contracts/openapi/administration.v1.json`, and what support can read of a customer, in `packages/contracts/openapi/support.v1.json`. This file is generated: change `postman/staff.mjs` or a contract and run `pnpm postman:build`. Do not give it to customers.",
  "**Reference** has every operation once. **Workflows** shows what the staff do, step by step.",
  "Choose the environment *AgentForge staff, local* first. `pnpm postman:sign-in staff` writes a private copy of it with a session for each synthetic member of staff and the IDs of the example data. `postman/README.md` explains the rest.",
  "The administration takes a browser session and nothing else: no access token of anybody opens it. Every change needs a second factor from the last five minutes. After that it answers 401 `auth.step_up_required`: run `pnpm postman:sign-in staff` again and import the file again.",
  "Every operation can also answer 400 `request.malformed`, 413 `request.too_large`, 415 `request.unsupported_media_type`, 429 `rate_limit.exceeded` with `Retry-After`, 500 `internal.error` and 502 `dependency.unavailable`.",
].join("\n\n");

export const signIn = "pnpm postman:sign-in staff";
export const order =
  "What the staff do, step by step, with the exact answer that each step has to give. Run the folder in order. The people are the synthetic staff of the local identity stack, and each has one role: petra and otto own the platform, sam is super administrator, ines looks after infrastructure, selma and simon after security, fiona after finance, aiko after AI operations, rene after releases, sunny does support, and pavel is the auditor.";
// How a browser says who it is, and the variable with the address of the console.
export const session = { cookie: "__Host-af_staff_session", origin: "console_origin" };
export const auth = { type: "noauth" };

const flag = (setting_key, value) => ({
  operation: "changePlatformSetting",
  path: { setting_key },
  body: { value, reason: "Agreed in the weekly meeting." },
});
export const folders = {
  "Health and readiness": {
    about: "For the platform that runs the API. They need no credentials.",
    operations: ["live", "health", "ready"],
  },
  "Staff authentication": {
    about:
      "Staff sign in at a realm of their own, always with a second factor. The console sends the browser to the first address and gets a session cookie back. A sign-in in progress is a page and not a request, so Postman cannot do it alone: workflow 1 shows how.",
    operations: [
      "startStaffSignIn",
      "finishStaffSignIn",
      "getStaffSession",
      "receiveStaffLogout",
      "signOutStaff",
    ],
    variants: [
      {
        name: "Prove the second factor again",
        operation: "startStaffSignIn",
        query: { return: "/approvals" },
        note: "The answer to `auth.step_up_required`. Afterwards the console sends the same change again with the same `Idempotency-Key`.",
      },
      {
        name: "Register another passkey",
        operation: "startStaffSignIn",
        query: { action: "add_passkey", return: "/access" },
        note: "Needs a browser that supports passkeys. It returns with `action` and `action_status`.",
      },
    ],
  },
  "Your staff account": {
    about: "What concerns only yourself.",
    operations: [
      "getStaffMe",
      "listMyStaffSessions",
      "endMyStaffSession",
      "listMyAuthenticators",
      "removeMyAuthenticator",
    ],
  },
  "Staff administration": {
    about:
      "Who belongs to the staff and which role they have. A role is always given by two people. Suspending somebody takes one, and somebody else looks at it afterwards.",
    operations: [
      "listStaff",
      "inviteStaff",
      "getStaffMember",
      "grantStaffRole",
      "revokeStaffRole",
      "suspendStaff",
      "reinstateStaff",
      "revokeStaffSessions",
      "resetStaffAuthenticators",
    ],
    variants: [
      {
        name: "Who holds a role",
        operation: "listStaff",
        query: { role: "security_administrator" },
        note: "A role that has run out does not count.",
      },
    ],
  },
  "Platform approvals": {
    about:
      "A request of class B or C waits here for somebody else. Nobody decides about their own request or about something they gain from, whatever their role is.",
    operations: ["listApprovals", "getApproval", "approve", "reject", "cancel"],
    variants: [
      {
        name: "What waits for you",
        operation: "listApprovals",
        query: { view: "to_decide" },
        note: "Only requests that your roles can decide about.",
      },
      {
        name: "What you asked for",
        operation: "listApprovals",
        query: { view: "mine" },
        note: "Whatever has become of it.",
      },
    ],
  },
  Reviews: {
    about:
      "Whatever took effect at once is looked at by somebody else afterwards, and so are the roles that count at the moment.",
    operations: ["listReviews", "completeReview", "listStaffAccess"],
  },
  "Organization administration": {
    about:
      "Names, contacts and the state of an organization, never its content: no project, no case, no evidence.",
    operations: [
      "listCustomerOrganizations",
      "getCustomerOrganization",
      "getOrganizationDiagnostics",
      "suspendOrganization",
      "reinstateOrganization",
    ],
  },
  "Customer accounts": {
    operations: [
      "listCustomerUsers",
      "getCustomerUser",
      "disableUser",
      "reinstateUser",
      "revokeUserSessions",
      "resetUserMfa",
    ],
  },
  "Data requests": {
    about:
      "Records that a customer asked for their data or its deletion. Nothing is deleted here: a deletion stays blocked until legal holds can be checked.",
    operations: ["listDataRequests", "openDataRequest"],
  },
  Configuration: {
    about:
      "Every value has a history, and going back to an old one adds a new revision. How strict a change is depends on its direction: tightening a policy takes effect at once, loosening it takes somebody else.",
    operations: [
      "listPlatformSettings",
      "comparePlatformConfiguration",
      "getPlatformSetting",
      "listPlatformSettingRevisions",
      "previewPlatformSetting",
      "changePlatformSetting",
      "rollBackPlatformSetting",
    ],
    variants: [
      {
        name: "Switch a feature off",
        ...flag("feature.personal_workspaces", false),
        note: "A routine change: it takes effect at once.",
      },
      {
        name: "Switch a sensitive feature off",
        ...flag("feature.support_access", false),
        note: "Class B: a security administrator has to agree.",
      },
    ],
  },
  "Notices and maintenance": {
    operations: ["listPlatformNotices", "publishPlatformNotice", "withdrawPlatformNotice"],
    variants: [
      {
        name: "Pause the changes of customers",
        ...flag("maintenance.customer_changes", true),
        note: "Customers can still read, and end sessions and access. Everything else answers 503 `service.unavailable` with reason `maintenance`. Send it again with `false` to end the pause.",
      },
    ],
  },
  "Administrative audit": {
    about:
      "Every decision about a request of the staff, allowed or refused, in a chain of hashes. `pnpm audit:verify` checks an export without the platform.",
    operations: [
      "listPlatformAuditEntries",
      "getPlatformAuditEntry",
      "verifyPlatformAuditTrail",
      "requestPlatformAuditExport",
      "listPlatformAuditExports",
      "downloadPlatformAuditExport",
      "listPlatformFindings",
      "closePlatformFinding",
    ],
    variants: [
      {
        name: "What was refused",
        operation: "listPlatformAuditEntries",
        query: { outcome: "denied" },
        note: "Refused attempts are recorded like successful ones.",
      },
      {
        name: "Everything about one organization",
        operation: "listPlatformAuditEntries",
        query: { organization_id: "{{org_id}}" },
        note: "What the staff did about it. The organization reads the same in its own trail.",
      },
    ],
  },
  "Delegated access": {
    about:
      "Support sees nothing of a customer until the customer agrees. Then one person can read what the request names, for as long as it says.",
    operations: [
      "listSupportAccess",
      "getSupportAccess",
      "requestSupportAccess",
      "issueSupportTicket",
      "endSupportAccess",
    ],
  },
  "What support can read": {
    about:
      "At the customer API (`support_url`), with the ticket of an access that is running. Nothing here changes anything, and there is no address for cases, evidence, members or secrets.",
    operations: [
      "getDelegatedAccess",
      "getDelegatedOrganization",
      "listDelegatedTeams",
      "listDelegatedProjects",
      "getDelegatedProject",
    ],
  },
  "Break-glass operations": {
    about:
      "Access without the customer's agreement, for an emergency. It always takes two people, opens one kind of content of one organization, ends by itself, and the customer is told. It is refused until the owner of the platform has decided how long it may last.",
    operations: ["requestEmergencyAccess"],
    variants: [
      {
        name: "Every emergency access so far",
        operation: "listPlatformAuditEntries",
        query: { action: "support.access.emergency" },
        note: "Asked for, approved and refused.",
      },
    ],
  },
  "Administrative overview": {
    about:
      "Figures come from the database at the moment of the request. What a later phase will bring says so and has no figure.",
    operations: [
      "getPlatformOverview",
      "listPlatformServices",
      "listProtectiveControls",
      "getEvidenceHealth",
    ],
  },
  "Bootstrap and recovery": {
    about:
      "The first owner and the recovery of a lost one are commands on the deployment, never requests: `pnpm admin:bootstrap` and `pnpm admin:recovery`. The staff can see them here, and an owner can stop a recovery.",
    operations: ["getGovernanceReadiness", "listRecoveries", "cancelRecovery"],
  },
};

// The same parameter means a role in one address and an access of support in the others.
export const paths = { revokeStaffRole: { grant_id: "{{role_grant_id}}" } };
export const bodies = {
  receiveStaffLogout: { logout_token: "a signed notice of the identity provider" },
  inviteStaff: {
    email: "kwesi.boateng@staff.agentforge.test",
    name: "Kwesi Boateng",
    role: "customer_support_agent",
    reason: "Joins the support team in January.",
  },
  grantStaffRole: {
    role: "customer_support_agent",
    reason: "Moves to the support team in January.",
  },
  revokeStaffRole: { reason: "Moved to another team." },
  suspendStaff: { reason: "Their laptop was stolen this morning." },
  reinstateStaff: { reason: "The laptop is replaced and the account was checked." },
  revokeStaffSessions: { reason: "A session was left open on a shared computer." },
  resetStaffAuthenticators: { reason: "Lost the phone with the authenticator app." },
  approve: { comment: "Discussed in the weekly meeting." },
  reject: { reason: "Not before the training is done." },
  cancel: { comment: "No longer needed." },
  completeReview: { result: "in_order", note: "Checked with the team lead." },
  suspendOrganization: { reason: "The owner reports that the account was taken over." },
  reinstateOrganization: { reason: "The owner has the account back." },
  disableUser: { reason: "Sign-ins from a device that the person does not know." },
  reinstateUser: { reason: "The person was identified in a call." },
  revokeUserSessions: { reason: "The person lost a laptop on a train." },
  resetUserMfa: { reason: "The person lost the phone and was identified in a call." },
  openDataRequest: {
    kind: "export",
    organization_id: exampleId("org"),
    reason: "The owner asked for it in writing.",
  },
  previewPlatformSetting: { value: 5 },
  changePlatformSetting: { value: 5, reason: "Shorter invitations for the time of the review." },
  rollBackPlatformSetting: { revision: 1, reason: "The review is over." },
  publishPlatformNotice: {
    kind: "announcement",
    title: "Planned maintenance",
    message: "On Saturday between 06:00 and 07:00 UTC changes are paused. Reading works as usual.",
    reason: "Announces the maintenance of the database.",
  },
  withdrawPlatformNotice: { reason: "The maintenance was moved." },
  requestPlatformAuditExport: {
    first_sequence: 1,
    last_sequence: 200,
    with_reasons: false,
    reason: "Asked for by the external review.",
  },
  closePlatformFinding: { note: "The record was delivered by hand after the outage." },
  requestSupportAccess: {
    organization_id: exampleId("org"),
    purpose: "The projects page stays empty since a role was changed.",
    minutes: 60,
  },
  endSupportAccess: { reason: "The problem is solved." },
  requestEmergencyAccess: {
    organization_id: exampleId("org"),
    resource: "projects",
    minutes: 5,
    reason: "Nobody of the customer can be reached during an incident.",
  },
  cancelRecovery: { reason: "Nobody of us asked for it." },
};
export const queries = {
  startStaffSignIn: { return: "/overview" },
  finishStaffSignIn: { code: "{{run_code}}", state: "{{run_state}}", iss: "{{issuer}}" },
  comparePlatformConfiguration: { since: "2026-12-01T00:00:00Z" },
};
export const notes = {
  signOutStaff:
    "Sent with fetch. `end_session_url` is an address to open as a page, and usually null because the identity provider was told as well.",
  approve: "The answer has the state `approved` while the identity provider still has work to do.",
  issueSupportTicket: "Put the ticket into `ticket`. It is shown once.",
  verifyPlatformAuditTrail:
    "At most 1,000 entries at a time. Continue with `after` and `after_hash` from `last`.",
};
// What the examples in the reference say. They are made up.
const settled = (outcome, target, more = {}) => ({
  outcome,
  target,
  approval_id: outcome === "proposed" ? exampleId("apr") : null,
  review_id: null,
  held_until: null,
  ...more,
});
const reviewed = { review_id: exampleId("rvw") };
const member = { type: "staff", id: exampleId("stf") };
const organization = { type: "organization", id: exampleId("org") };
const user = { type: "user", id: exampleId("usr") };
const setting = { type: "setting", id: "customer.invitation.expiry" };
const notice = { type: "notice", id: exampleId("ntc") };
export const answers = {
  inviteStaff: settled("proposed", member),
  grantStaffRole: settled("proposed", member),
  revokeStaffRole: settled("executed", member, reviewed),
  suspendStaff: settled("executed", member, reviewed),
  reinstateStaff: settled("proposed", member),
  revokeStaffSessions: settled("executed", member, reviewed),
  resetStaffAuthenticators: settled("proposed", member),
  removeMyAuthenticator: settled("executed", { type: "authenticator", id: exampleId("atr") }),
  suspendOrganization: settled("executed", organization, reviewed),
  reinstateOrganization: settled("proposed", organization),
  disableUser: settled("executed", user, reviewed),
  reinstateUser: settled("proposed", user),
  revokeUserSessions: settled("executed", user, reviewed),
  resetUserMfa: settled("proposed", user),
  openDataRequest: settled("proposed", organization),
  changePlatformSetting: settled("executed", setting, reviewed),
  rollBackPlatformSetting: settled("proposed", setting),
  publishPlatformNotice: settled("executed", notice),
  withdrawPlatformNotice: settled("executed", notice),
  requestPlatformAuditExport: settled("proposed", { type: "audit_export", id: exampleId("aex") }),
  endSupportAccess: settled("executed", { type: "support_access", id: exampleId("sup") }, reviewed),
  requestEmergencyAccess: settled("proposed", organization),
  cancelRecovery: settled("executed", { type: "recovery", id: exampleId("rcv") }, reviewed),
};
export const examples = {
  name: "Kwesi Boateng",
  email: "kwesi.boateng@staff.agentforge.test",
  role: "customer_support_agent",
  title: "Invitations of customers",
  description: "How long an invitation can be accepted. No organization can allow more.",
  purpose: "The projects page stays empty since a role was changed.",
  message: "On Saturday between 06:00 and 07:00 UTC changes are paused.",
  policy_version: published("authz/platform-matrix.v1.json").policy_version,
  action: "organization.suspend",
  operation: "suspendOrganization",
  key: "customer.invitation.expiry",
  value: 7,
  default_value: 7,
  minimum: 1,
  maximum: 7,
  unit: "days",
  label: "Work phone",
  device: "Firefox on macOS",
  actor_id: exampleId("stf"),
  target_id: exampleId("org"),
  target_type: "organization",
  issuer,
  end_session_url: issuer + "/protocol/openid-connect/logout",
};

const refuse = (code, detail = {}) => ({ code, ...detail });
const denied = refuse("auth.forbidden");
const missing = refuse("resource.not_found");
const conflict = (reason) => refuse("resource.conflict", { reason });
const own = refuse("policy.separation_of_duties", { reason: "own_request" });
const invalid = (reason) => refuse("approval.invalid", { reason });
const outcome = (what) => ["outcome", what];
const state = (what) => ["state", what];
const hook = (what) => ({ hook: what });
const cookie = "__Host-af_staff_session";
// Asking somebody else: the answer names the request.
const asks = {
  check: { "It waits for somebody else": outcome("proposed") },
  save: { run_approval_id: "approval_id" },
};
// Done at once, and somebody else has to look at it.
const acts = {
  check: { "It counts at once": outcome("executed") },
  save: { run_review_id: "review_id" },
};
const reading = (setting_key) => ({
  op: "getPlatformSetting",
  path: { setting_key },
});
const version = { save: { run_etag: "header:ETag" } };
// The same request again until the program in the background has done its part.
const done = (session, name = "The identity provider has done its part") => ({
  name,
  op: "getApproval",
  session,
  check: { "It is done": state("executed") },
  note: "The relay does it within seconds. Send this request again until the state is `executed`.",
});
const looked = (name, session = "petra") => ({
  name,
  op: "completeReview",
  session,
  body: { result: "in_order", note: "Looked at in workflow run {{run}}." },
  check: { "It is off the list": ["result", "in_order"] },
});
const invitations = "customer.invitation.expiry";
const sensitive = "feature.support_access";
const feature = "feature.personal_workspaces";
const pause = "maintenance.customer_changes";
const harbor = { q: "harbor-systems" };

export const workflows = [
  {
    name: "Sign in to the console and sign out",
    about:
      "The console sends the browser to the staff sign-in page. It comes back with a session, and the session alone gives no right at all.",
    who: "somebody of the staff",
    leaves: "nothing: the session ends in the last step",
    manual:
      "Step 1 puts the address of the page into `run_page`. Open it in a private window and sign in as one of the synthetic staff (`pnpm identity:users`, `pnpm identity:credentials <email>`, `pnpm identity:otp <email>`). The browser stops at an address that starts with `http://127.0.0.1:3302/admin/v1/auth/callback`. Copy its `code` and `state` into `run_code` and `run_state`, and run step 2 within a minute. With the console running, the browser finishes by itself.",
    steps: [
      {
        name: "Ask for the sign-in page",
        op: "startStaffSignIn",
        query: { return: "/overview" },
        check: {
          "The page belongs to the staff's realm": [
            `=pm.response.headers.get("Location").startsWith(pm.environment.get("issuer") + "/")`,
          ],
          "The request carries its proof": [
            `=/code_challenge_method=S256/.test(pm.response.headers.get("Location"))`,
          ],
          "And it asks for a second factor": [
            `=/[?&]acr_values=(mfa|phr)(&|$)/.test(pm.response.headers.get("Location"))`,
          ],
        },
        save: { run_page: "header:Location", run_sign_in_cookie: "cookie:__Host-af_staff_login_" },
        ...hook("newcomer"),
      },
      {
        name: "Come back with the code",
        op: "finishStaffSignIn",
        query: { code: "{{run_code}}", state: "{{run_state}}", iss: "{{issuer}}" },
        cookie: "{{run_sign_in_cookie}}",
        needs: ["run_code"],
        unless: "Sign in in a browser first, as the description says.",
        check: {
          "The browser goes on to the page it came from": [
            `=pm.response.headers.get("Location") === pm.environment.get("console_origin") + "/overview"`,
          ],
        },
        save: { run_session: "cookie:" + cookie },
      },
      {
        name: "Who is signed in",
        op: "getStaffSession",
        cookie: "{{run_session}}",
        needs: ["run_session"],
        check: {
          "A password alone is not enough": [`=pm.response.json().acr !== "pwd"`],
          "The use of the factor still counts": [
            `=Date.parse(pm.response.json().step_up.fresh_until) > Date.now()`,
          ],
        },
        save: { run_csrf: "csrf_token" },
      },
      {
        name: "Somebody new has no role",
        op: "getStaffMe",
        cookie: "{{run_session}}",
        needs: ["run_newcomer"],
        unless: "Only the automated run has somebody without a role.",
        check: { "No role": ["roles", []], "And nothing they may do": ["abilities", []] },
      },
      {
        name: "And cannot even look around",
        op: "listPlatformServices",
        cookie: "{{run_session}}",
        needs: ["run_newcomer"],
        unless: "Only the automated run has somebody without a role.",
        expect: denied,
      },
      {
        name: "The same code does not work twice",
        op: "finishStaffSignIn",
        query: { code: "{{run_code}}", state: "{{run_state}}", iss: "{{issuer}}" },
        cookie: "{{run_sign_in_cookie}}",
        needs: ["run_code"],
        check: {
          "The browser is sent to the sign-in page with an error": [
            `=/\\/auth\\/sign-in\\?.*error=/.test(pm.response.headers.get("Location"))`,
          ],
        },
      },
      {
        name: "Where they are signed in",
        op: "listMyStaffSessions",
        cookie: "{{run_session}}",
        needs: ["run_session"],
        save: { run_session_id: "value:pm.response.json().data.find((s) => s.current).id" },
      },
      {
        name: "The current session ends by signing out, not here",
        op: "endMyStaffSession",
        cookie: "{{run_session}}",
        headers: [{ key: "X-CSRF-Token", value: "{{run_csrf}}" }],
        needs: ["run_session"],
        expect: conflict("current_session"),
      },
      {
        name: "Without the CSRF token nothing changes",
        op: "signOutStaff",
        cookie: "{{run_session}}",
        needs: ["run_session"],
        expect: refuse("auth.csrf_invalid"),
      },
      {
        name: "Sign out",
        op: "signOutStaff",
        cookie: "{{run_session}}",
        headers: [{ key: "X-CSRF-Token", value: "{{run_csrf}}" }],
        needs: ["run_session"],
        check: {
          "The next address is data, not a redirect": [
            `=pm.response.json().end_session_url === null || pm.response.json().end_session_url.startsWith(pm.environment.get("issuer") + "/")`,
          ],
        },
      },
      {
        name: "The session has ended",
        op: "getStaffSession",
        cookie: "{{run_session}}",
        needs: ["run_session"],
        expect: refuse("auth.session_revoked"),
      },
    ],
  },
  {
    name: "Prove the second factor again",
    about:
      "A use of the second factor covers changes for five minutes. After that a change is refused, the person confirms who they are, and the console sends the same change again with the same key. It happens once.",
    who: "sam",
    leaves: "a notice that was shown for a moment and withdrawn",
    manual:
      "Wait five minutes after `pnpm postman:sign-in staff`, so step 2 is refused. Step 3 puts the address of the page into `run_page`: open it in a browser in which sam is signed in, and continue as in workflow 1.",
    steps: [
      {
        name: "How long the factor counts",
        op: "getStaffSession",
        session: "sam",
        check: { "Five minutes": ["step_up.window_seconds", 300] },
        ...hook("wait"),
      },
      {
        name: "Too late for a change",
        op: "publishPlatformNotice",
        session: "sam",
        body: {
          kind: "announcement",
          title: "Synthetic notice {{run}}",
          message: "Written by a workflow of the staff collection.",
          reason: "Shows how a change is confirmed.",
        },
        expect: refuse("auth.step_up_required"),
        check: {
          "The answer says which factor it takes": [
            `=/acr_values="(mfa|phr)"/.test(pm.response.headers.get("WWW-Authenticate"))`,
          ],
        },
        save: { run_key: `value:pm.variables.get("idempotency_key")` },
      },
      {
        name: "Where the console sends the browser",
        op: "startStaffSignIn",
        query: { return: "/configuration" },
        save: { run_page: "header:Location", run_sign_in_cookie: "cookie:__Host-af_staff_login_" },
        ...hook("confirm"),
      },
      {
        name: "Come back in the same browser",
        op: "finishStaffSignIn",
        query: { code: "{{run_code}}", state: "{{run_state}}", iss: "{{issuer}}" },
        cookie: `{{run_sign_in_cookie}}; ${cookie}={{session_sam}}`,
        save: {
          session_sam: `value:pm.response.headers
  .filter((h) => h.key.toLowerCase() === "set-cookie" && h.value.startsWith("${cookie}="))
  .map((h) => h.value.split(";")[0].slice("${cookie}=".length))
  .find(Boolean)`,
        },
      },
      {
        name: "The factor is fresh again",
        op: "getStaffSession",
        session: "sam",
        check: {
          "It counts from now on": [
            `=Date.parse(pm.response.json().step_up.fresh_until) > Date.now() + 200000`,
          ],
        },
        save: { csrf_sam: "csrf_token" },
      },
      {
        name: "The same change with the same key",
        op: "publishPlatformNotice",
        session: "sam",
        before: [`pm.variables.set("idempotency_key", pm.environment.get("run_key"));`],
        body: {
          kind: "announcement",
          title: "Synthetic notice {{run}}",
          message: "Written by a workflow of the staff collection.",
          reason: "Shows how a change is confirmed.",
        },
        check: { "Now it counts": outcome("executed") },
        save: { run_notice_id: "target.id" },
      },
      {
        name: "And once more, as after a lost connection",
        op: "publishPlatformNotice",
        session: "sam",
        again: true,
        body: {
          kind: "announcement",
          title: "Synthetic notice {{run}}",
          message: "Written by a workflow of the staff collection.",
          reason: "Shows how a change is confirmed.",
        },
        check: {
          "It is the former answer": [`=pm.response.headers.get("Idempotent-Replayed") === "true"`],
          "About the same notice": [
            `=pm.response.json().target.id === pm.environment.get("run_notice_id")`,
          ],
        },
      },
      {
        name: "The same key for something else",
        op: "publishPlatformNotice",
        session: "sam",
        again: true,
        body: {
          kind: "announcement",
          title: "Another notice {{run}}",
          message: "Written by a workflow of the staff collection.",
          reason: "Shows how a change is confirmed.",
        },
        expect: refuse("idempotency.key_reused"),
      },
      {
        name: "Take the notice back",
        op: "withdrawPlatformNotice",
        session: "sam",
        body: { reason: "It was only an example." },
        check: { "It is gone": outcome("executed") },
      },
    ],
  },
  {
    name: "What each role can see",
    about:
      "Nine roles, and none of them opens the content of a customer. Whatever is refused stands in the audit trail.",
    who: "petra, sunny, pavel, fiona and ines",
    leaves: "entries in the audit trail",
    steps: [
      {
        name: "Petra owns the platform",
        op: "getStaffMe",
        session: "petra",
        check: {
          "One of the owners": [
            `=pm.response.json().roles.some((r) => r.role === "platform_owner")`,
          ],
          "That opens no evidence": [
            `=!pm.response.json().abilities.some((a) => a.action === "evidence.read")`,
          ],
        },
      },
      {
        name: "Sunny does support",
        op: "getStaffMe",
        session: "sunny",
        check: {
          "Support can ask a customer": [
            `=pm.response.json().abilities.some((a) => a.action === "support.access.request" && a.can.includes("consent"))`,
          ],
          "And suspend nobody": [
            `=!pm.response.json().abilities.some((a) => a.action === "organization.suspend")`,
          ],
        },
      },
      { name: "Sunny does not see the staff", op: "listStaff", session: "sunny", expect: denied },
      {
        name: "Pavel, the auditor, does",
        op: "listStaff",
        session: "pavel",
        query: { q: "sam.super" },
        check: { "Exactly one person": [`=pm.response.json().data.length === 1`] },
        save: { run_staff_id: "data[0].id" },
      },
      {
        name: "And changes nothing",
        op: "suspendStaff",
        session: "pavel",
        body: { reason: "An auditor only reads." },
        expect: denied,
      },
      {
        name: "Fiona looks after finance and sees no configuration",
        op: "listPlatformSettings",
        session: "fiona",
        expect: denied,
      },
      { name: "Ines does", op: "listPlatformSettings", session: "ines" },
      {
        name: "Without a session nobody sees anything",
        op: "getPlatformOverview",
        expect: refuse("auth.unauthenticated"),
      },
      {
        name: "A token is no way in",
        op: "getStaffMe",
        bearer: "not-a-token",
        expect: refuse("auth.unauthenticated"),
      },
      {
        name: "A change from another website",
        op: "withdrawPlatformNotice",
        session: "ines",
        origin: "https://example.com",
        path: { notice_id: exampleId("ntc") },
        body: { reason: "Sent by somebody else's page." },
        expect: refuse("auth.csrf_invalid"),
      },
      {
        name: "Only JSON is read",
        op: "withdrawPlatformNotice",
        session: "ines",
        headers: [{ key: "Content-Type", value: "text/plain" }],
        path: { notice_id: exampleId("ntc") },
        body: { reason: "Sent as plain text." },
        expect: refuse("request.unsupported_media_type"),
      },
      {
        name: "And not more than a megabyte of it",
        op: "withdrawPlatformNotice",
        session: "ines",
        path: { notice_id: exampleId("ntc") },
        before: [`pm.variables.set("long", "x".repeat(1100000));`],
        body: { reason: "{{long}}" },
        after: [`pm.variables.set("long", "");`],
        expect: refuse("request.too_large"),
      },
    ],
  },
  {
    name: "Appoint a member of staff",
    about:
      "A role takes two people: a super administrator asks and an owner agrees. Taking one away or suspending somebody takes one person, and another one looks at it afterwards.",
    who: "sam, who asks, petra and otto, who own the platform, selma from security, and pavel",
    leaves:
      "a member of staff without a role whose account waits for its owner. The automated run deletes the account at the identity provider.",
    steps: [
      { name: "Who Sam is", op: "getStaffMe", session: "sam", save: { run_staff_id: "id" } },
      {
        name: "Nobody gives themselves a role",
        op: "grantStaffRole",
        session: "sam",
        body: { role: "release_manager", reason: "I could do this as well." },
        expect: refuse("policy.self_elevation", { reason: "self_grant" }),
      },
      {
        name: "Sam asks for a new colleague",
        op: "inviteStaff",
        session: "sam",
        body: {
          email: "postman-{{run}}@staff.agentforge.test",
          name: "Kwesi Boateng",
          role: "customer_support_agent",
          reason: "Joins the support team in January.",
        },
        ...asks,
        save: { run_approval_id: "approval_id", run_staff_id: "target.id" },
      },
      { name: "Sam cannot agree to it", op: "approve", session: "sam", body: {}, expect: own },
      {
        name: "Selma's role does not reach that far",
        op: "approve",
        session: "selma",
        body: {},
        expect: denied,
      },
      {
        name: "Petra agrees",
        op: "approve",
        session: "petra",
        body: { comment: "Agreed with the team lead." },
        check: {
          "It is decided": [`=["approved", "executed"].includes(pm.response.json().state)`],
          "By Petra": [`=pm.response.json().decided_by !== null`],
        },
        ...hook("settled"),
      },
      done("petra", "The account exists and the link was sent"),
      {
        name: "Too late for Otto",
        op: "approve",
        session: "otto",
        body: {},
        expect: conflict("already_decided"),
      },
      {
        name: "The new colleague",
        op: "getStaffMember",
        session: "petra",
        check: {
          "Was invited and never signed in": ["last_signed_in_at", null],
          "With one role": ["roles.length", 1],
        },
        save: { run_role_grant_id: "roles[0].id" },
      },
      {
        name: "The role is already there",
        op: "grantStaffRole",
        session: "sam",
        body: { role: "customer_support_agent", reason: "Asked for twice by mistake." },
        expect: conflict("already_done"),
      },
      {
        name: "An auditor holds no other role",
        op: "grantStaffRole",
        session: "sam",
        body: { role: "platform_auditor", reason: "Would like to audit as well." },
        expect: refuse("policy.denied", { reason: "role_conflict" }),
      },
      {
        name: "A second role is more power",
        op: "grantStaffRole",
        session: "sam",
        body: { role: "release_manager", reason: "Helps with the releases in January." },
        ...asks,
      },
      {
        name: "So it is of class C",
        op: "getApproval",
        session: "petra",
        check: { "Never without somebody else": ["class", "C"] },
      },
      {
        name: "Petra says no",
        op: "reject",
        session: "petra",
        body: { reason: "Not before the training is done." },
        check: { "It is refused": state("rejected") },
      },
      {
        name: "Every role that counts, for the regular review",
        op: "listStaffAccess",
        session: "pavel",
        query: { limit: "100" },
        check: {
          "The new one is marked": [
            `=pm.response.json().data.some((a) => a.staff.staff_id === pm.environment.get("run_staff_id") && a.marks.includes("never_signed_in"))`,
          ],
        },
      },
      {
        name: "Selma takes the role away",
        op: "revokeStaffRole",
        session: "selma",
        path: { grant_id: "{{run_role_grant_id}}" },
        body: { reason: "Joins another team instead." },
        ...acts,
      },
      {
        name: "And cannot be the one who looks at it afterwards",
        op: "completeReview",
        session: "selma",
        body: { result: "in_order", note: "I did it myself." },
        expect: refuse("policy.separation_of_duties", { reason: "own_action" }),
      },
      looked("Petra looks at it"),
      {
        name: "Sam suspends the account",
        op: "suspendStaff",
        session: "sam",
        body: { reason: "The person does not start after all." },
        ...acts,
      },
      {
        name: "Which counts at once",
        op: "getStaffMember",
        session: "pavel",
        check: { "They are suspended": ["status", "suspended"], "And hold no role": ["roles", []] },
      },
      looked("Petra looks at that as well"),
      {
        name: "Coming back takes two people",
        op: "reinstateStaff",
        session: "sam",
        body: { reason: "The person starts in March." },
        ...asks,
      },
      {
        name: "Otto agrees",
        op: "approve",
        session: "otto",
        body: { comment: "Welcome back." },
        ...hook("held"),
      },
      {
        name: "The account works again, and its new link has to wait",
        op: "listPlatformAuditEntries",
        session: "pavel",
        query: { authority: "{{run_approval_id}}", outcome: "held" },
        check: {
          "The first one can still be open": [`=pm.response.json().data[0]?.code === "link_open"`],
        },
        note: "The relay does it within seconds. Send this request again until the entry is there.",
      },
      {
        name: "So the request is not done yet",
        op: "getApproval",
        session: "otto",
        check: { "Agreed, and waiting for the link": state("approved") },
        note: "A link lets in a passkey, so the new one waits until the first is over, about four hours after it was sent. Then it goes out by itself, and the state is `executed`.",
      },
      {
        name: "Selma ends every session of the account",
        op: "revokeStaffSessions",
        session: "selma",
        body: { reason: "Nobody has used the account yet." },
        ...acts,
      },
      {
        name: "And asks for new ways to sign in",
        op: "resetStaffAuthenticators",
        session: "selma",
        body: { reason: "The first link was lost." },
        ...asks,
      },
      {
        name: "Petra agrees to that",
        op: "approve",
        session: "petra",
        body: {},
        ...hook("settled"),
      },
      done("petra", "One link waits already, and it is enough"),
      looked("The last review"),
    ],
  },
  {
    name: "Ask, decide and take back",
    about:
      "What a request goes through: only one of a kind can be open, whoever asked can take it back, and whoever decides cannot be the one who asked.",
    who: "rene and ines, who ask, selma, who decides, pavel, who only reads, and fiona, who sees none of it",
    leaves: "a cancelled and a rejected request. The setting stays as it is.",
    steps: [
      { name: "Rene reads the switch", ...reading(sensitive), session: "rene", ...version },
      {
        name: "Rene asks to switch it off",
        op: "changePlatformSetting",
        session: "rene",
        path: { setting_key: sensitive },
        body: { value: false, reason: "No support during the holidays." },
        ...asks,
      },
      {
        name: "The same request a second time",
        op: "changePlatformSetting",
        session: "rene",
        path: { setting_key: sensitive },
        body: { value: false, reason: "No support during the holidays." },
        expect: conflict("already_requested"),
      },
      {
        name: "What Rene asked for",
        op: "listApprovals",
        session: "rene",
        query: { view: "mine" },
        check: {
          "It is there, and Rene can take it back": [
            `=pm.response.json().data.some((a) => a.id === pm.environment.get("run_approval_id") && a.can.includes("cancel"))`,
          ],
        },
      },
      { name: "Rene cannot agree to it", op: "approve", session: "rene", body: {}, expect: own },
      {
        name: "Neither can Pavel, who may read it",
        op: "approve",
        session: "pavel",
        body: {},
        expect: denied,
      },
      {
        name: "For Fiona it does not exist",
        op: "approve",
        session: "fiona",
        body: {},
        expect: missing,
      },
      {
        name: "Selma finds it among what waits",
        op: "listApprovals",
        session: "selma",
        query: { view: "to_decide" },
        check: {
          "Selma can decide": [
            `=pm.response.json().data.some((a) => a.id === pm.environment.get("run_approval_id") && a.can.includes("approve"))`,
          ],
        },
      },
      {
        name: "Rene takes it back",
        op: "cancel",
        session: "rene",
        body: { comment: "Somebody is on duty after all." },
        check: { "It is closed": state("cancelled") },
      },
      {
        name: "Now there is nothing to agree to",
        op: "approve",
        session: "selma",
        body: {},
        expect: conflict("already_decided"),
      },
      {
        name: "Ines asks for the same",
        op: "changePlatformSetting",
        session: "ines",
        path: { setting_key: sensitive },
        body: { value: false, reason: "The team is away for a week." },
        ...asks,
      },
      {
        name: "Selma says no",
        op: "reject",
        session: "selma",
        body: { reason: "Customers count on it." },
        check: { "It is refused": state("rejected") },
      },
      {
        name: "Both steps stand in the audit trail",
        op: "listPlatformAuditEntries",
        session: "pavel",
        query: { authority: "{{run_approval_id}}" },
        check: {
          "Asked for and rejected": [
            `=["proposed", "rejected"].every((o) => pm.response.json().data.some((e) => e.outcome === o))`,
          ],
        },
      },
      {
        name: "The switch is where it was",
        ...reading(sensitive),
        session: "rene",
        check: { "Still on": ["value", true] },
      },
    ],
  },
  {
    name: "Change the configuration",
    about:
      "A stricter value counts at once, a looser one takes an owner, and every value stays in the history.",
    who: "selma, who changes it, petra, who agrees, ines, rene and pavel",
    leaves: "new revisions. The values are the former ones again.",
    steps: [
      {
        name: "Ines reads the whole configuration",
        op: "listPlatformSettings",
        session: "ines",
        before: [`pm.environment.set("run_since", new Date(Date.now() - 5000).toISOString());`],
        check: {
          "With what the owner decided": [`=pm.response.json().owner_decisions.length === 3`],
        },
      },
      {
        name: "How long invitations count",
        ...reading(invitations),
        session: "selma",
        check: { "Seven days": ["value", 7] },
        ...version,
      },
      {
        name: "What three days would mean for Selma",
        op: "previewPlatformSetting",
        session: "selma",
        path: { setting_key: invitations },
        body: { value: 3 },
        check: {
          "It is stricter": ["direction", "stricter"],
          "So Selma can do it": outcome("executed"),
        },
      },
      {
        name: "And what for Ines",
        op: "previewPlatformSetting",
        session: "ines",
        path: { setting_key: invitations },
        body: { value: 3 },
        check: { "Not for Ines": outcome("refused") },
      },
      {
        name: "Selma makes it three days",
        op: "changePlatformSetting",
        session: "selma",
        path: { setting_key: invitations },
        body: { value: 3, reason: "Shorter invitations for the time of the review." },
        ...acts,
      },
      {
        name: "Whoever saw the former value is told",
        op: "changePlatformSetting",
        session: "selma",
        path: { setting_key: invitations },
        body: { value: 2, reason: "Written on an old page." },
        expect: refuse("precondition.failed"),
      },
      {
        name: "And whoever does not say what they saw",
        op: "changePlatformSetting",
        session: "selma",
        path: { setting_key: invitations },
        without: ["If-Match"],
        body: { value: 2, reason: "Written without looking." },
        expect: refuse("precondition.required"),
      },
      { name: "Read it again", ...reading(invitations), session: "selma", ...version },
      {
        name: "Ninety days are out of bounds for everybody",
        op: "changePlatformSetting",
        session: "selma",
        path: { setting_key: invitations },
        body: { value: 90, reason: "Somebody asked for it." },
        expect: refuse("request.validation_failed", { pointer: "/value" }),
      },
      {
        name: "Five days are looser",
        op: "changePlatformSetting",
        session: "selma",
        path: { setting_key: invitations },
        body: { value: 5, reason: "Three days were too short." },
        ...asks,
      },
      { name: "Selma cannot agree", op: "approve", session: "selma", body: {}, expect: own },
      {
        name: "Petra can",
        op: "approve",
        session: "petra",
        body: { comment: "Five days are fine." },
        check: { "It counts": state("executed") },
      },
      {
        name: "The history names both",
        op: "listPlatformSettingRevisions",
        session: "pavel",
        path: { setting_key: invitations },
        check: {
          "The newest value first": ["data[0].value", 5],
          "With whoever asked and whoever agreed": [
            `=pm.response.json().data[0].changed_by.staff_id !== pm.response.json().data[0].approved_by.staff_id`,
          ],
        },
      },
      {
        name: "What has changed since the beginning",
        op: "comparePlatformConfiguration",
        session: "pavel",
        query: { since: "{{run_since}}" },
        check: {
          "From seven to five": [
            `=pm.response.json().changes.some((c) => c.key === "${invitations}" && c.from === 7 && c.to === 5)`,
          ],
        },
      },
      { name: "Read it once more", ...reading(invitations), session: "selma", ...version },
      {
        name: "Back to the first value",
        op: "rollBackPlatformSetting",
        session: "selma",
        path: { setting_key: invitations },
        body: { revision: 1, reason: "The review is over." },
        ...asks,
      },
      {
        name: "Which is looser as well, so Petra agrees",
        op: "approve",
        session: "petra",
        body: {},
        check: { "It counts": state("executed") },
      },
      {
        name: "Seven days again",
        ...reading(invitations),
        session: "pavel",
        check: { "As before": ["value", 7] },
      },
      looked("Petra looks at the change that took effect at once"),
      { name: "A switch that is routine", ...reading(feature), session: "rene", ...version },
      {
        name: "Rene switches it off alone",
        op: "changePlatformSetting",
        session: "rene",
        path: { setting_key: feature },
        body: { value: false, reason: "An example for a moment." },
        check: {
          "It counts at once": outcome("executed"),
          "And nobody has to look at it": ["review_id", null],
        },
      },
      { name: "Read the switch again", ...reading(feature), session: "rene", ...version },
      {
        name: "And on again",
        op: "changePlatformSetting",
        session: "rene",
        path: { setting_key: feature },
        body: { value: true, reason: "The example is over." },
        check: { "It counts at once": outcome("executed") },
      },
    ],
  },
  {
    name: "Close an organization and open it again",
    about:
      "Security can close an organization at once. Opening it again takes a second person, and the customer reads both in their own trail.",
    who: "sunny, selma, simon, petra and pavel, and the example organization Harbor Systems",
    needs: "the example data (`pnpm db:seed`)",
    leaves: "Harbor Systems open again",
    steps: [
      {
        name: "Sunny looks it up",
        op: "listCustomerOrganizations",
        session: "sunny",
        query: harbor,
        check: { "It is the only one": [`=pm.response.json().data.length === 1`] },
        save: { run_org_id: "data[0].id" },
      },
      {
        name: "Who can be asked there",
        op: "getCustomerOrganization",
        session: "sunny",
        check: {
          "There is an owner": [`=pm.response.json().contacts.some((c) => c.role === "org_owner")`],
        },
      },
      {
        name: "Whether something is wrong with it",
        op: "getOrganizationDiagnostics",
        session: "sunny",
        check: { "It answers with checks": [`=pm.response.json().checks.length > 0`] },
      },
      {
        name: "Support closes nothing",
        op: "suspendOrganization",
        session: "sunny",
        body: { reason: "The customer asked for it." },
        expect: denied,
      },
      {
        name: "Selma does",
        op: "suspendOrganization",
        session: "selma",
        body: { reason: "The owner reports that the account was taken over." },
        ...acts,
      },
      {
        name: "Twice makes no difference",
        op: "suspendOrganization",
        session: "selma",
        body: { reason: "The owner reports that the account was taken over." },
        expect: conflict("already_done"),
      },
      {
        name: "It is closed",
        op: "getCustomerOrganization",
        session: "pavel",
        check: { "Nobody works in it": ["status", "suspended"] },
      },
      {
        name: "Support cannot ask for access either",
        op: "requestSupportAccess",
        session: "sunny",
        body: {
          organization_id: "{{run_org_id}}",
          purpose: "The projects page stays empty since a role was changed.",
          minutes: 30,
        },
        expect: refuse("tenant.suspended"),
      },
      {
        name: "Selma asks to open it",
        op: "reinstateOrganization",
        session: "selma",
        body: { reason: "The owner has the account back." },
        ...asks,
      },
      { name: "Selma cannot agree to it", op: "approve", session: "selma", body: {}, expect: own },
      {
        name: "Simon can",
        op: "approve",
        session: "simon",
        body: { comment: "I called the owner." },
        check: { "It is done": state("executed") },
      },
      {
        name: "It is open",
        op: "getCustomerOrganization",
        session: "pavel",
        check: { "As before": ["status", "active"] },
      },
      looked("Petra looks at the closing"),
    ],
  },
  {
    name: "Protect a customer's account",
    about:
      "Ending sessions, disabling an account and removing every way in which somebody signs in. The account at the identity provider follows within seconds, but nothing waits for it: the platform refuses the account at once.",
    who: "sunny, sam, selma, simon and petra, and a customer who registered for this",
    needs:
      "`customer_email`, the address of an account that nobody else uses. It loses its password and everything else that opens it.",
    leaves: "the account, enabled and without a password. The automated run deletes it.",
    manual:
      "Register somebody with workflow 1 of the customer collection and put the address into `customer_email`. Do not use an example account: it could not sign in any more.",
    steps: [
      {
        name: "Sunny looks somebody up",
        op: "listCustomerUsers",
        session: "sunny",
        query: { q: "{{customer_email}}" },
        needs: ["customer_email"],
        unless: "It takes the address of an account that nobody else uses.",
        save: { run_user_id: "data[0].id" },
      },
      ...[
        {
          name: "What support sees of an account",
          op: "getCustomerUser",
          session: "sunny",
          check: { "It is in use": [`=pm.response.json().active_sessions > 0`] },
        },
        {
          name: "Sunny asks to end the sessions",
          op: "revokeUserSessions",
          session: "sunny",
          body: { reason: "The person lost a laptop on a train." },
          ...asks,
        },
        {
          name: "Sam does it",
          op: "approve",
          session: "sam",
          body: {},
          check: { "It is done": state("executed") },
        },
        {
          name: "Nobody is signed in any more",
          op: "getCustomerUser",
          session: "sunny",
          check: { "No session is left": ["active_sessions", 0] },
        },
        {
          name: "Selma disables the account",
          op: "disableUser",
          session: "selma",
          body: { reason: "Somebody else had the laptop." },
          ...acts,
        },
        {
          name: "Selma asks to remove every way in",
          op: "resetUserMfa",
          session: "selma",
          body: { reason: "Whoever had the laptop may have connected an account of their own." },
          ...asks,
        },
        {
          name: "Once is enough",
          op: "resetUserMfa",
          session: "simon",
          body: { reason: "Whoever had the laptop may have connected an account of their own." },
          expect: conflict("already_requested"),
        },
        { name: "Petra agrees", op: "approve", session: "petra", body: {}, ...hook("settled") },
        done("petra", "The identity provider has given the person a new account"),
        {
          name: "It is still disabled",
          op: "getCustomerUser",
          session: "sunny",
          check: { "Nobody gets in yet": ["status", "disabled"] },
        },
        {
          name: "Selma asks to enable it",
          op: "reinstateUser",
          session: "selma",
          body: { reason: "The person was identified in a call." },
          ...asks,
        },
        {
          name: "Simon agrees",
          op: "approve",
          session: "simon",
          body: { comment: "I was in the call." },
          ...hook("settled"),
        },
        done("simon"),
        {
          name: "Selma asks for a reset once more",
          op: "resetUserMfa",
          session: "selma",
          body: { reason: "The person set everything up again and lost the phone." },
          ...asks,
        },
        { name: "Petra agrees", op: "approve", session: "petra", body: {}, ...hook("settled") },
        done("petra", "The way back is “Forgot password?” on the sign-in page"),
        {
          name: "The account is there",
          op: "getCustomerUser",
          session: "sunny",
          check: { "And active": ["status", "active"] },
        },
        looked("Petra looks at the disabling"),
      ].map((step) => ({
        needs: ["run_user_id"],
        unless: "It takes an account that nobody else uses.",
        ...step,
      })),
    ],
  },
  {
    name: "Look at a customer's content with their agreement",
    about:
      "Support asks, the customer agrees, and one person can read for as long as the customer agreed to. The ticket is for the customer API and opens nothing in the administration.",
    who: "sunny, selma and pavel, and hana, who owns Harbor Systems",
    needs: "the example data (`pnpm db:seed`)",
    leaves: "an ended access in the trails of the platform and of Harbor Systems",
    manual:
      "After step 4 hana agrees. In the customer collection set `access_token` to `token_hana`, `org_id` to `run_org_id` and `grant_id` to `run_grant_id` of this environment, and send *Reference > Support access > Let support read*. Then continue with step 5.",
    steps: [
      {
        name: "The customer it is about",
        op: "listCustomerOrganizations",
        session: "sunny",
        query: harbor,
        save: { run_org_id: "data[0].id" },
      },
      {
        name: "Sunny asks",
        op: "requestSupportAccess",
        session: "sunny",
        body: {
          organization_id: "{{run_org_id}}",
          purpose: "The projects page stays empty since a role was changed.",
          minutes: 30,
        },
        check: { "Nothing is open yet": state("requested") },
        save: { run_grant_id: "id" },
      },
      {
        name: "Once is enough",
        op: "requestSupportAccess",
        session: "sunny",
        body: {
          organization_id: "{{run_org_id}}",
          purpose: "The projects page stays empty since a role was changed.",
          minutes: 30,
        },
        expect: conflict("already_requested"),
      },
      {
        name: "No ticket before the customer agrees",
        op: "issueSupportTicket",
        session: "sunny",
        expect: invalid("no_consent"),
        ...hook("consent"),
      },
      {
        name: "The customer has agreed",
        op: "getSupportAccess",
        session: "sunny",
        check: {
          "It is open": state("active"),
          "For Sunny": [`=pm.response.json().can.includes("open")`],
        },
      },
      {
        name: "Selma cannot use it",
        op: "issueSupportTicket",
        session: "selma",
        expect: invalid("out_of_scope"),
      },
      {
        name: "Sunny gets a ticket",
        op: "issueSupportTicket",
        session: "sunny",
        save: { ticket: "ticket" },
      },
      {
        name: "What the ticket opens",
        op: "getDelegatedAccess",
        bearer: "{{ticket}}",
        check: {
          "This organization": [
            `=pm.response.json().organization.id === pm.environment.get("run_org_id")`,
          ],
        },
      },
      { name: "Its name and settings", op: "getDelegatedOrganization", bearer: "{{ticket}}" },
      { name: "Its teams", op: "listDelegatedTeams", bearer: "{{ticket}}" },
      {
        name: "Its projects",
        op: "listDelegatedProjects",
        bearer: "{{ticket}}",
        save: { run_project_id: "data[0].id" },
      },
      { name: "One of them", op: "getDelegatedProject", bearer: "{{ticket}}" },
      {
        name: "A project that is not there",
        op: "getDelegatedProject",
        bearer: "{{ticket}}",
        path: { project_id: exampleId("prj") },
        expect: missing,
      },
      {
        name: "More than a page holds",
        op: "listDelegatedTeams",
        bearer: "{{ticket}}",
        query: { limit: "101" },
        expect: refuse("request.validation_failed", { pointer: "/limit" }),
      },
      {
        name: "A parameter that does not exist",
        op: "listDelegatedTeams",
        bearer: "{{ticket}}",
        stray: { sort: "name" },
        expect: refuse("request.malformed"),
      },
      {
        name: "A ticket that nobody issued",
        op: "getDelegatedAccess",
        bearer: "afs_" + "0".repeat(43),
        expect: refuse("auth.unauthenticated"),
      },
      {
        name: "Nothing in the administration",
        op: "getStaffMe",
        bearer: "{{ticket}}",
        expect: refuse("auth.unauthenticated"),
      },
      {
        name: "Sunny has seen enough",
        op: "endSupportAccess",
        session: "sunny",
        body: { reason: "The problem is solved." },
        check: { "It is over": outcome("executed") },
      },
      {
        name: "The ticket is worth nothing any more",
        op: "getDelegatedAccess",
        bearer: "{{ticket}}",
        expect: invalid("grant_ended"),
      },
      {
        name: "Everything about this access",
        op: "listPlatformAuditEntries",
        session: "pavel",
        query: { authority: "{{run_grant_id}}" },
        check: {
          "Asked for, used and refused": [
            `=["support.access.request", "support.ticket.issue"].every((a) => pm.response.json().data.some((e) => e.action === a))`,
          ],
        },
      },
    ],
  },
  {
    name: "Emergency access",
    about:
      "Without the customer's agreement, for one kind of content. It takes two people, the customer is told, and somebody who had no part in it looks at it afterwards.",
    who: "selma, who asks, petra, who agrees, and simon, who looks at it",
    needs:
      "a decision of the platform's owner about the longest emergency access. Without it the steps are skipped, and the API refuses with reason `owner_decision_pending`.",
    leaves: "an ended access. The owner of Harbor Systems gets an email in the local inbox.",
    steps: [
      {
        name: "The customer it is about",
        op: "listCustomerOrganizations",
        session: "selma",
        query: harbor,
        save: { run_org_id: "data[0].id" },
      },
      ...[
        {
          name: "Selma asks",
          op: "requestEmergencyAccess",
          session: "selma",
          body: {
            organization_id: "{{run_org_id}}",
            resource: "projects",
            minutes: 5,
            reason: "Nobody of the customer can be reached during an incident.",
          },
          ...asks,
        },
        {
          name: "Selma cannot agree to it",
          op: "approve",
          session: "selma",
          body: {},
          expect: own,
        },
        {
          name: "Petra agrees",
          op: "approve",
          session: "petra",
          body: { comment: "I am in the same call." },
          check: { "It is open": state("executed") },
        },
        {
          name: "What was opened",
          op: "listSupportAccess",
          session: "selma",
          query: { state: "active", organization_id: "{{run_org_id}}" },
          check: {
            "One kind of content": ["data[0].resource", "projects"],
            "The customer is told": [`=pm.response.json().data[0].customer_told !== null`],
          },
          save: { run_grant_id: "data[0].id" },
        },
        {
          name: "A ticket for Selma",
          op: "issueSupportTicket",
          session: "selma",
          save: { ticket: "ticket" },
        },
        { name: "The projects", op: "listDelegatedProjects", bearer: "{{ticket}}" },
        {
          name: "And nothing else",
          op: "listDelegatedTeams",
          bearer: "{{ticket}}",
          expect: invalid("out_of_scope"),
        },
        {
          name: "Selma ends it early",
          op: "endSupportAccess",
          session: "selma",
          body: { reason: "The customer called back." },
          check: { "It is over": outcome("executed") },
        },
        {
          name: "It waits for somebody to look at it",
          op: "listReviews",
          session: "simon",
          after: [
            `const review = pm.response.json().data.find((r) => r.kind === "emergency_access" && r.can_complete);`,
          ],
          save: { run_review_id: `value:(review || {}).id || ""` },
        },
        looked("Simon had no part in it", "simon"),
      ].map((step) => ({
        needs: ["emergency_access"],
        unless: "The owner has not decided how long emergency access may last.",
        ...step,
      })),
    ],
  },
  {
    name: "Tell customers something, and pause their changes",
    about:
      "An announcement appears in the customer application. A pause lets customers read and refuses their changes until it ends.",
    who: "sunny, sam, ines and petra",
    leaves: "a withdrawn notice. For a moment customers cannot change anything.",
    steps: [
      {
        name: "Sunny writes a notice",
        op: "publishPlatformNotice",
        session: "sunny",
        body: {
          kind: "maintenance",
          title: "Short maintenance {{run}}",
          message: "Changes are paused for a moment. Reading works as usual.",
          reason: "Announces the pause of this workflow.",
        },
        ...asks,
        save: { run_approval_id: "approval_id", run_notice_id: "target.id" },
      },
      {
        name: "Sam publishes it",
        op: "approve",
        session: "sam",
        body: {},
        check: { "It is out": state("executed") },
      },
      {
        name: "Customers see it",
        op: "listPlatformNotices",
        session: "sam",
        check: {
          "It is shown": [
            `=pm.response.json().data.some((n) => n.id === pm.environment.get("run_notice_id") && n.state === "shown")`,
          ],
        },
      },
      { name: "Is there a pause?", ...reading(pause), session: "ines", ...version },
      {
        name: "Ines pauses the changes",
        op: "changePlatformSetting",
        session: "ines",
        path: { setting_key: pause },
        body: { value: true, reason: "A migration that takes a moment." },
        ...acts,
      },
      {
        name: "The overview says so",
        op: "getPlatformOverview",
        session: "petra",
        check: { "Changes are paused": ["changes_paused", true] },
      },
      { name: "Read the switch again", ...reading(pause), session: "ines", ...version },
      {
        name: "And ends the pause",
        op: "changePlatformSetting",
        session: "ines",
        path: { setting_key: pause },
        body: { value: false, reason: "The migration is done." },
        check: { "It is over at once": outcome("executed") },
      },
      {
        name: "Sam takes the notice back",
        op: "withdrawPlatformNotice",
        session: "sam",
        body: { reason: "The maintenance is over." },
        check: { "It is gone": outcome("executed") },
      },
      looked("Petra looks at the pause"),
    ],
  },
  {
    name: "Read, check and export the audit trail",
    about:
      "Whoever can see the trail sees every decision, also the refused ones. Everybody else sees their own. An export takes somebody's approval and can be checked without the platform.",
    who: "pavel, the auditor, sunny, fiona, selma and petra",
    leaves: "one export that can be downloaded for a while",
    steps: [
      {
        name: "What was refused lately",
        op: "listPlatformAuditEntries",
        session: "pavel",
        query: { outcome: "denied", limit: "5" },
        save: { run_audit_id: "data[0].id" },
      },
      {
        name: "One entry",
        op: "getPlatformAuditEntry",
        session: "pavel",
        check: { "It was refused": outcome("denied") },
      },
      {
        name: "Sunny sees only the entries about Sunny",
        op: "listPlatformAuditEntries",
        session: "sunny",
        check: {
          "One actor": [`=new Set(pm.response.json().data.map((e) => e.actor_id)).size === 1`],
        },
      },
      {
        name: "And does not check the trail",
        op: "verifyPlatformAuditTrail",
        session: "sunny",
        expect: denied,
      },
      {
        name: "Pavel does",
        op: "verifyPlatformAuditTrail",
        session: "pavel",
        check: {
          "Nothing was changed or removed": ["valid", true],
          "No anchor disagrees": [`=pm.response.json().anchors.state !== "differ"`],
        },
      },
      {
        name: "Pavel asks for an export",
        op: "requestPlatformAuditExport",
        session: "pavel",
        body: {
          first_sequence: 1,
          last_sequence: 5,
          with_reasons: false,
          reason: "Asked for by the external review.",
        },
        ...asks,
      },
      {
        name: "Petra agrees",
        op: "approve",
        session: "petra",
        body: {},
        check: { "It can be fetched": state("executed") },
      },
      {
        name: "The exports that were approved",
        op: "listPlatformAuditExports",
        session: "pavel",
        save: { run_export_id: "data[0].id" },
      },
      {
        name: "Download it",
        op: "downloadPlatformAuditExport",
        session: "pavel",
        check: {
          "Five entries": ["entries.length", 5],
          "Without what people wrote": [
            `=pm.response.json().entries.every((e) => !("reason" in e) && "reason_digest" in e)`,
          ],
        },
      },
      {
        name: "Fiona cannot",
        op: "downloadPlatformAuditExport",
        session: "fiona",
        expect: denied,
      },
      { name: "What the checks have found", op: "listPlatformFindings", session: "pavel" },
      {
        name: "A finding that does not exist",
        op: "closePlatformFinding",
        session: "selma",
        path: { finding_id: exampleId("fnd") },
        body: { note: "There is nothing to close." },
        expect: missing,
      },
    ],
  },
  {
    name: "Record what a customer asks about their data",
    about:
      "Support records the request and somebody else agrees. An export is accepted. A deletion stays blocked, because nobody can say yet whether a legal hold forbids it.",
    who: "sunny, selma and petra",
    needs: "the example data (`pnpm db:seed`)",
    leaves: "two records about Harbor Systems. Nothing is exported or deleted.",
    steps: [
      {
        name: "The customer it is about",
        op: "listCustomerOrganizations",
        session: "sunny",
        query: harbor,
        save: { run_org_id: "data[0].id" },
      },
      ...[
        ["export", "selma", "accepted", null, "The owner asked for a copy in writing."],
        [
          "deletion",
          "petra",
          "blocked",
          "legal_hold_unchecked",
          "The owner asked for it in writing.",
        ],
      ].flatMap(([kind, by, became, blocked, reason]) => [
        {
          name: `Sunny records a request for ${kind === "export" ? "a copy" : "deletion"}`,
          op: "openDataRequest",
          session: "sunny",
          body: { kind, organization_id: "{{run_org_id}}", reason },
          ...asks,
        },
        {
          name: `${by === "selma" ? "Selma" : "Petra"} agrees`,
          op: "approve",
          session: by,
          body: {},
          check: { "It is recorded": state("executed") },
        },
        {
          name: `It is ${became}`,
          op: "listDataRequests",
          session: "sunny",
          check: {
            "The newest one first": ["data[0].kind", kind],
            "With what became of it": ["data[0].state", became],
            "And why": ["data[0].blocked_by", blocked],
          },
        },
      ]),
    ],
  },
  {
    name: "What runs, and what protects",
    about:
      "What is not there yet says so: no figure is made up, and nothing that a later phase brings looks like it works.",
    who: "petra, ines, selma and pavel",
    leaves: "nothing",
    steps: [
      {
        name: "The overview",
        op: "getPlatformOverview",
        session: "petra",
        check: {
          "Everything can be changed": ["changes_paused", false],
          "It has figures": [`=pm.response.json().figures.length > 0`],
        },
      },
      {
        name: "The services",
        op: "listPlatformServices",
        session: "ines",
        check: {
          "The programs that run are there": [
            `=pm.response.json().services.some((s) => s.state === "working" && s.processes > 0)`,
          ],
          "What is planned names its phase": [
            `=pm.response.json().services.filter((s) => s.state === "planned").every((s) => s.phase)`,
          ],
        },
      },
      {
        name: "What can stop something at once",
        op: "listProtectiveControls",
        session: "selma",
        check: {
          "Selma can use some of it": [`=pm.response.json().controls.some((c) => c.can_execute)`],
        },
      },
      {
        name: "The evidence store",
        op: "getEvidenceHealth",
        session: "pavel",
        check: { "Is not connected, and that is what it says": ["store.state", "not_connected"] },
      },
      {
        name: "Whether the platform can be governed",
        op: "getGovernanceReadiness",
        session: "pavel",
        check: { "Two owners": [`=pm.response.json().owners.active >= 2`] },
      },
      { name: "Recoveries so far", op: "listRecoveries", session: "pavel" },
      {
        name: "A recovery that nobody asked for",
        op: "cancelRecovery",
        session: "petra",
        path: { recovery_id: exampleId("rcv") },
        body: { reason: "There is nothing to stop." },
        expect: missing,
      },
      { name: "The process is alive", op: "live" },
      { name: "The same answer under another name", op: "health" },
      { name: "It can take requests", op: "ready", check: { "It is ready": ["status", "ok"] } },
    ],
  },
  {
    name: "Your own sessions and authenticators",
    about:
      "Everybody sees where they are signed in and what they sign in with, and can end or remove it.",
    who: "sunny, signed in twice, and in the automated run a temporary member of staff",
    leaves: "one session less",
    steps: [
      {
        name: "Who the second browser belongs to",
        op: "listMyStaffSessions",
        session: "sunny_second",
        save: { run_session_id: "value:pm.response.json().data.find((s) => s.current).id" },
      },
      {
        name: "Both are listed",
        op: "listMyStaffSessions",
        session: "sunny",
        check: {
          "The other one is not the current one": [
            `=pm.response.json().data.some((s) => s.id === pm.environment.get("run_session_id") && !s.current)`,
          ],
        },
      },
      { name: "End the session in the second browser", op: "endMyStaffSession", session: "sunny" },
      {
        name: "It has ended at once",
        op: "getStaffSession",
        session: "sunny_second",
        expect: refuse("auth.session_revoked"),
      },
      {
        name: "What Sunny signs in with",
        op: "listMyAuthenticators",
        session: "sunny",
        check: {
          "An authenticator app": [
            `=pm.response.json().data.some((a) => a.kind === "authenticator_app")`,
          ],
        },
        note: "The relay reads it from the identity provider after a sign-in. In the first seconds the list is empty.",
      },
      {
        name: "Nobody removes what is not theirs",
        op: "removeMyAuthenticator",
        session: "sunny",
        path: { authenticator_id: exampleId("atr") },
        expect: missing,
      },
      ...[
        {
          name: "Somebody with an authenticator to spare",
          op: "listMyAuthenticators",
          session: "spare",
          save: { run_authenticator_id: "data[0].id" },
        },
        {
          name: "Removes it",
          op: "removeMyAuthenticator",
          session: "spare",
          check: { "Alone, and at once": outcome("executed") },
        },
      ].map((step) => ({
        needs: ["session_spare"],
        unless: "Only the automated run has an account that can lose its authenticator.",
        ...step,
      })),
      {
        name: "A notice from somebody else ends nothing",
        op: "receiveStaffLogout",
        body: { logout_token: "not.a.notice" },
        note: "Only the identity provider can sign one. The real notice is covered by `services/api-gateway/test/administration/signin.test.ts`.",
        expect: refuse("request.malformed"),
      },
    ],
  },
];

// Operations whose success this collection cannot show, and the test that shows it instead.
// Requests that succeed only after somebody has used the pages of the identity provider.
export const interactive = ["finishStaffSignIn"];
// Requests about something that only the automated run opens: none.
export const opened = [];
// What a run does not have, or has in a local form only.
export const outside = {
  "Identity provider": "The local Keycloak with the development realms.",
  Passkeys:
    "Not used. The synthetic staff have an authenticator app, so the API runs with `STAFF_FACTOR=second_factor`, which only a development machine may do. `services/api-gateway/test/live/staff.test.ts` signs in with a passkey in software.",
  "The longest emergency access":
    "The platform's owner decides it, and without a decision nobody gets emergency access. This run uses a value of its own that nobody has decided.",
  "Evidence store": "No real store is connected yet, and *See whether evidence is kept* says so.",
  Email: "Goes to the local inbox and nowhere else.",
  "The customers": "A program does their part at the customer API: they agree to workflow 9.",
  "Postman and Newman":
    "Not used. `postman/run.mjs` sends the requests and runs their scripts. It has the part of `pm` that the collections use and fails at anything else.",
};
export const companions = {
  receiveStaffLogout: {
    why: "Only the identity provider can sign the notice.",
    test: "services/api-gateway/test/administration/signin.test.ts",
  },
  closePlatformFinding: {
    why: "A finding means that the trail or a record was damaged, and no request can do that.",
    test: "services/api-gateway/test/administration/worker.test.ts",
  },
  cancelRecovery: {
    why: "A recovery begins with a command on the deployment and a signed request.",
    test: "services/api-gateway/test/administration/ceremonies.test.ts",
  },
};
