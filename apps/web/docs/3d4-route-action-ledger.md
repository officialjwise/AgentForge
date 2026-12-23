# Forge Web: route and action ledger for 3D-4

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

Status: working agreement between Phase 3D (customer web) and Phase 3B (identity and the
backend-for-frontend). It lists every page, sign-in step, Settings category and data change that
the preview draws today, what the screen needs from the server, and the test that covers it today
("axe only": the page is rendered and checked by `e2e/accessibility.spec.ts`, but no test exercises
the action; "none yet": 3D-4 adds a test with the integration).
Nothing here is connected: every row runs on synthetic data in the browser. Endpoint paths are
**proposals** in the style of the 3B prompt's illustrative routes; 3B and 3A own the real paths,
operation IDs and SDK methods. A row is not a requirement until Session 2 accepts it.

## 1. Conventions the screens rely on

From Session 2 (3B) and the 3A contract merged in `6760995` (`packages/contracts/openapi/control-plane.v1.json`):

- **Session.** The gateway is the backend-for-frontend: it holds the confidential OIDC clients
  (PKCE S256) and every token. apps/web proxies same-origin `/api/*` to it; the browser holds only
  the HttpOnly cookie `__Host-af_session`. apps/web keeps no token, session ID, CSRF secret, PKCE
  verifier, state or nonce in JavaScript-readable storage. The only localStorage keys are
  `af-web-prefs` (theme, density, sidebar, rows per page) and `af-web-preview-sample` (preview
  only, removed or inert at 3D-4).
- **CSRF.** Unsafe requests send `X-CSRF-Token`, whose value comes from `GET /api/v1/auth/session`.
- **Errors.** `application/problem+json` with `type`, `title`, `status`, `code`, `retryable`,
  `correlation_id` (all required in 3A's `Problem`). Screens branch on `code`, never on text, and
  show the correlation ID.
- **Step-up.** `401 auth.step_up_required`: send the user through sign-in again (`acr_values`,
  `max_age`), return to the same page, and retry with the **same** `Idempotency-Key`.
- **Idempotency.** Every create and every other non-idempotent change sends `Idempotency-Key`.
  `idempotency.in_progress` waits and retries with the same key; `idempotency.key_reused` is a bug
  report, not a retry.
- **Concurrency.** Writes to versioned records (settings, profile, team membership) send the
  revision they were read at (`If-Match` or `expected_revision`); `precondition.failed` shows "changed
  by someone else, reload", `precondition.required` is a client bug.
- **Pagination.** Cursor pages: `?limit=&cursor=`, response `{ data, page: { next_cursor, has_more } }`
  (3A's `TenantPage`). Every unbounded list below uses it; rows per page comes from
  `tables.defaultPageSize`.
- **Permissions.** The API returns the caller's effective permissions per organization; the UI
  shows or hides controls from that list and never derives permissions from a role name. The server
  decides every request regardless.

### Contract check (no live API)

A private script compared these expectations with the 3A OpenAPI on `origin/main` `6760995`:
23 pass, 5 gaps. Pass: the `Problem` fields above; the codes `auth.unauthenticated`,
`auth.forbidden`, `resource.not_found`, `resource.conflict`, `precondition.required`,
`precondition.failed`, `request.validation_failed`, `idempotency.key_reused`,
`idempotency.in_progress`, `policy.denied`, `entitlement.required`, `quota.exceeded`,
`rate_limit.exceeded`, `service.unavailable`, `dependency.unavailable`; `limit` and `cursor` on
the list, `Idempotency-Key` on the create, the page envelope, everything under `/api/v1/`.
**Gaps, codes the screens need that 3A does not define:** `auth.step_up_required`,
`auth.session_revoked`, `auth.csrf_invalid`, `tenant.suspended`, `invitation.invalid`. Session 2
adds the first four and more (section 10); `invitation.invalid` is dropped in favour of 404.

## 2. Roles

| Preview fixture role | 3B role | Preview capabilities (display only) |
|---|---|---|
| `owner` | `org_owner` | all |
| `admin` | `org_admin` | all except `billing.manage`, `security.manage` |
| `security` | `security_admin` | workspace, environments, findings (view, triage), investigations, evidence, deployments, operations, members (view), settings (view) |
| `billing` | `billing_admin` | workspace, members (view), billing (view, manage), settings (view) |
| (none) | `auditor` | new fixture; its permissions come from the 3B matrix, not from apps/web |
| `member` | `member` | workspace, projects and tasks (create, control), reviews, tests, environments (view), findings (view), deployments, operations, members, integrations, settings and API keys (view) |

The preview capability matrix (`src/preview/capabilities.ts`) only chooses what a fixture screen
shows. At 3D-4 it is replaced by the server's effective permissions. The `auditor` fixture is a
unit fixture (`tests/unit/roles.test.ts`): a principal with the `auditor` role and a
server-provided read-only permission list. The test checks that the UI takes that list as given,
shows the role's label, and maps to no preview role. **For Session 2:** the auditor's action list
in the matrix (audit log read? findings and deployments read? no evidence outside case roles?).

Proposed action names for the matrix, from the preview capabilities: `workspace.read`,
`project.create`, `repository.manage`, `task.create`, `task.control`, `review.decide`,
`test.rerun`, `environment.read`, `environment.manage`, `finding.read`, `finding.triage`,
`investigation.read`, `evidence.read_metadata` (case roles), `deployment.read`,
`deployment.rollback`, `operations.read`, `member.read`, `member.manage`, `team.manage`,
`invitation.manage`, `integration.read`, `integration.manage`, `entitlement.read`,
`billing.manage`, `setting.read`, `setting.write` (per key and scope, below), `security.manage`,
`service_identity.read`, `service_identity.manage`.

## 3. Sign-in and account journeys (`/auth/<step>`)

Split authentication: apps/web collects at most an e-mail address and hands off to the identity
provider. Passwords, second factors and recovery codes are entered only at the provider, never in
apps/web. GitHub and Google are the only social choices; they stay labelled simulated until 3B
connects them.

| Step | Action | Preview function | Fields | Expected server behaviour | States drawn | Test |
|---|---|---|---|---|---|---|
| `sign-in` | start sign-in | `store.signIn` (`src/preview/store.tsx`) | e-mail (optional hint), provider choice (GitHub, Google, e-mail), `return` path | methods from `GET /api/v1/auth/providers` (read by the BFF; 502 `dependency.unavailable` → "can't be loaded"); `GET /api/v1/auth/login?return=&login_hint=&provider=` (opened as a page, never fetched; `provider` is `google` or `github`) → 302 to the provider; a `return` that is not a same-origin path is 422; failures land on `/auth/sign-in?error=<word>` (item 13) | already signed in; return address ignored (unsafe `return`); second step requested; methods follow discovery; discovery unavailable; "Create an account" only when `self_registration` is true | `e2e/auth.spec.ts` (providers, pending, cancel, error, return, discovery), `e2e/interactions.spec.ts` (refused return address), `tests/unit/auth-providers.test.tsx` |
| `sign-up` | start registration | none (link) | provider choice | `GET /api/v1/auth/login?prompt=create`; same methods as sign-in, offered only when `self_registration` is true. At the identity provider: name and address first, then the verification mail, and the password only after the link is opened | existing account link; registration closed (`?providers=closed`) | `e2e/auth.spec.ts` (create account → verify → choose), `tests/unit/auth-providers.test.tsx` (open, closed, missing flag, copy order) |
| `verify-email` | resend verification | none (sample) | none | no AgentForge endpoint: the identity provider's own page resends (item 13) | sent, different account | `e2e/auth.spec.ts` |
| `recover` | start account recovery | none | e-mail | handled at the provider; apps/web links there | recovery started | axe only |
| `mfa` | second step | none (simulated success, failure) | none in apps/web | at the provider; failure returns to `mfa` with an error | failure, try again, cancel | `e2e/auth.spec.ts` (the second step keeps the destination) |
| `mfa-recovery` | lost factor | none | none | at the provider | recovery at the provider | axe only |
| `invitation` | view, accept, decline | `store.acceptInvitation`, `store.declineInvitation`, `store.holdInvitationToken` | token from the link fragment (`#token=`; 3B issues 43 URL-safe characters, the client accepts 8 to 512) | `POST /api/v1/invitations/lookup` `{token}` → the invitation, plus a short-lived HttpOnly cookie holding a sealed reference (not the token); after sign-in `GET /api/v1/invitations/pending` → that invitation or 404; `POST /api/v1/invitations/accept` and `/decline` (Idempotency-Key) with `{}` for the pending one or `{invitation_id}` from `GET /api/v1/me/invitations`; unknown, expired, withdrawn and used → 404 `resource.not_found` on all three, and the same `rate_limit.exceeded` for valid and invalid tokens; accepting requires the signed-in verified address to match; the cookie is cleared on accept, decline and sign-out; already a member: `member_of` on lookup, 409 `resource.conflict` `reason: "already_member"` on accept | one unusable state for the four cases; checking the link; different account; already a member | `e2e/journeys.spec.ts` (4: accept, then isolation), `e2e/auth.spec.ts` (unusable regression, fragment), `tests/unit/invitation-unusable.test.tsx`, `tests/unit/invitation-fragment.test.tsx`, `tests/unit/invitation-link.test.ts`, `tests/unit/invitation-decline.test.tsx`, `tests/unit/preview.test.ts` |
| `select-organization` | choose an organization | `store.setLastOrg` | none | `GET /api/v1/me/organizations` (paged) with effective permissions; the choice is a navigation, the last one may be a server-side preference | no organizations → create; pending invitations | `e2e/auth.spec.ts`, `tests/unit/preview-hydration.test.tsx` |
| `create-organization` | create | `store.createOrganization` | name, address (slug) | `POST /api/v1/orgs` (Idempotency-Key) → 201; `resource.conflict` (slug taken), `request.validation_failed`, `quota.exceeded` | slug taken, invalid | `e2e/auth.spec.ts` (validation, Back, Cancel), `tests/unit/preview.test.ts` |
| `access-denied` | none | none | correlation ID | shown for `auth.forbidden` on an organization the user is not in | choose another, go home | axe only |
| `session-expired` | sign in again | `store.signOut("expired")` | none | shown for `auth.unauthenticated` and `auth.session_revoked`; unsaved changes are lost | none | `e2e/interactions.spec.ts` (expiry returns to the page) |
| `signed-out` | sign out | `store.signOut` | none | `POST /api/v1/sessions/current/revoke` (CSRF) → 200 `{end_session_url}`: null means done, otherwise the browser goes there (item 13) | still signed in (opened from the preview controls) | `e2e/auth.spec.ts` (regression: Back stays signed out), `tests/unit/preview.test.ts` |

## 4. Organization and account (`/account/<section>`)

| Screen | Action | Preview function | Fields | Who (preview) | Proposed endpoint and response | States drawn | Test |
|---|---|---|---|---|---|---|---|
| Organizations | list | store read | name, slug, plan, your role | any signed-in user | `GET /api/v1/me/organizations` (paged) | empty → create | `e2e/interactions.spec.ts` (account menu), axe |
| Organizations | create | `createOrganization` | name, slug | any | as `create-organization` | slug taken | as `create-organization` |
| Organizations | leave | `leaveOrganization` | confirmation | non-sole owners | `POST /api/v1/orgs/{org_id}/leave` → 204 (item 7); `policy.denied` when the last owner leaves | last owner | none yet |
| Organizations, sidebar switcher | switch | `setLastOrg` | none | any | navigation; permissions are reloaded per organization | org gone (`resource.not_found`), suspended (`tenant.suspended`) | `e2e/settings.spec.ts` (organization switching), `e2e/journeys.spec.ts` (4b) |
| Profile | read, update | `updateProfile` | display name, title, time zone; name and e-mail at the provider | self | `GET /api/v1/me`, `PATCH /api/v1/me` with `If-Match` → 200, at least one field (otherwise 422); name through `GET /api/v1/auth/login?action=update_profile` (item 13) | validation errors | axe; the update: none yet |
| Appearance | update | `writeUserSetting` | `ui.theme`, `ui.density`, `ui.sidebar.collapsed` | self | none: device-only in `af-web-prefs` | none | `tests/unit/prefs.test.ts`, `e2e/interactions.spec.ts` (before paint, persist, system theme) |
| Sessions | list, revoke one, revoke others | `revokeSession`, `revokeOtherSessions` | clients, device (or unknown), second factor, signed in, last active, current; no address or location | self | `GET /api/v1/me/sessions` (paged), `DELETE /api/v1/me/sessions/{session_id}` → 204, 409 `reason: "current_session"` for this one; `POST /api/v1/me/sessions/revoke-others` → 204; both need a sign-in of the last 15 minutes (401 `auth.step_up_required`, `reason: "sign_in_again"`) | current session cannot be revoked here (sign out instead) | axe; revoke: none yet |

## 5. People (Settings: Members, Teams, Invitations)

| Screen | Action | Preview function | Fields | Who (preview) | Proposed endpoint and response | States drawn | Test |
|---|---|---|---|---|---|---|---|
| Members | list | store read | name, e-mail, role, teams, joined | `members.view` (all roles) | `GET /api/v1/orgs/{org}/members?limit&cursor&q` | empty (only you), search no match | axe, `e2e/interactions.spec.ts` (role-based settings) |
| Member detail | change role | `changeMemberRole` | role | `members.manage` (owner, admin) | `PATCH /api/v1/orgs/{org}/members/{user}` (revision, CSRF) → 200; `policy.denied` with a reason (self-elevation, last owner); step-up for granting `org_owner` | last owner, own role | `e2e/interactions.spec.ts` (last owner cannot be demoted) |
| Member detail | remove | `removeMember` | confirmation | owner, admin | `DELETE .../members/{user}` → 204 | last owner | none yet |
| Teams | list, create | `createTeam` | name, description | list: all; create: `teams.manage` | `GET/POST /api/v1/orgs/{org}/teams` (Idempotency-Key) → 201; `resource.conflict` (name) | empty, unsaved changes on close | `e2e/interactions.spec.ts` (new team) |
| Team detail | add, remove member | `setTeamMember` | user | `teams.manage` | `PUT/DELETE .../teams/{team}/members/{user}` → 204 | saved team dirty state, reset | `e2e/interactions.spec.ts` (saved-team dirty state) |
| Invitations | list | store read | address, role, sent, expires, status, delivery (item 11) | `members.view` | `GET /api/v1/orgs/{org}/invitations` (paged) | empty | axe only |
| Invitations | invite | `invite` | e-mail, role | `invitations.manage` | `POST .../invitations` (Idempotency-Key) → 201; 409 `resource.conflict` with reason `already_member` or `already_invited`; 403 `entitlement.limit_reached` (seats full); 429 `quota.exceeded` only for technical bounds (item 11) | duplicate, seat limit | `e2e/journeys.spec.ts` (4); duplicate and seat limit: none yet |
| Invitations | resend, revoke | `resendInvitation`, `revokeInvitation` | none | `invitations.manage` | `POST .../invitations/{id}/resend` → 202, `DELETE .../invitations/{id}` → 204 | expired | none yet |

## 6. Workspace pages (organization routes)

Entries 1 to 19 of `src/preview/routes.ts`. Only Home and Projects integrate at 3D-4; the rest
integrate with their owning phase and stay preview-only until then.

| # | Page | Actions (preview function) | Owner, milestone | Proposed endpoint | States drawn | Test |
|---|---|---|---|---|---|---|
| 1 | Home | read; pin (`togglePin`), recent (`visit`) are device state | 3A + 3B, 3D-4 | `GET /api/v1/orgs/{org}` and summary reads | new account empty state, loading, error | `e2e/journeys.spec.ts`, `e2e/interactions.spec.ts` (composer, inbox, resume), `tests/unit/preview.test.ts` (pins, recents) |
| 2 | Projects | list; create (`createProject`: name, slug, description, visibility; `projects.create`) | 3A, 3D-4 | `GET/POST /api/v1/orgs/{org}/projects` (paged; Idempotency-Key) → 201; `resource.conflict` (slug), `quota.exceeded`, `entitlement.required` | empty, stress (long names), denied | `e2e/interactions.spec.ts` (new project errors, data states), `tests/unit/workspace.test.ts` |
| 3 | Repositories | connect (`setRepoConnection`; `repos.manage`) | Phase 5, 11A | Git/MCP | not connected | `e2e/journeys.spec.ts` (journey 1) |
| 4 | Recent Activity | read | 3A audit + Phase 10, 11A | audit read (paged) | empty | axe only |
| 5, 6, 7, 8 | New Task, Conversations, Agents, Task History | `createTask`, `cancelTask`, `retryTask`, `decidePlan`, `postMessage` | Phase 6, 11A | agent runtime | empty, running, failed | `e2e/journeys.spec.ts`, `e2e/interactions.spec.ts` (new task), `tests/unit/preview.test.ts` (create, cancel, plan) |
| 9, 10, 11 | Code Changes, Reviews, Tests | `decideReview`, `addReviewComment`, `toggleCommentResolved`, `rerunTests` | Phases 5, 5A, 6; 11A | Git, approvals, ForgeTest | empty | `e2e/journeys.spec.ts`, `e2e/interactions.spec.ts` (review note, diff); rerun: none yet |
| 12 | Environments | read; `setAutoDeploy` (`environments.manage`) | Phases 4, 9; 11A; 3A lists `/v1/projects/{project}/environments` | `GET /api/v1/orgs/{org_id}/projects/{project_id}/environments` (paged) | empty, denied | axe; auto-deploy: none yet |
| 13 | Findings | `triageFinding` (status, note, assignee; `findings.triage`) | Phase 8, 11A | ForgeShield | empty, denied | `e2e/journeys.spec.ts` (2); triage: none yet |
| 14, 15, 16 | Investigations, Evidence, Timeline | `addInvestigationNote`, `requestCaseAccess` | 3B evidence API + Phases 2, 8; 11A | `/api/v1/orgs/{org}/cases`, `.../cases/{case}/evidence`, `.../timeline` (case roles; `mfa_fresh_15m` for raw) | denied without case membership, request access, unavailable (`service.unavailable`; 3B's `FORENSIC_STORE_UNAVAILABLE` to be named) | `e2e/journeys.spec.ts` (2: restricted case, uncertain times) |
| 17, 18, 19 | Deployments, Logs, Monitoring | `simulateRollback` (`deployments.rollback`) | Phases 9, 10; 11A | ForgeDeploy, ForgeObserve | empty, stale, unavailable | `e2e/journeys.spec.ts` (3: no metrics); rollback: none yet |

Every page also draws loading (`?state=loading`), error (`?state=error`: the `Problem` code and
correlation ID, never stale data) and the permission denial (the server's 403). Unknown paths
inside an organization return HTTP 404 (`e2e/navigation.spec.ts`).

## 7. Settings (organization and account)

Settings writes go through the 3A settings registry: one write per key and scope with the
revision it was read at. The preview's write codes map to 3A codes:

| Preview write code | 3A code | Screen behaviour |
|---|---|---|
| `forbidden` | `auth.forbidden` | read-only control with the reason |
| `stale_revision` | `precondition.failed` | "Changed by someone else", reload |
| `invalid_value` | `request.validation_failed` | field error |
| `unknown_key` | `resource.not_found` | hidden |
| `locked`, `scope_not_permitted`, `exceeds_restriction` | `policy.denied` with a reason | locked badge and the reason; **needs a reason field in `Problem` (for Session 2)** |

| Category (page) | Keys | Scopes | Writers (preview roles) | Kept in | Owner, milestone |
|---|---|---|---|---|---|
| Appearance (`/account/preferences`) | `ui.theme`, `ui.density`, `ui.sidebar.collapsed` | user | everyone | device (`af-web-prefs`) | web, 3D-3 |
| Notifications, yours | `notifications.me.approvals`, `.mentions`, `.digest` | user | everyone | account | notifications, Phase 10 |
| Models, yours | `coding.me.permissionMode`, user layer of `models.default.profile`, `models.default.effort` | user | everyone | account | model gateway, Phase 6 |
| General | `tables.defaultPageSize` (org and user), `org.defaultProjectVisibility`, `invitation.expiry` (the server's key, 1 to 7 days) | organization (+ user for page size) | owner, admin | organization (user layer: device) | 3A registry, 3D-3 |
| Models (policy) | `models.default.profile`, `models.default.effort`, `models.fallback.enabled` (owner only), `agents.maxConcurrentRuns` | organization | owner, admin | organization | model gateway, Phase 6 |
| Notifications (rules) | `notifications.approvals.enabled`, `notifications.digest.hourUtc`, `notifications.findings.minSeverity` (also security) | organization | owner, admin (+ security for severity) | organization | notifications, Phase 10 |
| Security policy | the server's four: `auth.mfa.requirement` (privileged roles or everyone), `auth.session.absolute_lifetime` (1 to 12 hours), `auth.session.idle_timeout` (5 to 30 minutes), `auth.step_up.max_age` (1 to 15 minutes); each only stricter than the platform (aligned by the owner's decision P4, recorded in coordination records not yet published) | organization | owner, security analyst; second factor from the last 15 minutes | organization | identity 3B |
| API Access | `api.keys.maxLifetimeDays` (owner, admin), `api.keys.requireExpiry` (owner); keys: list, create (`createApiKey`: name, scopes, expiry), revoke (`revokeApiKey`) with `apikeys.manage` | organization | owner, admin | organization | 3B service identities, 3D-4 (item 14): `GET/POST /api/v1/orgs/{org}/service-identities`, `GET/PATCH .../{id}`, `POST .../{id}/rotate`, `POST .../{id}/disable` (no DELETE; Revoke is disable); the secret is shown once, never stored by apps/web; step-up for create, change and rotate; the two expiry keys have no server side |
| Members, Teams, Invitations | section 5 | | | | 3B, 3D-4 |
| Integrations | `setIntegrationState` (`integrations.manage`) | organization | owner, admin | organization | Phases 5, 10; 11A |
| Usage, Subscription, Invoices, Payment Methods | section 8 | | | | 14C |

Settings search, deep links and the dirty-state guard are client-only (`src/preview/settings-nav.ts`,
`e2e/settings.spec.ts`).

## 8. Plan and billing (14C seam; read at 3D-4 only through `entitlement.read`)

| Screen | Action | Preview function | Fields | Who (preview) | Proposed endpoint and response | States drawn | Test |
|---|---|---|---|---|---|---|---|
| Usage | read | store read via `describeEntitlement` (`src/components/settings/entitlement-display.ts`) | per entitlement: `reading` (measured, unknown, unavailable, not_metered), `limitKind` (limited, unlimited, not_configured, unknown, not_included), used, limit, unit, period | `billing.view` (owner, admin, billing) | `GET /api/v1/orgs/{org}/entitlements` → each item carries `reading` and `limitKind` explicitly; **a missing measurement is never 0** | unknown, unavailable, unlimited, not configured, not included, real zero, near limit, over | `tests/unit/entitlement-display.test.ts`, `e2e/settings.spec.ts` (six meanings), `e2e/journeys.spec.ts` (5) |
| Subscription | read | store read; seats via `seatCheck` | plan, period, seats used and limit, renewal | `billing.view` | `GET /api/v1/orgs/{org}/subscription` | seats in use not reported | `e2e/journeys.spec.ts` (5) |
| Plan change | schedule, cancel | `schedulePlanChange`, `cancelPlanChange` | target plan | `billing.manage` (owner, billing) | `POST .../subscription/changes` (Idempotency-Key, step-up) → 202 scheduled; `policy.denied` when seats exceed the target; unknown seats are **unchecked**, never treated as 0 | downgrade blocked, seats unknown | `tests/unit/entitlement-display.test.ts` (`seatCheck`), `e2e/journeys.spec.ts` (5) |
| Invoices | list, open | store read | number, date, amount, status; the PDF is provider-hosted | `billing.view` | `GET .../invoices` (paged) → links to the provider | empty | `e2e/journeys.spec.ts` (5) |
| Payment Methods | list, set default, remove | `setDefaultPaymentMethod`, `removePaymentMethod` | brand, last four, expiry (masked only); adding a card is provider-hosted | `billing.manage` | `GET .../payment-methods`, `POST .../{id}/default`, `DELETE .../{id}`; never a card number | last method, masked only | `e2e/journeys.spec.ts` (5, masked); set default and remove: none yet |

A member is denied all four (journey 5).

## 9. Preview-only behaviour that does not reach the API

Not in any endpoint: `setRole` (the preview role switcher), `setSampleData` and `resetData` (sample
switch), `simulateConcurrentEdit`, `?as=` and `?state=` parameters, the notices, pins, recents and
composer drafts (device state). None of them is built into the integrated build
(`test:isolation`).

## 10. Session 2's answers (plan, 2026-12-22; binding once 3B commits its OpenAPI)

1. **Codes.** 3B adds `auth.step_up_required` (401), `auth.session_revoked` (401),
   `auth.csrf_invalid` (403), `tenant.suspended` (403), `entitlement.limit_reached` (403),
   `policy.separation_of_duties` (403), `policy.self_elevation` (403) and
   `evidence.store_unavailable` (503, retryable). There is no `invitation.invalid`: unknown,
   invalid, expired and revoked invitations all return 404 `resource.not_found` (DEC-1D-160 (4)),
   and the screen shows one generic state (done in the preview).
2. **Reason.** `Problem` gets an optional machine-readable `reason` with `policy.denied`,
   `auth.forbidden` and the codes above; planned values include `last_owner`, `locked`,
   `scope_not_permitted`, `exceeds_restriction`. Self-elevation has its own code.
3. **Auditor.** Read-only: organization, projects, environments, members, teams, invitations,
   settings, service identities and the audit trail. No evidence outside case roles, no writes.
   **Correction (Session 2):** no `entitlement.read`; the 3B requirements exclude it, so Usage,
   Subscription, Invoices and Payment Methods show the not-permitted state for an auditor. Action
   names come with the matrix file.
4. **Permissions.** `permissions` (a list of action names) with `policy_version` on each item of
   `GET /api/v1/me/organizations` and on `GET /api/v1/orgs/{org_id}`; project responses carry
   their own list.
5. **Last organization.** A server-side display preference on `/api/v1/me`; it grants nothing.
6. **Entitlements.** Each item carries explicit `reading` and `limit_kind`; a missing measurement
   is never sent as 0.
7. **Paths that differ from section 3 to 5:** invitation tokens go in the request body
   (`POST /api/v1/invitations/lookup`, `/accept`, `/decline`) and the e-mail link carries the
   token in the URL fragment (`#token=`), which the page reads and posts; leaving an organization is
   `POST /api/v1/orgs/{org_id}/leave`; changing a member's role sends `If-Match` with the revision
   read.
8. **Providers.** `GET /api/v1/auth/providers` → `{ "methods": [{ "id", "available" }],
   "self_registration": <boolean> }` with ids `password`, `google`, `github`, `sso`; no reasons,
   client IDs, URLs or realm names. `sso` is listed but always false in Phase 3 (per-domain
   discovery is not built), so company SSO does not appear against the real server; the preview's
   default scenario still shows it. One answer for sign-in and sign-up; registration has its own
   flag. Sign-up starts at `GET /api/v1/auth/login?prompt=create`. A discovery outage is 502
   `dependency.unavailable`, retryable (rare: the endpoint reads local configuration only).
   **Correction (Session 2):** 502, not 503, as in the registry and conventions §3.6; the 503 codes
   are `service.unavailable`, `backend.unavailable` and `evidence.store_unavailable`.
9. **Invitations.** As in the section 3 row: lookup with the token in the body sets a pending
   cookie with a sealed reference; `GET /api/v1/invitations/pending` after sign-in;
   `GET /api/v1/me/invitations` after a reload without the cookie; accept and decline take `{}` or
   `{invitation_id}`. 3B tests: one 404 `resource.not_found` for the four unusable cases on lookup,
   accept and decline; no token in any log; one `rate_limit.exceeded` for valid and invalid
   tokens. Why an invitation is unusable is kept only in the internal audit trail. Accepting
   requires the verified address to match.
   - Pending cookie: `__Host-af_invitation`, HttpOnly, Secure, SameSite=Lax, Path=/; 60 minutes
     or until the invitation expires, whichever is sooner; set by lookup whether or not the visitor
     is signed in. When it runs out, the e-mail link still works.
   - Lookup and `GET /api/v1/invitations/pending` return `id`, `organization_name`,
     `inviter_name` (null when that person is gone; the screen says "Someone"), `role`, `email`
     (the full address), `expires_at` and `member_of`: `{ id, slug }` when the signed-in caller
     already belongs to that organization, otherwise null. No organization ID or slug otherwise
     before acceptance. "You're already a member" and its link come from `member_of`, before
     Accept (as the preview already draws it); accepting anyway is 409 `resource.conflict` with
     `reason: "already_member"` and no slug.
   - Every 429 carries `Retry-After` in whole seconds.
   - Wrong account, by token or pending cookie: 403 `auth.forbidden` with
     `reason: "invitation_account_mismatch"` → the "Different account" state. Unverified address:
     the same code with `reason: "email_unverified"` → a "verify your address first" state (not
     drawn in the preview yet; 3D-4). With `{invitation_id}`, someone else's invitation is a plain
     404 → the generic unusable state.
10. **Sign-up order.** Name and address, then the verification mail, then the password; sign-up is
    never described as choosing a password on the first screen (done in the preview).
11. **Seats, duplicates and delivery** (Session 2, from the running 3B tenancy operations; binding
    once its OpenAPI is committed). A full seat allowance is 403 `entitlement.limit_reached`, a new
    code beside `entitlement.required`; `quota.exceeded` (429) is only for technical bounds such as
    200 teams. A second invitation to the same address is 409 `resource.conflict` with reason
    `already_invited`. Each invitation carries `delivery`: `queued`, `sent`, `failed` or null (no
    longer known), separate from its status. **For 3D-4:** the invite form's seat-limit state reads
    `entitlement.limit_reached`, not `quota.exceeded`; the duplicate state names which of the two
    reasons applies; the Invitations list shows a failed delivery in words with Resend, and shows
    nothing for null rather than guessing "sent".
12. **Organization list and archived conflicts** (Session 2, found by its 3B tests; binding once its
    OpenAPI is committed). An item of `GET /api/v1/me/organizations` is a full `Organization` (`id`,
    `tenant_id`, `slug`, `name`, `status`, `revision`, `created_at`, `updated_at`, `role`,
    `permissions`, `policy_version`) plus `joined_at`. `PUT .../projects/{project_id}/members/{user_id}`
    and `DELETE .../environments/{environment_id}` can answer 409 `resource.conflict` with
    `reason: "archived"`. **For 3D-4:** the organization switcher and the account Organizations list
    read `status` and `role` from this item rather than a second request; adding someone to an
    archived project, or deleting an environment of one, shows "This project is archived" with no
    retry, distinct from the other conflict reasons.
13. **Sign-in, session and profile** (Session 2's 3B OpenAPI draft with 56
    operations; compared once on 2026-12-22, binding when committed to main).
    - Sign-in opens `GET /api/v1/auth/login` as a page with `return`, `login_hint`, `provider`,
      `prompt` (`create`, `login`), `acr` (`mfa`) and `action` (`update_profile`,
      `update_password`, `add_authenticator`, `add_passkey`, `replace_recovery_codes`,
      `link_google`, `link_github`); afterwards the return address carries
      `action=<name>&action_status=completed|cancelled|failed`. A failure lands on
      `/auth/sign-in?error=<word>&return=<path>` with `cancelled`, `expired`, `unavailable`,
      `account_disabled`, `registration_closed` or `failed`; `return` is absent for `/`.
    - `GET /api/v1/auth/session`: 401 when signed out, otherwise `user`, `csrf_token`,
      `signed_in_at`, `second_factor_at`, `expires_at`, `idle_timeout_seconds`. The token goes in
      `X-CSRF-Token` and changes at every sign-in and second factor: on 403 `auth.csrf_invalid`,
      read the session again and retry once. 401 `auth.step_up_required` → login with `acr=mfa`,
      or `prompt=login` when `reason` is `sign_in_again`; 401 `auth.session_revoked` may carry
      `reason: "account_disabled"`.
    - Sign-out answers 200 `{end_session_url}`, not 204.
    - `PATCH /api/v1/me` changes `display_name`, `title`, `time_zone` and `last_organization_id`
      with `If-Match`; every PATCH needs at least one field, and names with direction-changing marks
      are 422.
    - Session items: `id`, `clients`, `device` (nullable), `second_factor`, `signed_in_at`,
      `last_active_at`, `current`. `clients` are identifiers (`forge-web`, `forge-cli`; the
      extension and IDE get their own in Phases 11 and 12) and `device` is shown as sent. No
      address or location. **Done in the preview:** forge-web is left out because the device names
      the browser, forge-cli reads "Forge CLI", any other identifier "Another AgentForge app", and a
      null device "Unknown device" (`tests/unit/sessions.test.ts`).
    - Not coming: `/me/settings` (appearance stays a device setting, as drawn) and a
      resend-verification endpoint.
    - Not in this commit yet: service identities, settings, usage and audit (item 14), cases and
      evidence (to come), subscription, invoices and payment methods (14C).
    **For 3D-4:** the BFF reads the session and keeps the CSRF token out of storage; the sign-in
    page maps the six error words to its existing states; Profile sends name changes through
    `action=update_profile` and shows the returned `action_status`; the sign-out page follows
    `end_session_url`.
14. **Service identities, settings, usage and audit** (Session 2's 3B OpenAPI draft, four more
    groups; facts for 3D-4, nothing changed in the preview).
    - **Service identities** ("API access"): list, create, read, change, `rotate`, `disable`. No
      DELETE, because the audit trail names them: Revoke is `disable`, and only a rotation makes one
      active again. A rotation changes `client_id` as well as the secret; the secret is shown once,
      and a repeated request answers `client_secret: null`. A caller may send `public_key` (EC
      P-256 JWK) instead, and then there is never a secret. Create, change and rotate need a recent
      second factor (401 `auth.step_up_required`); disable does not. Keys have no expiry, so
      `api.keys.maxLifetimeDays`, `api.keys.requireExpiry` and the per-key expiry on create have no
      server counterpart.
    - **Settings:** `GET /api/v1/orgs/{org}/settings` has five keys: `auth.mfa.requirement`,
      `auth.session.absolute_lifetime`, `auth.session.idle_timeout`, `auth.step_up.max_age` (group
      security) and `invitation.expiry` (group members, 1 to 7 days). Each item carries `type`,
      `min`, `max`, `units`, `allowed_values`, `value`, `default_value`, `source` (`default` or
      `organization`), `override` (`restrict_only`), `can_write`, `revision`, `updated_at` and
      `updated_by`. `PUT .../settings/{key}` `{value, reason?}` with `If-Match`; null returns to the
      platform's value; stale 412, wrong value 422 at `/value`, looser than the platform 403
      `policy.denied` with `reason: "exceeds_restriction"`; `locked` and `scope_not_permitted`
      cannot happen yet. Security keys: owner and security_admin with a recent second factor;
      `invitation.expiry`: owner and org_admin. `GET .../{key}/revisions` (the history with
      reasons) needs `audit.read`, so a plain member gets 403. The preview's other keys (`ui.*`,
      `tables.*`, `models.*`, `notifications.*`, `agents.*`) have no server side in Phase 3.
    - **Usage:** `GET /api/v1/orgs/{org}/entitlements` → `plan_code`, `source`, `valid_from`,
      `valid_until`, `items[{key, kind, reading, used, limit_kind, limit, unit, period}]`. Items
      today: `seats` (members plus open invitations), `projects`, `service_identities`; cases
      follow. Agent runs, tokens, compute, retention and spending are not listed because nothing
      measures them: a missing item is drawn as nothing, never as zero. Near limit is derived by
      the screen (as `describeEntitlement` does).
    - **Audit:** `GET /api/v1/orgs/{org}/audit-events`, newest first, filters `outcome`, `action`
      (a full name or the part before a dot), `actor_id`, `target_id`, `from`, `to`;
      `GET .../audit-events/verification` checks the hash chain in steps of up to 1000.
    **Differences from the preview, for 3D-4** (the approved screens stay; only what reaches the
    server changes): Revoke on API Access calls disable, and a disabled key offers Rotate; the
    create form loses its expiry field and the two expiry settings are not shown against the real
    server; rotation shows the new client ID and the secret once, and a null secret says it was
    already shown; the security policy rows map to the four `auth.*` keys; the invitation expiry
    control reads its bounds from the item (7 days, where the preview allows up to 30 under a
    platform limit of 14); settings without a server side stay preview-only and are not shown as
    working controls in an integrated build; Usage draws only the items the server sends (the
    preview's agent-run and token rows are sample data); Recent Activity reads the audit events.

15. **Cases, evidence, verification and exports** (Session 2's 3B OpenAPI draft, 25 more operations;
    facts for 3D-4, nothing changed in the preview).
    - Paths: `/orgs/{org}/cases`, `/cases/{case}`, `.../members`, `.../scope`, `.../scope/revisions`,
      `.../evidence`, `.../evidence/{id}`, `.../evidence/{id}/raw`, `.../timeline`, `.../custody`,
      `.../verifications`, `.../exports`.
    - Case roles `case_lead`, `case_investigator`, `case_viewer`. `security_admin` sees every case and
      admits people. Opening a case does not make you a member: an `org_owner` may open one, then gets
      404 for it and 403 for the list (the approved matrix; Session 2 is asking Daniel about
      one-person organizations). Privileged roles need a second factor in the session to read cases
      and the audit trail (401 `auth.step_up_required`); every audit read is itself an entry.
      `organization.permissions` includes `case.read` when the caller has a role in any case; in a
      list each case carries its own permissions.
    - No evidence store is connected: every evidence request answers 503
      `evidence.store_unavailable`, never an empty list, and pages carry `completeness:
      "not_reported"`, which is never shown as complete. `scope_confirmed` stays false until the
      store confirms the newest scope, with the same 503 meanwhile. Source IDs are typed by hand and
      not checked, so a mistyped source finds nothing; the screen says so. `timeline` and `custody`
      are provisional.
    - A closed case answers 409 `reason: "case_closed"` for evidence, scope, title, verification and
      new export requests; members can still be managed and custody stays readable; reopening needs a
      recent second factor.
    - Verifications: `running`, `completed` (verdict `pass`, `fail` or `incomplete`) or `failed`.
      Exports: `pending_approval`, `approved`, `rejected`, `cancelled`, `expired`, `superseded`;
      refusals are 409 with `already_decided`, `scope_changed`, `request_expired`, `requester_left`
      or `case_closed`; only the requester cancels, nobody decides their own request, at most 20
      wait; `bundle_status` is always `unavailable` for now. Each wrong field is reported once.
    - Not in 3B: notes, hypotheses, linked findings and access requests (Phase 8, FR-INV).
    **Differences from the preview, for 3D-4:** the preview gives `owner` and `admin` the
    investigations and evidence capabilities, while 3B gives an organization owner no case access
    and lists only cases the caller has a role in (section 2 and the row for destinations 14 to 16);
    the unavailable state reads `evidence.store_unavailable` (503), not `service.unavailable`, and
    replaces the preview's "No evidence records" empty state while no store is connected;
    `addInvestigationNote` and `requestCaseAccess` have no 3B endpoint and stay preview-only until
    Phase 8; a step-up prompt is needed before cases and the audit trail open for privileged roles;
    the preview already says nothing can be verified, which stays true.

Prepared in the preview (2026-12-22, Daniel's instruction):

- **Invitation links.** `/auth/invitation#token=…` works: `src/lib/invitation-link.ts` reads one
  URL-safe token (8 to 512 characters, provisional), removes the fragment from the address bar and
  the history entry at once, and the screen holds the token in memory only (never browser storage,
  a cookie, a link or the sign-in return path). Invitation pages send `Referrer-Policy:
  no-referrer`. Unknown, expired, withdrawn and already-used links render identically within each
  authentication state. The path form `/auth/invitation/<token>` remains for the preview's own
  sample links and is removed at 3D-4. **Answered (item 9):** the token survives sign-in as the
  server's pending cookie; the page holds it in memory only until lookup succeeds, and at 3D-4
  never past it.
- **Sign-in methods.** `src/lib/auth-providers.ts` reads the discovery answer (provisional:
  `{ methods: [{ id: "password" | "google" | "github" | "sso", available }] }`), ignoring unknown
  or malformed entries; anything else is "discovery unavailable", which offers no method and a Try
  again. Each method is independent. Order: GitHub, Google, or, email, company SSO. Email and
  password are entered at the identity provider; apps/web has no password field. The preview picks
  an answer with `?providers=` (email, google, github, social, none, unavailable, closed).
  **Answered (item 8):** SSO is in the list and false in Phase 3; one answer for both, with
  `self_registration` (missing or not `true` → sign-up offers nothing and sign-in drops its
  link); outage 502 `dependency.unavailable`.

Left for 3D-4: the invitation page posts the token to lookup once and drops it; after sign-in it
reads `GET /api/v1/invitations/pending` (or `GET /api/v1/me/invitations` after a reload) and
accepts or declines by the pending cookie or `invitation_id`; the BFF reads
`GET /api/v1/auth/providers` server-side; an auditor's billing pages draw not-permitted; route
entry 37 names the 3B session.

## 11. Open items (before Session 2's answers)

1. Add or rename the five codes in section 1 (`auth.step_up_required` and the others).
2. A `reason` field on `policy.denied` for settings (`locked`, `scope_not_permitted`,
   `exceeds_restriction`) and for member changes (last owner, self-elevation).
3. The `auditor` action list.
4. The shape of effective permissions per organization (list of action names, or the matrix
   version plus actions), and whether it comes with `GET /api/v1/me/organizations` or per org.
5. Whether the last chosen organization is a server-side preference or navigation only.
6. Entitlement items with explicit `reading` and `limitKind` (section 8) when 14C lands; until
   then Usage stays preview-only.
7. Route registry entry 37 still names "BFF session (11A)"; at 3D-4 it becomes the 3B session
   (agreed in the 2026-12-22 handoff).
