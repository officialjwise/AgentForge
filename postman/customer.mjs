// What the customer collection adds to the contract: the order of the folders, realistic bodies, and
// the workflows with the exact answer that each step has to give.
const source = "example-build-server";
const scope = { purpose: "exercise", source_ids: [source] };
const start = (query, note) => ({ operation: "startSignIn", query, note });

export const name = "AgentForge customer API";
export const about = [
  "The API for customers, as published in `packages/contracts/openapi/control-plane.v1.json`. This file is generated: change `postman/customer.mjs` or the contract and run `pnpm postman:build`.",
  "**Reference** has every operation once. **Workflows** shows what people do, step by step. **Data-driven checks** runs once per row of a data file.",
  "Choose the environment *AgentForge customer, local* first. `pnpm postman:sign-in` writes a private copy of it with access tokens for the synthetic accounts and the IDs of the example data. `postman/README.md` explains the rest.",
  "Every operation can also answer 400 `request.malformed`, 413 `request.too_large`, 415 `request.unsupported_media_type`, 429 `rate_limit.exceeded` with `Retry-After`, 500 `internal.error` and 502 `dependency.unavailable`.",
].join("\n\n");

export const signIn = "pnpm postman:sign-in";
export const order =
  "Things people do, step by step, with the exact answer that each step has to give. Run the folder in order: later workflows use the organization that workflow 4 creates. The people are the synthetic accounts of the local identity stack.";
// How a browser says who it is, and the variable with the address of the web application.
export const session = { cookie: "__Host-af_session", origin: "web_origin" };
// The sign-in that Postman offers under Authorization. The reference uses it.
export const auth = {
  type: "oauth2",
  oauth2: [
    ["tokenName", "AgentForge"],
    ["grant_type", "authorization_code_with_pkce"],
    ["challengeAlgorithm", "S256"],
    ["authUrl", "{{issuer}}/protocol/openid-connect/auth"],
    ["accessTokenUrl", "{{issuer}}/protocol/openid-connect/token"],
    ["clientId", "{{client_id}}"],
    ["redirect_uri", "{{redirect_uri}}"],
    ["scope", "openid"],
    ["client_authentication", "body"],
    ["addTokenTo", "header"],
    ["headerPrefix", "Bearer"],
    ["accessToken", "{{access_token}}"],
    ["useBrowser", false],
  ].map(([key, value]) => ({ key, value, type: typeof value })),
};

export const folders = {
  "Health and readiness": {
    about: "For the platform that runs the API. They need no credentials.",
    operations: ["live", "health", "ready"],
  },
  "Authentication and identity": {
    about:
      "People sign in at the identity provider and never give a password to this API. A web application sends the browser to the first address and gets a session cookie back. Programs send an access token.",
    operations: ["listSignInMethods", "startSignIn", "finishSignIn", "receiveLogout"],
    variants: [
      {
        name: "Sign in with Google",
        ...start(
          { provider: "google", return: "/projects" },
          "Without credentials of a real Google client the browser comes back with `error=unavailable`.",
        ),
      },
      {
        name: "Sign in with GitHub",
        ...start(
          { provider: "github", return: "/projects" },
          "Without credentials of a real GitHub client the browser comes back with `error=unavailable`.",
        ),
      },
    ],
  },
  "Registration and verification": {
    about:
      "Registration and the confirmation of the address happen on the pages of the identity provider. Its email arrives in the local inbox. Workflow 1 goes through all of it.",
    operations: [],
    variants: [
      {
        name: "Open the registration page",
        ...start(
          { prompt: "create", return: "/welcome" },
          "The `Location` of the answer is the page to open in a browser.",
        ),
      },
    ],
  },
  "Password recovery": {
    about:
      "Somebody who forgot the password uses the link on the sign-in page. Somebody who is signed in changes it through the request below. The API never sees a password.",
    operations: [],
    variants: [
      {
        name: "Change the password",
        ...start(
          { action: "update_password", return: "/settings/security" },
          "The browser returns with `action_status`.",
        ),
      },
      {
        name: "Open the sign-in page with its recovery link",
        ...start(
          { prompt: "login", return: "/projects" },
          "The page behind `Location` has the link for a forgotten password.",
        ),
      },
    ],
  },
  Sessions: {
    about: "The browser session in use, and the others of the same account.",
    operations: ["getSession", "signOut", "listMySessions", "endMySession", "endOtherSessions"],
  },
  "MFA and step-up": {
    about:
      "An answer 401 `auth.step_up_required` means: sign in again with a second factor, then repeat the request. The factors themselves are managed at the identity provider.",
    operations: [],
    variants: [
      {
        name: "Prove the second factor again",
        ...start({ acr: "mfa", return: "/members" }, "Opens the page that asks for the factor."),
      },
      {
        name: "Add an authenticator app",
        ...start(
          { action: "add_authenticator", return: "/settings/security" },
          "The browser returns with `action_status`.",
        ),
      },
      {
        name: "Add a passkey",
        ...start(
          { action: "add_passkey", return: "/settings/security" },
          "Needs a browser that supports passkeys.",
        ),
      },
      {
        name: "Replace the recovery codes",
        ...start(
          { action: "replace_recovery_codes", return: "/settings/security" },
          "The former codes stop working.",
        ),
      },
    ],
  },
  "User profiles": {
    operations: ["getMe", "updateMe"],
    variants: [
      {
        name: "Change name or address at the provider",
        ...start(
          { action: "update_profile", return: "/settings/profile" },
          "Name and address belong to the identity provider. `update_email` changes the address after a confirmation.",
        ),
      },
      {
        name: "Connect a Google account",
        ...start(
          { action: "link_google", return: "/settings/security" },
          "`link_github` does the same for GitHub. Offer it only when the sign-in methods name the provider.",
        ),
      },
    ],
  },
  Organizations: {
    operations: [
      "listMyOrganizations",
      "createOrganization",
      "getOrganization",
      "updateOrganization",
      "ensurePersonalWorkspace",
      "convertOrganization",
    ],
  },
  Tenants: {
    about: "Used by the platform's own services when they set up a customer.",
    operations: ["listTenants", "createTenant", "getTenant"],
  },
  Memberships: {
    operations: ["listMembers", "getMember", "removeMember", "leaveOrganization"],
  },
  "Roles and permissions": {
    about:
      "Roles are given per organization, project and case. The answers about an organization, a project and a case list the caller's `permissions`. Their names are the `x-agentforge-action` of the contract, and `packages/contracts/authz/permission-matrix.v1.json` has the whole table.",
    operations: ["updateMember", "setProjectMember", "setCaseMember"],
  },
  Invitations: {
    operations: [
      "listInvitations",
      "createInvitation",
      "resendInvitation",
      "revokeInvitation",
      "lookupInvitation",
      "pendingInvitation",
      "listMyInvitations",
      "acceptInvitation",
      "declineInvitation",
    ],
  },
  Teams: {
    operations: [
      "listTeams",
      "createTeam",
      "getTeam",
      "updateTeam",
      "deleteTeam",
      "listTeamMembers",
      "addTeamMember",
      "removeTeamMember",
    ],
  },
  Projects: {
    operations: [
      "listProjects",
      "createProject",
      "getProject",
      "updateProject",
      "archiveProject",
      "restoreProject",
      "listProjectMembers",
      "removeProjectMember",
    ],
  },
  "Project environments": {
    operations: ["listEnvironments", "createEnvironment", "updateEnvironment", "deleteEnvironment"],
  },
  "Service identities": {
    operations: [
      "listServiceIdentities",
      "createServiceIdentity",
      "getServiceIdentity",
      "updateServiceIdentity",
      "rotateServiceIdentity",
      "disableServiceIdentity",
    ],
  },
  "Steps and approvals": {
    about:
      "Somebody asks for one step of the runtime, and the rules can want somebody else to agree. A request opens only when a program asks whether the step may be, and no program does that yet. So the list is empty for now, and the requests about one approval answer 404. The examples show what they will say.",
    operations: [
      "askForStep",
      "askForFolder",
      "listStepApprovals",
      "getStepApproval",
      "agreeToStep",
      "refuseStep",
      "withdrawApproval",
    ],
  },
  Settings: { operations: ["listSettings", "changeSetting", "listSettingChanges"] },
  Entitlements: { operations: ["getEntitlements"] },
  "Support access": {
    about:
      "Somebody from AgentForge support sees nothing of an organization until the organization agrees. Then one person can read what the request names, for the minutes it names, and never cases or evidence. The staff's side is in the staff collection.",
    operations: [
      "listOrganizationSupportAccess",
      "grantSupportAccess",
      "declineSupportAccess",
      "revokeSupportAccess",
    ],
    variants: [
      {
        name: "What support read",
        operation: "listAuditEvents",
        query: { action: "support.read" },
        note: "Every request of support stands in the audit trail of the organization.",
      },
    ],
  },
  Notices: {
    about: "Announcements of the platform, and whether changes are paused at the moment.",
    operations: ["listNotices"],
  },
  "Audit trail": {
    operations: ["listAuditEvents", "verifyAuditEvents"],
    variants: [
      {
        name: "What was refused",
        operation: "listAuditEvents",
        query: { outcome: "denied" },
        note: "Refused attempts are recorded like successful ones.",
      },
    ],
  },
  Cases: {
    operations: [
      "listCases",
      "createCase",
      "getCase",
      "updateCase",
      "closeCase",
      "reopenCase",
      "changeCaseScope",
      "listCaseScopeRevisions",
      "listCaseMembers",
      "removeCaseMember",
    ],
  },
  "Evidence metadata": {
    about:
      "Answers 503 `evidence.store_unavailable` until an evidence store is connected. That never means that there is no evidence.",
    operations: ["listEvidence", "getEvidence", "getRawEvidence", "listTimeline"],
  },
  "Evidence verification": {
    operations: ["requestVerification", "listVerifications", "getVerification"],
  },
  "Custody and access records": {
    about:
      "The custody history belongs to the evidence store. Who asked for evidence through this API is in the audit trail as well.",
    operations: ["listCustody"],
    variants: [
      {
        name: "Who read evidence",
        operation: "listAuditEvents",
        query: { action: "evidence.accessed" },
        note: "Every request for evidence is recorded with its outcome.",
      },
    ],
  },
  "Evidence export requests and approvals": {
    operations: [
      "listExports",
      "requestExport",
      "getExport",
      "approveExport",
      "rejectExport",
      "cancelExport",
    ],
  },
  "Historical cases": {
    about: "Cases from the time when an organization was a personal workspace.",
    operations: [
      "listHistoricalCases",
      "requestCaseHandover",
      "requestCaseRecovery",
      "approveCaseHandover",
      "rejectCaseHandover",
    ],
  },
};

// What a vote names. The answer to "Show what somebody is asked to agree to" has the real one.
const fingerprint = "sha256:" + "0".repeat(64);
export const bodies = {
  createTenant: { slug: "acme-robotics", display_name: "Acme Robotics" },
  receiveLogout: { logout_token: "a signed notice of the identity provider" },
  updateMe: { display_name: "Olivia", time_zone: "Africa/Accra" },
  createOrganization: { name: "Acme Robotics", slug: "acme-robotics" },
  updateOrganization: { name: "Acme Robotics" },
  updateMember: { role: "auditor" },
  createTeam: { name: "Platform", description: "Builds and runs the shared services." },
  updateTeam: { description: "Builds and runs the shared services." },
  createInvitation: { email: "ivy.invitee@northwind.test", role: "member" },
  acceptInvitation: { invitation_id: "inv_01k4z6m8n0p2q4r6s8t0v2w4y6" },
  declineInvitation: { invitation_id: "inv_01k4z6m8n0p2q4r6s8t0v2w4y6" },
  createProject: { name: "Storefront", slug: "storefront", visibility: "organization" },
  updateProject: { description: "The shop that customers see." },
  setProjectMember: { role: "project_developer" },
  createEnvironment: { name: "staging", class: "staging" },
  updateEnvironment: { name: "staging-2" },
  createServiceIdentity: {
    name: "Build reporter",
    kind: "automation",
    allowed_actions: ["project.read"],
  },
  updateServiceIdentity: { allowed_actions: ["project.read", "environment.read"] },
  rotateServiceIdentity: {},
  askForStep: {
    action: "run.create",
    resource: { type: "workspace", id: "wsp_01k4z6m8n0p2q4r6s8t0v2w4y6" },
    // The hash of the runtime over the content below. Another content needs another hash.
    request_hash: "sha256:09dc4d99ae9da799a906f139d392caa89f3ac4ec96986bde34366f9032378c54",
    content: { command: { argv: ["make", "test"] } },
    environment_id: null,
    starts: "program",
  },
  askForFolder: {
    resource: { type: "backend", id: "bke_01k4z6m8n0p2q4r6s8t0v2w4y6" },
    request_hash: "sha256:352587e612c462956280f20ea52986e211d0c0b9590683a2ce5fb76b188fc7b1",
    content: { path: "/work/storefront" },
  },
  agreeToStep: { request_hash: fingerprint },
  refuseStep: { request_hash: fingerprint, reason: "Not on a Friday." },
  changeSetting: { value: 8, reason: "Shorter sessions for everybody." },
  createCase: { title: "Unexpected sign-ins on the build server", scope },
  updateCase: { title: "Unexpected sign-ins on the build server, week 51" },
  closeCase: { reason: "The question is answered." },
  reopenCase: { reason: "A new sign-in appeared." },
  changeCaseScope: { ...scope, reason: "The question became wider." },
  setCaseMember: { role: "case_investigator" },
  requestVerification: { evidence_ids: null },
  requestExport: { reason: "Needed by the auditor." },
  rejectExport: { reason: "Not needed for this question." },
  requestCaseHandover: {
    lead_id: "usr_01k4z6m8n0p2q4r6s8t0v2w4y6",
    reason: "I continue this work with the team.",
  },
  requestCaseRecovery: {
    lead_id: "usr_01k4z6m8n0p2q4r6s8t0v2w4y6",
    reason: "The former owner has left.",
  },
  rejectCaseHandover: { reason: "The team does not need this case." },
};
export const queries = {
  startSignIn: { return: "/projects" },
  finishSignIn: { code: "{{run_code}}", state: "{{run_state}}", iss: "{{issuer}}" },
};
// Members of the examples that would contradict each other if every one were filled in.
export const answers = {
  requestExport: {
    status: "pending_approval",
    evidence_ids: null,
    decided_by: null,
    decided_at: null,
    decision_reason: null,
  },
  createCase: { status: "open", closed_at: null, awaiting_handover: false, scope_confirmed: false },
  verifyAuditEvents: { valid: true, first_invalid_sequence: null, complete: true },
  requestVerification: { status: "completed", verdict: "incomplete", evidence_ids: null },
  askForStep: { action: "run.create", environment_id: null },
  askForFolder: { action: "folder.open", environment_id: null },
  getStepApproval: {
    status: "open",
    action: "run.create",
    content_status: "available",
    content: { command: { argv: ["make", "test"] } },
    notes: ["program_not_recognized"],
    votes: [],
    you_can: ["agree", "refuse"],
  },
  agreeToStep: { status: "agreed", action: "run.create" },
  refuseStep: { status: "refused", action: "run.create" },
  withdrawApproval: { status: "withdrawn", action: "run.create" },
};
export const notes = {
  receiveLogout:
    "Sent by the identity provider when a session ends there. Only a notice that it signed is accepted, so this request can only show the refusal. `services/api-gateway/test/live/keycloak.test.ts` covers the real notice.",
  finishSignIn:
    "The browser comes here from the identity provider with a code. The code belongs to the cookie that the start of the sign-in set and works once. Workflow 1 shows it.",
  getRawEvidence:
    "The second factor has to be from the last 15 minutes. The answer is a reference and never the object.",
  createTenant: "People create organizations instead.",
  askForStep:
    "`request_hash` is the hash that the runtime makes over the content (`agentforge-jcs-1`, with the tag of the action). Whoever changes the content has to make it again, or the answer is 422 `request.validation_failed` with `content_differs`.",
};

const refuse = (code, detail = {}) => ({ code, ...detail });
const denied = refuse("auth.forbidden");
const missing = refuse("resource.not_found");
const own = (o) => ({ org_id: "{{org_id}}", ...o });
// Somebody gives the answer in Postman by hand and the runner does it in a browser of its own.
const browser = (hook) => ({ hook });
// About a request that a program has opened.
const asked = {
  needs: ["run_approval_id"],
  unless: "No program has asked about the step. Only the automated run has one.",
};

export const workflows = [
  {
    name: "Register and confirm the address",
    about:
      "A new person registers on the pages of the identity provider, opens the link in the email and comes back signed in.",
    who: "a new person",
    leaves: "an account at the local identity provider. The automated run deletes it again.",
    manual:
      "Step 1 puts the address of the page into `run_page`. Open it in a browser, register, and open the link in the email in the same browser (http://localhost:58025). The browser then stops at an address that starts with `http://localhost:3200/api/v1/auth/callback`. Copy its `code` and `state` into the environment as `run_code` and `run_state` and run step 2 within a minute. With the web application running, the browser finishes by itself.",
    steps: [
      {
        name: "Ask for the registration page",
        op: "startSignIn",
        query: { prompt: "create", return: "/welcome" },
        check: {
          "The page belongs to the identity provider": [
            `=pm.response.headers.get("Location").startsWith(pm.environment.get("issuer") + "/")`,
          ],
          "The request carries its proof": [
            `=/code_challenge_method=S256/.test(pm.response.headers.get("Location"))`,
          ],
        },
        save: { run_page: "header:Location", run_sign_in_cookie: "cookie:__Host-af_login_" },
        ...browser("register"),
      },
      {
        name: "Come back with the code",
        op: "finishSignIn",
        query: { code: "{{run_code}}", state: "{{run_state}}", iss: "{{issuer}}" },
        cookie: "{{run_sign_in_cookie}}",
        needs: ["run_code"],
        unless: "Register in a browser first, as the description says.",
        check: {
          "The browser goes on to the page it came from": [
            `=pm.response.headers.get("Location") === pm.environment.get("web_origin") + "/welcome"`,
          ],
        },
        save: { run_session: "cookie:__Host-af_session" },
      },
      {
        name: "The new person is signed in, with a confirmed address",
        op: "getSession",
        cookie: "{{run_session}}",
        needs: ["run_session"],
        check: {
          "The address is confirmed": ["user.email_verified", true],
          "There is no second factor yet": ["second_factor_at", null],
        },
        save: { run_csrf: "csrf_token", run_new_user_id: "user.id" },
      },
      {
        name: "The same code does not work twice",
        op: "finishSignIn",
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
        name: "Sign out again",
        op: "signOut",
        cookie: "{{run_session}}",
        headers: [{ key: "X-CSRF-Token", value: "{{run_csrf}}" }],
        needs: ["run_session"],
      },
      {
        name: "The session has ended",
        op: "getSession",
        cookie: "{{run_session}}",
        needs: ["run_session"],
        expect: refuse("auth.session_revoked"),
      },
    ],
  },
  {
    name: "Sign in and manage sessions",
    about:
      "What a web application does with the session cookie: read who is signed in, change something with the CSRF token, and end other sessions.",
    who: "max, signed in twice in two browsers",
    needs: "`session_max` and `session_max_second`, from `pnpm postman:sign-in`",
    leaves: "max with a display name, and one browser session less",
    steps: [
      { name: "What the sign-in page offers", op: "listSignInMethods" },
      { name: "Without credentials", op: "getSession", expect: refuse("auth.unauthenticated") },
      {
        name: "Who is signed in",
        op: "getSession",
        session: "max",
        check: { "It is max": ["user.email", "max.member@northwind.test"] },
        save: { csrf_max: "csrf_token" },
      },
      {
        name: "Read the profile",
        op: "getMe",
        session: "max",
        save: { run_etag: "header:ETag" },
      },
      {
        name: "Without the CSRF token nothing changes",
        op: "updateMe",
        session: "max",
        csrf: false,
        body: { display_name: "Max" },
        expect: refuse("auth.csrf_invalid"),
      },
      {
        name: "Neither from another website",
        op: "updateMe",
        session: "max",
        origin: "https://example.com",
        body: { display_name: "Max" },
        expect: refuse("auth.csrf_invalid"),
      },
      {
        name: "Nor without saying which version was read",
        op: "updateMe",
        session: "max",
        without: ["If-Match"],
        body: { display_name: "Max" },
        expect: refuse("precondition.required"),
      },
      {
        name: "Change the display name",
        op: "updateMe",
        session: "max",
        body: { display_name: "Max {{run}}" },
        check: { "The name has changed": [`=pm.response.json().display_name.startsWith("Max ")`] },
      },
      {
        name: "The former version is out of date",
        op: "updateMe",
        session: "max",
        body: { display_name: "Somebody else" },
        expect: refuse("precondition.failed"),
      },
      {
        name: "Nobody gives themselves a role in the profile",
        op: "updateMe",
        session: "max",
        body: { role: "org_owner" },
        expect: refuse("request.validation_failed", { pointer: "/role" }),
      },
      {
        name: "Both browsers are listed",
        op: "listMySessions",
        session: "max",
        after: [
          "const sessions = pm.response.json().data;",
          `pm.test("Exactly one is the current one", () => pm.expect(sessions.filter((s) => s.current).length).to.equal(1));`,
        ],
        save: {
          run_session_id: "value:sessions.find((s) => s.current).id",
        },
      },
      {
        name: "The current session ends by signing out, not here",
        op: "endMySession",
        session: "max",
        expect: refuse("resource.conflict", { reason: "current_session" }),
      },
      {
        name: "Who the second browser belongs to",
        op: "listMySessions",
        session: "max_second",
        after: ["const sessions = pm.response.json().data;"],
        save: { run_session_id: "value:sessions.find((s) => s.current).id" },
      },
      { name: "End the session in the second browser", op: "endMySession", session: "max" },
      {
        name: "It has ended at once",
        op: "getSession",
        session: "max_second",
        expect: refuse("auth.session_revoked"),
      },
      { name: "End all others", op: "endOtherSessions", session: "max" },
      { name: "The first browser stays signed in", op: "getSession", session: "max" },
    ],
  },
  {
    name: "Second factor and step-up",
    about:
      "A role with power needs a second factor. Max signed in with a password only, so a new role alone is not enough.",
    who: "olivia, max and adam in the example organization Northwind Labs",
    needs: "the example data (`pnpm db:seed`)",
    leaves: "nothing: max gets the former role back",
    steps: [
      {
        name: "Read max's membership",
        op: "getMember",
        as: "olivia",
        path: own({ user_id: "{{user_id}}" }),
        save: { run_etag: "header:ETag" },
      },
      {
        name: "Make max an administrator",
        op: "updateMember",
        as: "olivia",
        path: own({ user_id: "{{user_id}}" }),
        body: { role: "org_admin" },
        check: { "The role is new": ["role", "org_admin"] },
      },
      {
        name: "Max has the role and is asked for a second factor",
        op: "listAuditEvents",
        as: "max",
        path: own(),
        expect: refuse("auth.step_up_required", { acr: "mfa" }),
      },
      {
        name: "Where the web application sends max now",
        op: "startSignIn",
        query: { acr: "mfa", return: "/audit" },
        check: {
          "The provider is asked for the second factor": [
            `=/[?&]acr_values=mfa(&|$)/.test(pm.response.headers.get("Location"))`,
          ],
        },
      },
      {
        name: "Adam proved a second factor and may read",
        op: "listAuditEvents",
        as: "adam",
        path: own(),
        query: { limit: "5" },
      },
      {
        name: "Read max's membership again",
        op: "getMember",
        as: "olivia",
        path: own({ user_id: "{{user_id}}" }),
        save: { run_etag: "header:ETag" },
      },
      {
        name: "Give max the former role back",
        op: "updateMember",
        as: "olivia",
        path: own({ user_id: "{{user_id}}" }),
        body: { role: "member" },
      },
      {
        name: "Now the role is missing, and a factor would not help",
        op: "listAuditEvents",
        as: "max",
        path: own(),
        expect: denied,
      },
    ],
  },
  {
    name: "Create an organization",
    about:
      "Creating, repeating safely, reading in pages, and what other organizations get to see: nothing.",
    who: "olivia, and hana from another organization",
    leaves:
      "an organization `acme-…` that the later workflows use. One person can own 20 organizations.",
    steps: [
      {
        name: "Olivia creates an organization",
        op: "createOrganization",
        as: "olivia",
        body: { name: "Acme {{run}}", slug: "acme-{{run}}" },
        check: {
          "It is governed by several people": ["governance", "managed"],
          "Olivia owns it": ["role", "org_owner"],
        },
        save: { run_org_id: "id", run_etag: "header:ETag", run_tenant_id: "tenant_id" },
      },
      {
        name: "The same request again changes nothing",
        op: "createOrganization",
        as: "olivia",
        again: true,
        body: { name: "Acme {{run}}", slug: "acme-{{run}}" },
        check: {
          "It is the same organization": [
            `=pm.response.json().id === pm.environment.get("run_org_id")`,
          ],
          "The answer says that it is a repetition": [
            `=pm.response.headers.get("Idempotent-Replayed") === "true"`,
          ],
        },
      },
      {
        name: "The same key with another request is a mistake",
        op: "createOrganization",
        as: "olivia",
        again: true,
        body: { name: "Other {{run}}", slug: "other-{{run}}" },
        expect: refuse("idempotency.key_reused"),
      },
      {
        name: "A name for the address can be taken only once",
        op: "createOrganization",
        as: "olivia",
        body: { name: "Copy {{run}}", slug: "acme-{{run}}" },
        expect: refuse("resource.conflict"),
      },
      {
        name: "Creating needs a key",
        op: "createOrganization",
        as: "olivia",
        without: ["Idempotency-Key"],
        body: { name: "Keyless {{run}}", slug: "keyless-{{run}}" },
        expect: refuse("precondition.required"),
      },
      {
        name: "Only JSON is read",
        op: "createOrganization",
        as: "olivia",
        headers: [{ key: "Content-Type", value: "text/plain" }],
        body: { name: "Plain {{run}}", slug: "plain-{{run}}" },
        expect: refuse("request.unsupported_media_type"),
      },
      {
        name: "And not more than a megabyte of it",
        op: "createOrganization",
        as: "olivia",
        before: [`pm.variables.set("long", "x".repeat(1100000));`],
        body: { name: "{{long}}", slug: "long-{{run}}" },
        after: [`pm.variables.set("long", "");`],
        expect: refuse("request.too_large"),
      },
      {
        name: "Read it",
        op: "getOrganization",
        as: "olivia",
        check: {
          "The plan can be seen": [`=pm.response.json().permissions.includes("entitlement.read")`],
        },
      },
      {
        name: "Hana sees no difference between this one",
        op: "getOrganization",
        as: "hana",
        expect: missing,
        save: { run_refusal: "title" },
      },
      {
        name: "and one that does not exist",
        op: "getOrganization",
        as: "hana",
        path: { org_id: "org_7zzzzzzzzzzzzzzzzzzzzzzzzz" },
        expect: missing,
        check: {
          "Both answers read the same": [
            `=pm.response.json().title === pm.environment.get("run_refusal") && !("reason" in pm.response.json())`,
          ],
        },
      },
      {
        name: "Without a token nobody gets that far",
        op: "getOrganization",
        expect: refuse("auth.unauthenticated"),
      },
      {
        name: "With a wrong token neither",
        op: "getOrganization",
        bearer: "not-a-token",
        expect: refuse("auth.unauthenticated"),
      },
      {
        name: "Rename it",
        op: "updateOrganization",
        as: "olivia",
        body: { name: "Acme Robotics {{run}}" },
        check: { "The revision has grown": ["revision", 2] },
      },
      {
        name: "Somebody with the former version is stopped",
        op: "updateOrganization",
        as: "olivia",
        body: { name: "Overwritten" },
        expect: refuse("precondition.failed"),
      },
      {
        name: "The plan and what is used",
        op: "getEntitlements",
        as: "olivia",
        check: { "It lists allowances": [`=pm.response.json().items.length > 0`] },
      },
      {
        name: "The first page of olivia's organizations",
        op: "listMyOrganizations",
        as: "olivia",
        query: { limit: "1" },
        check: { "There is another page": ["page.has_more", true] },
        save: { run_cursor: "page.next_cursor", run_first_id: "data[0].id" },
      },
      {
        name: "The next page",
        op: "listMyOrganizations",
        as: "olivia",
        query: { limit: "1", cursor: "{{run_cursor}}" },
        check: {
          "It goes on with another organization": [
            `=pm.response.json().data[0].id !== pm.environment.get("run_first_id")`,
          ],
        },
      },
      {
        name: "A cursor belongs to the person who got it",
        op: "listMyOrganizations",
        as: "max",
        query: { limit: "1", cursor: "{{run_cursor}}" },
        expect: refuse("request.validation_failed", { pointer: "/cursor" }),
      },
      {
        name: "A page has at most 100 entries",
        op: "listMyOrganizations",
        as: "olivia",
        query: { limit: "101" },
        expect: refuse("request.validation_failed", { pointer: "/limit" }),
      },
    ],
  },
  {
    name: "Invite people and manage members",
    about:
      "An invitation counts for one address and works once. Nobody can give a role above their own.",
    who: "olivia invites adam, sara, audrey, max, ben and ivy",
    needs: "workflow 4",
    leaves: "adam, sara, audrey and max as members of the new organization",
    manual: "Wait a minute before step 24. The automated run dates the first letter back instead.",
    steps: [
      {
        name: "Invite adam as an administrator",
        op: "createInvitation",
        as: "olivia",
        body: { email: "adam.admin@northwind.test", role: "org_admin" },
        check: { "It is waiting": ["status", "pending"] },
        save: { run_invitation_id: "id" },
      },
      {
        name: "One open invitation is enough",
        op: "createInvitation",
        as: "olivia",
        body: { email: "adam.admin@northwind.test", role: "member" },
        expect: refuse("resource.conflict", { reason: "already_invited" }),
      },
      {
        name: "Adam finds it in the list",
        op: "listMyInvitations",
        as: "adam",
        check: {
          "It is there": [
            `=pm.response.json().data.some((i) => i.id === pm.environment.get("run_invitation_id"))`,
          ],
        },
      },
      {
        name: "Max cannot use it",
        op: "acceptInvitation",
        as: "max",
        body: { invitation_id: "{{run_invitation_id}}" },
        expect: missing,
      },
      {
        name: "Adam accepts",
        op: "acceptInvitation",
        as: "adam",
        body: { invitation_id: "{{run_invitation_id}}" },
        check: { "With the role from the invitation": ["role", "org_admin"] },
      },
      {
        name: "It works only once",
        op: "acceptInvitation",
        as: "adam",
        body: { invitation_id: "{{run_invitation_id}}" },
        expect: missing,
      },
      {
        name: "An administrator cannot make an owner",
        op: "createInvitation",
        as: "adam",
        body: { email: "ivy.invitee@northwind.test", role: "org_owner" },
        expect: refuse("policy.self_elevation"),
      },
      ...[
        ["sara", "sara.security", "security_admin"],
        ["audrey", "audrey.auditor", "auditor"],
        ["max", "max.member", "member"],
        ["ben", "ben.billing", "member"],
      ].flatMap(([who, mail, role]) => [
        {
          name: `Invite ${who} as ${role}`,
          op: "createInvitation",
          as: "olivia",
          body: { email: mail + "@northwind.test", role },
          save: { run_invitation_id: "id" },
        },
        {
          name: `${who[0].toUpperCase() + who.slice(1)} accepts`,
          op: "acceptInvitation",
          as: who,
          body: { invitation_id: "{{run_invitation_id}}" },
          check: { "The role is the offered one": ["role", role] },
        },
      ]),
      {
        name: "A member cannot invite",
        op: "createInvitation",
        as: "max",
        body: { email: "ivy.invitee@northwind.test", role: "member" },
        expect: denied,
      },
      {
        name: "Invite ivy",
        op: "createInvitation",
        as: "adam",
        body: { email: "ivy.invitee@northwind.test", role: "member" },
        save: { run_invitation_id: "id" },
      },
      {
        name: "The letter in the local inbox",
        note: "Lists the letters to ivy. It waits up to 20 seconds for the one from this run.",
        elsewhere: {
          url: {
            raw: "{{mail_url}}/api/v1/search?query=to:ivy.invitee@northwind.test",
            host: ["{{mail_url}}"],
            path: ["api", "v1", "search"],
            query: [{ key: "query", value: "to:ivy.invitee@northwind.test" }],
          },
        },
        before: [
          `const wanted = "Acme Robotics " + pm.environment.get("run");`,
          `const look = (left) =>`,
          `  pm.sendRequest(pm.environment.get("mail_url") + "/api/v1/search?query=to:ivy.invitee@northwind.test", (error, answer) => {`,
          `    const there = !error && answer.json().messages.some((m) => m.Subject.includes(wanted));`,
          `    if (!there && left) setTimeout(() => look(left - 1), 500);`,
          `  });`,
          `look(40);`,
        ],
        after: [
          `const wanted = "Acme Robotics " + pm.environment.get("run");`,
          `const letter = pm.response.json().messages.find((m) => m.Subject.includes(wanted));`,
          `pm.test("The letter has arrived", () => pm.expect(typeof letter).to.equal("object"));`,
        ],
        save: { run_letter_id: "value:letter.ID" },
      },
      {
        name: "Open it",
        note: "The link carries its secret after the `#`, which a browser never sends to a server.",
        elsewhere: {
          url: {
            raw: "{{mail_url}}/api/v1/message/{{run_letter_id}}",
            host: ["{{mail_url}}"],
            path: ["api", "v1", "message", "{{run_letter_id}}"],
          },
        },
        save: {
          run_invitation_token:
            "value:/#token=([A-Za-z0-9_-]{43})/.exec(pm.response.json().Text)[1]",
        },
      },
      {
        name: "What the page behind the link shows",
        op: "lookupInvitation",
        headers: [{ key: "Origin", value: "{{web_origin}}" }],
        body: { token: "{{run_invitation_token}}" },
        check: { "It is for ivy": ["email", "ivy.invitee@northwind.test"] },
        save: { run_invitation_cookie: "cookie:__Host-af_invitation" },
      },
      {
        name: "An unknown link says nothing",
        op: "lookupInvitation",
        headers: [{ key: "Origin", value: "{{web_origin}}" }],
        body: { token: "A".repeat(43) },
        expect: missing,
      },
      {
        name: "After the sign-in the invitation is remembered",
        op: "pendingInvitation",
        cookie: "__Host-af_session={{session_ivy}}; {{run_invitation_cookie}}",
        check: {
          "It is the same one": [
            `=pm.response.json().id === pm.environment.get("run_invitation_id")`,
          ],
        },
      },
      {
        name: "Not again within a minute",
        op: "resendInvitation",
        as: "adam",
        note: "`Retry-After` says how many seconds are left.",
        expect: refuse("rate_limit.exceeded"),
        check: {
          "The answer says when": [
            `=Number(pm.response.headers.get("Retry-After")) > 0 && Number(pm.response.headers.get("Retry-After")) <= 60`,
          ],
        },
        ...browser("minute"),
      },
      { name: "A minute later the letter goes out again", op: "resendInvitation", as: "adam" },
      {
        name: "Ivy declines",
        op: "declineInvitation",
        as: "ivy",
        body: { invitation_id: "{{run_invitation_id}}" },
      },
      {
        name: "The link says nothing any more",
        op: "lookupInvitation",
        headers: [{ key: "Origin", value: "{{web_origin}}" }],
        body: { token: "{{run_invitation_token}}" },
        expect: missing,
      },
      {
        name: "Invite ivy once more",
        op: "createInvitation",
        as: "adam",
        body: { email: "ivy.invitee@northwind.test", role: "member" },
        save: { run_invitation_id: "id" },
      },
      { name: "Withdraw it", op: "revokeInvitation", as: "adam" },
      {
        name: "It stays in the list as withdrawn",
        op: "listInvitations",
        as: "adam",
        query: { status: "revoked" },
        check: {
          "It is there": [
            `=pm.response.json().data.some((i) => i.id === pm.environment.get("run_invitation_id"))`,
          ],
        },
      },
      {
        name: "Look for max among the members",
        op: "listMembers",
        as: "adam",
        query: { q: "max.member" },
        check: { "Exactly one is found": [`=pm.response.json().data.length === 1`] },
        save: { run_user_id: "data[0].user_id" },
      },
      {
        name: "Read the membership",
        op: "getMember",
        as: "adam",
        save: { run_etag: "header:ETag" },
      },
      {
        name: "Make max an auditor",
        op: "updateMember",
        as: "adam",
        body: { role: "auditor" },
        save: { run_etag: "header:ETag" },
      },
      {
        name: "and a member again",
        op: "updateMember",
        as: "adam",
        body: { role: "member" },
      },
      {
        name: "Who adam is here",
        op: "listMembers",
        as: "adam",
        query: { role: "org_admin" },
        after: ["const me = pm.response.json().data.find((m) => m.is_you);"],
        save: { run_adam_id: "value:me.user_id", run_etag: `value:'"' + me.revision + '"'` },
      },
      {
        name: "Nobody changes their own role",
        op: "updateMember",
        as: "adam",
        path: { user_id: "{{run_adam_id}}" },
        body: { role: "org_owner" },
        expect: refuse("policy.self_elevation"),
      },
      {
        name: "The last owner cannot leave",
        op: "leaveOrganization",
        as: "olivia",
        expect: refuse("policy.denied", { reason: "last_owner" }),
      },
      {
        name: "Look for ben",
        op: "listMembers",
        as: "olivia",
        query: { q: "ben.billing" },
        save: { run_ben_id: "data[0].user_id" },
      },
      {
        name: "Remove ben",
        op: "removeMember",
        as: "olivia",
        path: { user_id: "{{run_ben_id}}" },
      },
      {
        name: "Ben has lost access at once",
        op: "getOrganization",
        as: "ben",
        expect: missing,
      },
    ],
  },
  {
    name: "Teams, projects and environments",
    about:
      "A private project does not exist for people who are not in it. An archived one can be read and not changed.",
    who: "adam, and max as a member",
    needs: "workflows 4 and 5",
    leaves: "one project in use",
    steps: [
      {
        name: "Create a team",
        op: "createTeam",
        as: "adam",
        body: { name: "Platform", description: "Builds and runs the shared services." },
        save: { run_team_id: "id", run_etag: "header:ETag" },
      },
      {
        name: "A name is used once",
        op: "createTeam",
        as: "adam",
        body: { name: "platform" },
        expect: refuse("resource.conflict"),
      },
      { name: "Add max", op: "addTeamMember", as: "adam" },
      {
        name: "Max is in it",
        op: "listTeamMembers",
        as: "max",
        check: { "One person": [`=pm.response.json().data.length === 1`] },
      },
      {
        name: "Rename it",
        op: "updateTeam",
        as: "adam",
        body: { name: "Shared services" },
      },
      {
        name: "Read it",
        op: "getTeam",
        as: "max",
        check: {
          "The new name": ["name", "Shared services"],
          "The number of people": ["member_count", 1],
        },
      },
      { name: "Teams of the organization", op: "listTeams", as: "max", query: { q: "shared" } },
      { name: "A member cannot delete it", op: "deleteTeam", as: "max", expect: denied },
      { name: "Take max out", op: "removeTeamMember", as: "adam" },
      { name: "Delete it", op: "deleteTeam", as: "adam" },
      { name: "It is gone", op: "getTeam", as: "max", expect: missing },
      {
        name: "Create a private project",
        op: "createProject",
        as: "adam",
        body: { name: "Warehouse", slug: "warehouse", visibility: "private" },
        save: { run_project_id: "id", run_etag: "header:ETag" },
      },
      {
        name: "For max it does not exist",
        op: "getProject",
        as: "max",
        expect: missing,
      },
      {
        name: "Let max read it",
        op: "setProjectMember",
        as: "adam",
        body: { role: "project_viewer" },
      },
      {
        name: "Now it does",
        op: "getProject",
        as: "max",
        check: { "With the given role": ["role", "project_viewer"] },
      },
      {
        name: "A viewer cannot change it",
        op: "updateProject",
        as: "max",
        body: { name: "Mine" },
        expect: denied,
      },
      {
        name: "Adam can",
        op: "updateProject",
        as: "adam",
        body: { description: "Stock and deliveries." },
      },
      {
        name: "Who is in the project",
        op: "listProjectMembers",
        as: "adam",
        check: {
          "Max is listed": [
            `=pm.response.json().data.some((m) => m.user_id === pm.environment.get("run_user_id"))`,
          ],
        },
      },
      {
        name: "Create an environment",
        op: "createEnvironment",
        as: "adam",
        body: { name: "staging", class: "staging" },
        save: { run_environment_id: "id", run_etag: "header:ETag" },
      },
      {
        name: "Rename it",
        op: "updateEnvironment",
        as: "adam",
        body: { name: "pre-production" },
      },
      {
        name: "Environments of the project",
        op: "listEnvironments",
        as: "max",
        check: { "One is there": ["data[0].name", "pre-production"] },
      },
      { name: "Delete it", op: "deleteEnvironment", as: "adam" },
      {
        name: "Archive the project",
        op: "archiveProject",
        as: "adam",
        check: { "It is archived": ["status", "archived"] },
      },
      {
        name: "An archived project takes nothing new",
        op: "createEnvironment",
        as: "adam",
        body: { name: "test", class: "test" },
        expect: refuse("resource.conflict", { reason: "archived" }),
      },
      {
        name: "It is listed as archived",
        op: "listProjects",
        as: "adam",
        query: { status: "archived" },
      },
      {
        name: "Restore it",
        op: "restoreProject",
        as: "adam",
        check: { "It is back": ["status", "active"] },
      },
      { name: "Take max out", op: "removeProjectMember", as: "adam" },
      {
        name: "For max it is gone again",
        op: "getProject",
        as: "max",
        expect: missing,
      },
    ],
  },
  {
    name: "Evidence in a personal workspace",
    about:
      "Somebody who works alone opens cases without a second person. Raw evidence and exports stay closed, because they need one.",
    who: "olivia, in a personal workspace",
    needs: "a confirmed address",
    leaves: "an open case in the workspace. Its owner cannot close it alone.",
    steps: [
      {
        name: "Olivia's workspace",
        op: "ensurePersonalWorkspace",
        as: "olivia",
        check: { "One person governs it": ["governance", "personal"] },
        save: { run_home_id: "id" },
      },
      {
        name: "Asking again gives the same one",
        op: "ensurePersonalWorkspace",
        as: "olivia",
        check: {
          "It is the same": [`=pm.response.json().id === pm.environment.get("run_home_id")`],
        },
      },
      {
        name: "Nobody else can come in",
        op: "createInvitation",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        body: { email: "max.member@northwind.test", role: "member" },
        expect: refuse("policy.denied", { reason: "personal_workspace" }),
      },
      {
        name: "Open a case",
        op: "createCase",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        body: {
          title: "My machine {{run}}",
          scope: { purpose: "exercise", source_ids: ["example-own-machine"] },
        },
        check: {
          "Olivia works on it alone": ["role", "case_personal"],
          "Raw evidence is not among the permissions": [
            `=!pm.response.json().permissions.includes("evidence.read_raw")`,
          ],
        },
        save: { run_case_id: "id" },
      },
      {
        name: "Named records cannot be claimed",
        op: "createCase",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        body: {
          title: "Claimed {{run}}",
          scope: {
            purpose: "exercise",
            source_ids: ["example-own-machine"],
            evidence_ranges: [
              {
                first_evidence_id: "evd_01k4z6m8n0p2q4r6s8t0v2w4y6",
                last_evidence_id: "evd_01k4z6m8n0p2q4r6s8t0v2w4y6",
              },
            ],
          },
        },
        expect: refuse("request.validation_failed", { pointer: "/scope/evidence_ranges" }),
      },
      {
        name: "Without an evidence store there is no answer about evidence",
        op: "listEvidence",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        expect: refuse("evidence.store_unavailable"),
      },
      {
        name: "Raw evidence needs a second person",
        op: "getRawEvidence",
        as: "olivia",
        path: { org_id: "{{run_home_id}}", evidence_id: "evd_01k4z6m8n0p2q4r6s8t0v2w4y6" },
        expect: denied,
      },
      {
        name: "Ask for an export",
        op: "requestExport",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        body: { reason: "To see what happens." },
        check: { "Nobody could approve it": ["approver_available", false] },
        save: { run_export_id: "id" },
      },
      {
        name: "Olivia cannot approve it",
        op: "approveExport",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        expect: denied,
      },
      {
        name: "Take the request back",
        op: "cancelExport",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        check: { "It is cancelled": ["status", "cancelled"] },
      },
      {
        name: "Closing a case takes a second person as well",
        op: "closeCase",
        as: "olivia",
        path: { org_id: "{{run_home_id}}" },
        body: { reason: "End of the exercise." },
        expect: denied,
      },
    ],
  },
  {
    name: "Evidence in a managed organization",
    about:
      "Owning an organization does not open its evidence. Somebody has to be a member of the case, and nobody adds themselves.",
    who: "sara as security administrator, adam, audrey and olivia",
    needs: "workflows 4 and 5",
    leaves: "a case with adam as investigator and audrey as viewer",
    steps: [
      {
        name: "Sara opens a case",
        op: "createCase",
        as: "sara",
        body: { title: "Sign-ins {{run}}", description: "An exercise with synthetic data.", scope },
        check: {
          "Opening it does not make Olivia a member": ["role", null],
          "The evidence store has not confirmed the scope": ["scope_confirmed", false],
        },
        save: { run_case_id: "id", run_etag: "header:ETag" },
      },
      {
        name: "Olivia owns the organization and not the case",
        op: "listEvidence",
        as: "olivia",
        expect: missing,
      },
      {
        name: "Sara cannot join it alone",
        op: "setCaseMember",
        as: "sara",
        path: { user_id: "{{user_sara_id}}" },
        body: { role: "case_lead" },
        expect: refuse("policy.self_elevation"),
      },
      {
        name: "Sara makes adam an investigator",
        op: "setCaseMember",
        as: "sara",
        path: { user_id: "{{run_adam_id}}" },
        body: { role: "case_investigator" },
      },
      {
        name: "Look for audrey",
        op: "listMembers",
        as: "olivia",
        query: { q: "audrey.auditor" },
        save: { run_audrey_id: "data[0].user_id" },
      },
      {
        name: "and audrey a viewer",
        op: "setCaseMember",
        as: "sara",
        path: { user_id: "{{run_audrey_id}}" },
        body: { role: "case_viewer" },
      },
      {
        name: "Who is in the case",
        op: "listCaseMembers",
        as: "sara",
        check: { "Two people": [`=pm.response.json().data.length === 2`] },
      },
      {
        name: "Adam may ask, and the store is not there",
        op: "listEvidence",
        as: "adam",
        note: "503 says that nothing is known. An empty list would say that there is no evidence.",
        expect: refuse("evidence.store_unavailable"),
      },
      {
        name: "The same for one record",
        op: "getEvidence",
        as: "adam",
        path: { evidence_id: "evd_01k4z6m8n0p2q4r6s8t0v2w4y6" },
        expect: refuse("evidence.store_unavailable"),
      },
      {
        name: "for its raw object",
        op: "getRawEvidence",
        as: "adam",
        path: { evidence_id: "evd_01k4z6m8n0p2q4r6s8t0v2w4y6" },
        expect: refuse("evidence.store_unavailable"),
      },
      {
        name: "for the timeline",
        op: "listTimeline",
        as: "adam",
        expect: refuse("evidence.store_unavailable"),
      },
      {
        name: "for the custody history",
        op: "listCustody",
        as: "adam",
        expect: refuse("evidence.store_unavailable"),
      },
      {
        name: "and for a verification",
        op: "requestVerification",
        as: "adam",
        body: { evidence_ids: null },
        expect: refuse("evidence.store_unavailable"),
      },
      {
        name: "A viewer never sees raw evidence",
        op: "getRawEvidence",
        as: "audrey",
        path: { evidence_id: "evd_01k4z6m8n0p2q4r6s8t0v2w4y6" },
        expect: denied,
      },
      {
        name: "Every attempt is in the audit trail",
        op: "listAuditEvents",
        as: "sara",
        query: { target_id: "{{run_case_id}}", limit: "100" },
        check: {
          "The refused ones as well": [
            `=pm.response.json().data.some((e) => e.outcome === "denied")`,
          ],
        },
      },
      {
        name: "Hana's organization knows nothing about it",
        op: "getCase",
        as: "hana",
        expect: missing,
      },
    ],
  },
  {
    name: "Cases and their scope",
    about:
      "The scope says which evidence a case may see. Each change is a new revision with a reason, and nothing is overwritten.",
    who: "sara and adam",
    needs: "workflow 8",
    leaves: "the case, open, with its third scope",
    steps: [
      {
        name: "A scope needs a source",
        op: "createCase",
        as: "sara",
        body: { title: "Empty", scope: { purpose: "exercise", source_ids: [] } },
        expect: refuse("request.validation_failed", { pointer: "/scope/source_ids" }),
      },
      {
        name: "A purpose comes from the list",
        op: "createCase",
        as: "sara",
        body: { title: "Curious", scope: { purpose: "curiosity", source_ids: [source] } },
        expect: refuse("request.validation_failed", { pointer: "/scope/purpose" }),
      },
      {
        name: "An end lies after its beginning",
        op: "createCase",
        as: "sara",
        body: {
          title: "Backwards",
          scope: {
            ...scope,
            ingested_from: "2026-12-02T00:00:00Z",
            ingested_until: "2026-12-01T00:00:00Z",
          },
        },
        expect: refuse("request.validation_failed", { pointer: "/scope/ingested_until" }),
      },
      {
        name: "An auditor cannot open a case",
        op: "createCase",
        as: "audrey",
        body: { title: "Not mine", scope },
        expect: denied,
      },
      {
        name: "Read the case",
        op: "getCase",
        as: "sara",
        save: { run_etag: "header:ETag" },
      },
      {
        name: "Rename it",
        op: "updateCase",
        as: "sara",
        body: { title: "Sign-ins {{run}}, week 51" },
        save: { run_scope_etag: `value:'"' + pm.response.json().scope.revision + '"'` },
      },
      {
        name: "Look at a second source",
        op: "changeCaseScope",
        as: "sara",
        match: "{{run_scope_etag}}",
        note: "`If-Match` names the revision of the scope, not the one of the case.",
        body: {
          purpose: "exercise",
          source_ids: [source, "example-web-server"],
          reason: "The sign-ins came through the web server.",
        },
        check: { "It is the second scope": ["revision", 2] },
        save: { run_new_etag: "header:ETag" },
      },
      {
        name: "A change made from the former scope is refused",
        op: "changeCaseScope",
        as: "sara",
        match: "{{run_scope_etag}}",
        body: { ...scope, reason: "I did not see the change." },
        expect: refuse("precondition.failed"),
      },
      {
        name: "Go back to one source",
        op: "changeCaseScope",
        as: "sara",
        match: "{{run_new_etag}}",
        body: { ...scope, reason: "The web server was not involved." },
        check: { "It is the third scope": ["revision", 3] },
      },
      {
        name: "All three stay on record",
        op: "listCaseScopeRevisions",
        as: "adam",
        check: { "Three scopes": [`=pm.response.json().data.length === 3`] },
      },
      {
        name: "Close the case",
        op: "closeCase",
        as: "sara",
        body: { reason: "The question is answered." },
        check: { "It is closed": ["status", "closed"] },
      },
      {
        name: "A closed case takes no changes",
        op: "requestExport",
        as: "adam",
        body: { reason: "Too late." },
        expect: refuse("resource.conflict", { reason: "case_closed" }),
      },
      {
        name: "Open it again",
        op: "reopenCase",
        as: "sara",
        body: { reason: "A new sign-in appeared." },
        check: { "It is open": ["status", "open"] },
      },
      {
        name: "Cases of the organization",
        op: "listCases",
        as: "sara",
        query: { status: "open" },
        check: {
          "It is among them": [
            `=pm.response.json().data.some((c) => c.id === pm.environment.get("run_case_id"))`,
          ],
        },
      },
      {
        name: "Verifications that were asked for",
        op: "listVerifications",
        as: "adam",
      },
    ],
  },
  {
    name: "Read and verify evidence",
    about:
      "Uses the synthetic evidence store of the automated tests, with the published example records. It never runs against a real store: `evidence_store` has to be `synthetic`, which only the test run sets.",
    who: "adam and audrey, with a case that sara opens",
    needs: "workflows 4, 5 and 8, and the synthetic evidence store",
    leaves: "a closed case",
    manual: "This folder is skipped. It needs the synthetic evidence store of the tests.",
    only: "synthetic",
    steps: [
      {
        name: "Sara opens a case for the synthetic source",
        op: "createCase",
        as: "sara",
        body: {
          title: "Synthetic {{run}}",
          scope: { purpose: "exercise", source_ids: ["synthetic-collector-0001"] },
        },
        save: { run_evidence_case_id: "id" },
      },
      {
        name: "Adam investigates",
        op: "setCaseMember",
        as: "sara",
        path: { case_id: "{{run_evidence_case_id}}", user_id: "{{run_adam_id}}" },
        body: { role: "case_investigator" },
      },
      {
        name: "Audrey looks on",
        op: "setCaseMember",
        as: "sara",
        path: { case_id: "{{run_evidence_case_id}}", user_id: "{{run_audrey_id}}" },
        body: { role: "case_viewer" },
      },
      {
        name: "Nothing is shown before the store has confirmed the scope",
        op: "listEvidence",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
        expect: refuse("evidence.store_unavailable"),
        ...browser("evidence"),
      },
      {
        name: "The first page",
        op: "listEvidence",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
        query: { limit: "2" },
        check: {
          "Two records": [`=pm.response.json().data.length === 2`],
          "The API does not claim that the list is complete": ["completeness", "not_reported"],
        },
        save: { run_cursor: "page.next_cursor", run_evidence_id: "data[0].evidence_id" },
      },
      {
        name: "The next page",
        op: "listEvidence",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
        query: { limit: "2", cursor: "{{run_cursor}}" },
      },
      {
        name: "Only one kind of event",
        op: "listEvidence",
        as: "audrey",
        path: { case_id: "{{run_evidence_case_id}}" },
        query: { source_id: "synthetic-collector-0001" },
      },
      {
        name: "One record",
        op: "getEvidence",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
        check: {
          "It is the one that was asked for": [
            `=pm.response.json().evidence_id === pm.environment.get("run_evidence_id")`,
          ],
        },
      },
      {
        name: "A record outside the scope does not exist",
        op: "getEvidence",
        as: "adam",
        path: {
          case_id: "{{run_evidence_case_id}}",
          evidence_id: "evd_7zzzzzzzzzzzzzzzzzzzzzzzzz",
        },
        expect: missing,
      },
      {
        name: "The reference to the raw object",
        op: "getRawEvidence",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
      },
      {
        name: "Not for a viewer",
        op: "getRawEvidence",
        as: "audrey",
        path: { case_id: "{{run_evidence_case_id}}" },
        expect: denied,
      },
      {
        name: "The timeline",
        op: "listTimeline",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
      },
      {
        name: "The custody history",
        op: "listCustody",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
      },
      {
        name: "Ask for a verification",
        op: "requestVerification",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
        body: { evidence_ids: null },
        check: { "The verdict is the store's": ["verdict", "incomplete"] },
        save: { run_verification_id: "id" },
      },
      {
        name: "Read it again",
        op: "getVerification",
        as: "audrey",
        path: { case_id: "{{run_evidence_case_id}}" },
        check: { "It has finished": ["status", "completed"] },
      },
      {
        name: "Verifications of the case",
        op: "listVerifications",
        as: "audrey",
        path: { case_id: "{{run_evidence_case_id}}" },
        check: { One: [`=pm.response.json().data.length === 1`] },
      },
      {
        name: "Another organization learns nothing",
        op: "listEvidence",
        as: "hana",
        path: { case_id: "{{run_evidence_case_id}}" },
        expect: missing,
      },
      {
        name: "Close the case",
        op: "closeCase",
        as: "sara",
        path: { case_id: "{{run_evidence_case_id}}" },
        body: { reason: "End of the exercise." },
      },
      {
        name: "A closed case shows no evidence",
        op: "listEvidence",
        as: "adam",
        path: { case_id: "{{run_evidence_case_id}}" },
        expect: refuse("resource.conflict", { reason: "case_closed" }),
      },
    ],
  },
  {
    name: "Ask for an export and approve it",
    about:
      "One person asks and another decides, with a second factor from the last 15 minutes. The bundle itself comes with the evidence store.",
    who: "adam asks, sara decides",
    needs: "workflows 4, 5 and 8",
    leaves: "three decided requests",
    manual:
      "If a decision answers `auth.step_up_required`, the sign-in is older than 15 minutes. Run `pnpm postman:sign-in` again.",
    steps: [
      {
        name: "Adam leads the case now, and may decide about exports",
        op: "setCaseMember",
        as: "sara",
        path: { user_id: "{{run_adam_id}}" },
        body: { role: "case_lead" },
      },
      {
        name: "Adam asks for everything in the scope",
        op: "requestExport",
        as: "adam",
        body: { reason: "Needed by the auditor." },
        check: {
          "It waits for a decision": ["status", "pending_approval"],
          "Somebody can decide": ["approver_available", true],
        },
        save: { run_export_id: "id" },
      },
      {
        name: "but not about a request of the same person",
        op: "approveExport",
        as: "adam",
        expect: refuse("policy.separation_of_duties"),
      },
      {
        name: "Sara approves",
        op: "approveExport",
        as: "sara",
        check: {
          "It is approved": ["status", "approved"],
          "There is no bundle yet": ["bundle_status", "unavailable"],
        },
      },
      {
        name: "A decision is final",
        op: "rejectExport",
        as: "sara",
        body: { reason: "On second thought." },
        expect: refuse("resource.conflict", { reason: "already_decided" }),
      },
      {
        name: "Adam asks again",
        op: "requestExport",
        as: "adam",
        body: { reason: "Another copy." },
        save: { run_export_id: "id" },
      },
      {
        name: "Sara says no, with a reason",
        op: "rejectExport",
        as: "sara",
        body: { reason: "One copy is enough." },
        check: { "The reason is kept": ["decision_reason", "One copy is enough."] },
      },
      {
        name: "A third request",
        op: "requestExport",
        as: "adam",
        body: { reason: "By mistake." },
        save: { run_export_id: "id" },
      },
      {
        name: "Adam takes it back",
        op: "cancelExport",
        as: "adam",
        check: { "It is cancelled": ["status", "cancelled"] },
      },
      {
        name: "Read it",
        op: "getExport",
        as: "sara",
        check: { "It stays on record": ["status", "cancelled"] },
      },
      {
        name: "All requests",
        op: "listExports",
        as: "sara",
        check: { Three: [`=pm.response.json().data.length === 3`] },
      },
    ],
  },
  {
    name: "Settings and the audit trail",
    about:
      "An organization can only be stricter than the platform. Every change is on record, and the record can be checked.",
    who: "olivia and sara",
    needs: "workflow 4",
    leaves: "the default settings",
    steps: [
      {
        name: "What can be set",
        op: "listSettings",
        as: "olivia",
        after: [
          `const setting = pm.response.json().data.find((s) => s.key === "auth.session.absolute_lifetime");`,
        ],
        save: { run_etag: `value:'"' + setting.revision + '"'` },
      },
      {
        name: "Longer than the platform allows",
        op: "changeSetting",
        as: "olivia",
        path: { setting_key: "auth.session.absolute_lifetime" },
        body: { value: 24 },
        expect: refuse("policy.denied", { reason: "exceeds_restriction" }),
      },
      {
        name: "Sessions of at most eight hours",
        op: "changeSetting",
        as: "olivia",
        path: { setting_key: "auth.session.absolute_lifetime" },
        body: { value: 8, reason: "Shorter sessions for everybody." },
        check: { "The value is the organization's": ["source", "organization"] },
        save: { run_etag: "header:ETag" },
      },
      {
        name: "Back to the default",
        op: "changeSetting",
        as: "olivia",
        path: { setting_key: "auth.session.absolute_lifetime" },
        body: { value: null, reason: "End of the exercise." },
        check: { "The value is the platform's": ["source", "default"] },
      },
      {
        name: "Both changes are kept",
        op: "listSettingChanges",
        as: "olivia",
        path: { setting_key: "auth.session.absolute_lifetime" },
        check: { Two: [`=pm.response.json().data.length === 2`] },
      },
      {
        name: "The newest entries of the audit trail",
        op: "listAuditEvents",
        as: "sara",
        query: { limit: "10" },
        check: { Ten: [`=pm.response.json().data.length === 10`] },
      },
      {
        name: "Nothing in it was changed afterwards",
        op: "verifyAuditEvents",
        as: "sara",
        check: { "The chain is intact": ["valid", true] },
      },
    ],
  },
  {
    name: "Service identities",
    about:
      "A program gets its own identity with a short list of things it may do. Its secret is shown once.",
    who: "olivia, and a program",
    needs: "workflows 4 and 6",
    leaves: "a disabled identity",
    steps: [
      {
        name: "Create an identity for a program",
        op: "createServiceIdentity",
        as: "olivia",
        body: { name: "Reporter {{run}}", kind: "automation", allowed_actions: ["project.read"] },
        check: {
          "Its secret is in this answer only": [`=pm.response.json().client_secret.length > 20`],
        },
        save: {
          run_service_identity_id: "id",
          run_client_id: "client_id",
          run_client_secret: "client_secret",
        },
      },
      {
        name: "The secret is not shown again",
        op: "getServiceIdentity",
        as: "olivia",
        check: { "It is missing": [`=!("client_secret" in pm.response.json())`] },
        save: { run_etag: "header:ETag" },
      },
      {
        name: "The program gets a token",
        note: "The client credentials grant at the identity provider.",
        elsewhere: {
          method: "POST",
          url: "{{issuer}}/protocol/openid-connect/token",
          form: { grant_type: "client_credentials" },
          auth: {
            type: "basic",
            basic: [
              { key: "username", value: "{{run_client_id}}", type: "string" },
              { key: "password", value: "{{run_client_secret}}", type: "string" },
            ],
          },
        },
        save: { run_service_token: "access_token" },
      },
      {
        name: "It reads projects",
        op: "listProjects",
        bearer: "{{run_service_token}}",
      },
      {
        name: "and nothing else",
        op: "listTeams",
        bearer: "{{run_service_token}}",
        expect: denied,
      },
      {
        name: "Let it read teams",
        op: "updateServiceIdentity",
        as: "olivia",
        body: { allowed_actions: ["project.read", "team.read"] },
      },
      {
        name: "Now it can, with the same token",
        op: "listTeams",
        bearer: "{{run_service_token}}",
      },
      {
        name: "Give it a new secret",
        op: "rotateServiceIdentity",
        as: "olivia",
        body: {},
        check: {
          "It is another one": [
            `=pm.response.json().client_secret !== pm.environment.get("run_client_secret")`,
          ],
        },
      },
      {
        name: "The former secret has stopped working",
        elsewhere: {
          method: "POST",
          url: "{{issuer}}/protocol/openid-connect/token",
          form: { grant_type: "client_credentials" },
          auth: {
            type: "basic",
            basic: [
              { key: "username", value: "{{run_client_id}}", type: "string" },
              { key: "password", value: "{{run_client_secret}}", type: "string" },
            ],
          },
        },
        expect: 401,
      },
      {
        name: "Identities of the organization",
        op: "listServiceIdentities",
        as: "olivia",
        query: { status: "active" },
      },
      {
        name: "Switch it off",
        op: "disableServiceIdentity",
        as: "olivia",
        check: { "It is off": ["status", "disabled"] },
      },
      {
        name: "Its token has stopped working",
        op: "listProjects",
        bearer: "{{run_service_token}}",
        expect: refuse("auth.unauthenticated"),
      },
    ],
  },
  {
    name: "Turn a personal workspace into an organization",
    about:
      "The history of a personal workspace closes when others can join, also for its owner. Opening a case from that time takes two people.",
    who: "pat, a new person with a second factor; sara; olivia as a later owner",
    needs: "tokens for pat, which only the automated run has, because this cannot be undone",
    leaves: "an organization with its history. The automated run deletes the account of pat.",
    manual:
      "Register somebody with an authenticator app, sign in with their account under Authorization, and put the token into `token_pat`.",
    steps: [
      {
        name: "Pat's workspace",
        op: "ensurePersonalWorkspace",
        as: "pat",
        needs: ["token_pat"],
        unless: "Only the automated run has an account for this.",
        save: { run_home_id: "id" },
      },
      ...["First", "Second", "Third"].map((title) => ({
        name: `${title} case`,
        op: "createCase",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}" },
        body: {
          title: `${title} {{run}}`,
          scope: { purpose: "exercise", source_ids: ["pats-machine"] },
        },
        save: { [`run_${title.toLowerCase()}_case_id`]: "id" },
      })),
      {
        name: "An open request for an export",
        op: "requestExport",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_first_case_id}}" },
        body: { reason: "Before the conversion." },
      },
      {
        name: "Turn the workspace into an organization",
        op: "convertOrganization",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}" },
        check: { "It is governed with others now": ["governance", "managed"] },
      },
      {
        name: "The case is closed, also for pat",
        op: "getCase",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_first_case_id}}" },
        expect: missing,
      },
      {
        name: "A new personal workspace is another organization",
        op: "ensurePersonalWorkspace",
        as: "pat",
        needs: ["token_pat"],
        check: {
          "It is not the former one": [
            `=pm.response.json().id !== pm.environment.get("run_home_id")`,
          ],
          "Pat governs it alone": ["governance", "personal"],
        },
      },
      {
        name: "Which cases are closed",
        op: "listHistoricalCases",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}" },
        check: { "All three": [`=pm.response.json().data.length === 3`] },
      },
      {
        name: "Invite sara",
        op: "createInvitation",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}" },
        body: { email: "sara.security@northwind.test", role: "security_admin" },
        save: { run_invitation_id: "id" },
      },
      {
        name: "Sara accepts",
        op: "acceptInvitation",
        as: "sara",
        needs: ["token_pat"],
        body: { invitation_id: "{{run_invitation_id}}" },
      },
      {
        name: "Who pat is",
        op: "getMe",
        as: "pat",
        needs: ["token_pat"],
        save: { run_pat_id: "id" },
      },
      {
        name: "Pat asks to open the first case",
        op: "requestCaseHandover",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_first_case_id}}" },
        body: { lead_id: "{{run_pat_id}}", reason: "I continue this work with the team." },
        check: { "Somebody can decide": ["approver_available", true] },
        save: { run_handover_id: "id" },
      },
      {
        name: "Pat cannot approve it",
        op: "approveCaseHandover",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_first_case_id}}" },
        expect: denied,
      },
      {
        name: "Sara approves",
        op: "approveCaseHandover",
        as: "sara",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_first_case_id}}" },
        check: { "It is approved": ["status", "approved"] },
      },
      {
        name: "Pat leads the case",
        op: "getCase",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_first_case_id}}" },
        check: { "As its lead": ["role", "case_lead"] },
      },
      {
        name: "But no evidence leaves an organization with such a history",
        op: "requestExport",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_first_case_id}}" },
        body: { reason: "The team wants a copy." },
        expect: refuse("resource.conflict", { reason: "historical_evidence" }),
      },
      {
        name: "Pat asks for the second one",
        op: "requestCaseHandover",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_second_case_id}}" },
        body: { lead_id: "{{run_pat_id}}", reason: "This one as well." },
        save: { run_handover_id: "id" },
      },
      {
        name: "Sara says no",
        op: "rejectCaseHandover",
        as: "sara",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_second_case_id}}" },
        body: { reason: "The team does not need it." },
        check: { "It is rejected": ["status", "rejected"] },
      },
      {
        name: "Invite olivia as a second owner",
        op: "createInvitation",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}" },
        body: { email: "olivia.owner@northwind.test", role: "org_owner" },
        save: { run_invitation_id: "id" },
      },
      {
        name: "Olivia accepts",
        op: "acceptInvitation",
        as: "olivia",
        needs: ["token_pat"],
        body: { invitation_id: "{{run_invitation_id}}" },
      },
      {
        name: "While pat is there, olivia cannot ask in their place",
        op: "requestCaseRecovery",
        as: "olivia",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_third_case_id}}" },
        body: { lead_id: "{{user_olivia_id}}", reason: "I want to see it." },
        expect: refuse("policy.denied", { reason: "personal_owner_present" }),
      },
      {
        name: "Pat leaves",
        op: "leaveOrganization",
        as: "pat",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}" },
      },
      {
        name: "Now olivia can ask",
        op: "requestCaseRecovery",
        as: "olivia",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_third_case_id}}" },
        body: { lead_id: "{{user_olivia_id}}", reason: "The former owner has left." },
        check: { "It is marked as a recovery": ["recovery", true] },
        save: { run_handover_id: "id" },
      },
      {
        name: "Sara approves",
        op: "approveCaseHandover",
        as: "sara",
        needs: ["token_pat"],
        path: { org_id: "{{run_home_id}}", case_id: "{{run_third_case_id}}" },
        check: { "It is approved": ["status", "approved"] },
      },
    ],
  },
  {
    name: "Tenants for the platform's services",
    about:
      "A tenant is the boundary around a customer's data. People get one with their organization. Only the provisioning service creates one directly.",
    who: "the synthetic service `svc-dev-provisioner`, and olivia",
    needs:
      "`token_provisioner`, from `pnpm postman:sign-in`. It is there when `.env` says `PROVISIONER_CLIENT_ID=svc-dev-provisioner`.",
    leaves: "an empty tenant",
    steps: [
      {
        name: "The service creates a tenant",
        op: "createTenant",
        as: "provisioner",
        needs: ["token_provisioner"],
        unless: "Set PROVISIONER_CLIENT_ID in .env first.",
        body: { slug: "tenant-{{run}}", display_name: "Tenant {{run}}" },
        check: { "It is active": ["status", "active"] },
      },
      {
        name: "A person cannot",
        op: "createTenant",
        as: "olivia",
        body: { slug: "mine-{{run}}", display_name: "Mine {{run}}" },
        expect: denied,
      },
      {
        name: "Olivia's tenants",
        op: "listTenants",
        as: "olivia",
        query: { limit: "2" },
      },
      {
        name: "One of them",
        op: "getTenant",
        as: "olivia",
        check: {
          "It is the one of the new organization": [
            `=pm.response.json().id === pm.environment.get("run_tenant_id")`,
          ],
        },
      },
      { name: "Hana cannot see it", op: "getTenant", as: "hana", expect: missing },
    ],
  },
  {
    name: "Let support look, and stop it",
    about:
      "Support asks, and the organization decides. What was allowed can be ended at any moment.",
    who: "olivia, who owns the organization of workflow 4, adam as its administrator, and hana from another organization",
    needs:
      "a request of support for that organization. The automated run asks for one as a member of the staff.",
    leaves: "one declined and one ended access",
    manual:
      "Requests come from the staff collection: put the ID of the organization (`run_org_id`) into the staff environment as `org_id`, and send *Reference > Delegated access > Ask a customer for access*. Do this before step 2 and once more before step 6. Without a request the steps that need one are skipped.",
    steps: [
      {
        name: "Nobody from support has asked for anything",
        op: "listOrganizationSupportAccess",
        as: "olivia",
        ...browser("support"),
      },
      {
        name: "Support has asked",
        op: "listOrganizationSupportAccess",
        as: "olivia",
        query: { state: "requested" },
        check: {
          "Olivia can decide": [
            `=pm.response.json().data.every((a) => a.can.join() === "grant,decline")`,
          ],
          "Nothing can be read yet": [`=pm.response.json().data.every((a) => !a.expires_at)`],
        },
        save: { run_grant_id: `value:(pm.response.json().data[0] || {}).id || ""` },
      },
      {
        name: "An administrator sees the request and cannot decide",
        op: "grantSupportAccess",
        as: "adam",
        needs: ["run_grant_id"],
        unless: "Nobody from support has asked. Use the staff collection first.",
        expect: denied,
      },
      {
        name: "For another organization there is no such request",
        op: "grantSupportAccess",
        as: "hana",
        needs: ["run_grant_id"],
        expect: missing,
      },
      {
        name: "Olivia says no",
        op: "declineSupportAccess",
        as: "olivia",
        needs: ["run_grant_id"],
        check: { "It is declined": ["state", "declined"], "And that is final": ["can", []] },
        ...browser("support"),
      },
      {
        name: "Support asks again",
        op: "listOrganizationSupportAccess",
        as: "olivia",
        query: { state: "requested" },
        save: { run_grant_id: `value:(pm.response.json().data[0] || {}).id || ""` },
      },
      {
        name: "Olivia lets them read",
        op: "grantSupportAccess",
        as: "olivia",
        needs: ["run_grant_id"],
        check: {
          "Support can read now": ["state", "active"],
          "For as long as they asked for": [
            `=Date.parse(pm.response.json().expires_at) - Date.parse(pm.response.json().decided_at) <= pm.response.json().minutes * 60000`,
          ],
          "Olivia can end it": ["can", ["revoke"]],
        },
      },
      {
        name: "What was allowed cannot be declined any more",
        op: "declineSupportAccess",
        as: "olivia",
        needs: ["run_grant_id"],
        expect: refuse("resource.conflict"),
      },
      {
        name: "Olivia ends it",
        op: "revokeSupportAccess",
        as: "olivia",
        needs: ["run_grant_id"],
        check: { "It is over": ["state", "ended"], "By the customer": ["ended_by", "customer"] },
      },
      {
        name: "All of it stands in the audit trail",
        op: "listAuditEvents",
        as: "olivia",
        needs: ["run_grant_id"],
        query: { action: "support_access.revoked" },
        check: {
          "With the request it is about": [
            `=pm.response.json().data[0].target.id === pm.environment.get("run_grant_id")`,
          ],
        },
      },
      {
        name: "What the platform has to say",
        op: "listNotices",
        as: "olivia",
        check: { "Changes are possible": ["changes_paused", false] },
      },
    ],
  },
  {
    name: "Ask for a step and let somebody agree",
    about:
      "The rules of the platform want somebody else to agree before a run starts in staging. Nobody agrees to what they asked for themselves, and one refusal ends the request. A request opens when a program asks whether the step may be.",
    who: "max, who maintains a project and asks; adam as administrator; olivia as owner; hana from another organization",
    needs:
      "workflows 4, 5 and 6, and a program that asks about the step. Only the automated run has one.",
    leaves: "max as a maintainer of the project, and one refused and one withdrawn request",
    manual:
      "No program asks yet, so no request opens. The steps that need one are skipped. Asking works.",
    steps: [
      {
        name: "Max maintains the project",
        op: "setProjectMember",
        as: "adam",
        body: { role: "project_maintainer" },
      },
      {
        name: "It gets an environment for staging",
        op: "createEnvironment",
        as: "adam",
        body: { name: "staging", class: "staging" },
        save: { run_environment_id: "id" },
      },
      {
        name: "A content that does not fit its hash is refused",
        op: "askForStep",
        as: "max",
        body: {
          ...bodies.askForStep,
          content: { command: { argv: ["make", "deploy"] } },
          environment_id: "{{run_environment_id}}",
        },
        expect: refuse("request.validation_failed", { pointer: "/content" }),
      },
      {
        name: "Max asks for a run",
        op: "askForStep",
        as: "max",
        body: { ...bodies.askForStep, environment_id: "{{run_environment_id}}" },
        check: {
          "For five minutes at most": [
            `=Date.parse(pm.response.json().expires_at) - Date.parse(pm.response.json().asked_at) <= 300000`,
          ],
        },
        save: { run_asked_step_id: "id" },
        ...browser("program"),
      },
      {
        name: "Adam finds the request in the list",
        op: "listStepApprovals",
        as: "adam",
        ...asked,
        query: { status: "open" },
        check: {
          "It is there": [
            `=pm.response.json().data.some((a) => a.id === pm.environment.get("run_approval_id"))`,
          ],
        },
      },
      {
        name: "Max can only take it back",
        op: "getStepApproval",
        as: "max",
        ...asked,
        check: { "Nothing else": ["you_can", ["withdraw"]] },
        save: { run_request_hash: "request_hash" },
      },
      {
        name: "Max cannot agree, although a maintainer could",
        op: "agreeToStep",
        as: "max",
        ...asked,
        body: { request_hash: "{{run_request_hash}}" },
        expect: refuse("policy.separation_of_duties"),
      },
      {
        name: "For another organization there is no such request",
        op: "getStepApproval",
        as: "hana",
        ...asked,
        expect: missing,
      },
      {
        name: "What adam is asked to agree to",
        op: "getStepApproval",
        as: "adam",
        ...asked,
        check: {
          "The whole content": ["content", bodies.askForStep.content],
          "Adam can agree or refuse": ["you_can", ["agree", "refuse"]],
          "Nobody has said anything yet": ["votes", []],
        },
      },
      {
        name: "An agreement to something else does not count",
        op: "agreeToStep",
        as: "adam",
        ...asked,
        body: { request_hash: fingerprint },
        expect: refuse("resource.conflict", { reason: "request_changed" }),
      },
      {
        name: "Adam agrees",
        op: "agreeToStep",
        as: "adam",
        ...asked,
        body: { request_hash: "{{run_request_hash}}" },
        check: { "One is enough here": ["status", "agreed"] },
      },
      {
        name: "Olivia still refuses",
        op: "refuseStep",
        as: "olivia",
        ...asked,
        body: { request_hash: "{{run_request_hash}}", reason: "Not on a Friday." },
        check: { "One refusal ends it": ["status", "refused"] },
      },
      {
        name: "Nobody can agree any more",
        op: "agreeToStep",
        as: "adam",
        ...asked,
        body: { request_hash: "{{run_request_hash}}" },
        expect: refuse("resource.conflict", { reason: "already_decided" }),
      },
      {
        name: "The content is deleted, and who said what stays",
        op: "getStepApproval",
        as: "adam",
        ...asked,
        check: {
          "It is gone": ["content_status", "deleted"],
          "Both have said something": [
            `=pm.response.json().votes.map((v) => v.choice).join() === "agree,refuse"`,
          ],
        },
      },
      {
        name: "Max asks again",
        op: "askForStep",
        as: "max",
        body: { ...bodies.askForStep, environment_id: "{{run_environment_id}}" },
        save: { run_asked_step_id: "id" },
        ...browser("program"),
      },
      {
        name: "and takes it back",
        op: "withdrawApproval",
        as: "max",
        ...asked,
        check: { "It is withdrawn": ["status", "withdrawn"] },
      },
      {
        name: "Only an owner or an administrator asks to open a folder",
        op: "askForFolder",
        as: "max",
        body: bodies.askForFolder,
        expect: denied,
      },
      {
        name: "Adam does, with a second factor from the last minutes",
        op: "askForFolder",
        as: "adam",
        body: bodies.askForFolder,
        check: { "It says so": ["mfa_fresh", true] },
      },
    ],
  },
  {
    name: "Take access away and sign out",
    about: "Whoever loses a role, a membership or a session loses access with the next request.",
    who: "sara, adam and max",
    needs: "workflows 4, 5 and 8",
    leaves: "max without a browser session. Run `pnpm postman:sign-in` for a new one.",
    steps: [
      {
        name: "Sara takes adam out of the case",
        op: "removeCaseMember",
        as: "sara",
        path: { user_id: "{{run_adam_id}}" },
      },
      {
        name: "Adam cannot ask for evidence any more",
        op: "listEvidence",
        as: "adam",
        expect: missing,
      },
      { name: "Max leaves the organization", op: "leaveOrganization", as: "max" },
      {
        name: "For max it does not exist any more",
        op: "getOrganization",
        as: "max",
        expect: missing,
      },
      {
        name: "Max signs out in the browser",
        op: "signOut",
        session: "max",
        check: {
          "The browser session is removed": [
            `=pm.response.headers.filter((h) => h.key.toLowerCase() === "set-cookie").some((h) => /^__Host-af_session=;/.test(h.value))`,
          ],
        },
      },
      {
        name: "The cookie has stopped working",
        op: "getSession",
        session: "max",
        expect: refuse("auth.session_revoked"),
      },
      {
        name: "A notice from somebody else ends nothing",
        op: "receiveLogout",
        body: { logout_token: "not.a.notice" },
        note: "Only the identity provider can sign one. The real notice is covered by `services/api-gateway/test/live/keycloak.test.ts`.",
        expect: refuse("request.malformed"),
      },
      { name: "The process is alive", op: "live" },
      { name: "The same answer under another name", op: "health" },
      { name: "It can take requests", op: "ready", check: { "It is ready": ["status", "ok"] } },
    ],
  },
];

// Operations whose success these collections cannot show, and the test that shows it instead.
// Requests that succeed only after somebody has used the pages of the identity provider.
export const interactive = ["finishSignIn"];
// Requests about something that only the automated run opens. Outside of it nothing does that yet.
export const opened = ["getStepApproval", "agreeToStep", "refuseStep", "withdrawApproval"];
// What a run does not have, or has in a local form only.
export const outside = {
  "Evidence store":
    "The run has no real store, so every operation that needs one answers 503. The workflows show that. *Read and verify evidence* then runs with the synthetic store of the tests, which says nothing about a real one.",
  "Identity provider": "The local Keycloak with the development realms.",
  "Google and GitHub":
    "Not used. `services/api-gateway/test/live/providers.test.ts` signs in with simulated ones.",
  Email: "Goes to the local inbox and nowhere else.",
  "The platform's staff": "A program does their part at the administration API, for workflow 16.",
  "The program that asks about a step":
    "The run asks as one, for workflow 17. For that it runs the application for decisions inside itself, with a stand-in that says that the records of a step can be written as evidence. Outside of tests nothing says that, so there no request opens.",
  "Postman and Newman":
    "Not used. `postman/run.mjs` sends the requests and runs their scripts. It has the part of `pm` that the collections use and fails at anything else.",
};
export const companions = {
  receiveLogout: {
    why: "Only the identity provider can sign the notice.",
    test: "services/api-gateway/test/live/keycloak.test.ts",
  },
};

// One request that a data file fills in, once per row.
export const checksByRow = {
  name: "Data-driven checks",
  about:
    "Run this folder with the data file `postman/data/organizations-refused.json`: each row is one wrong organization, and no row creates anything.",
  data: "organizations-refused.json",
  op: "createOrganization",
  as: "olivia",
  body: { name: "{{name}}", slug: "{{slug}}" },
};
