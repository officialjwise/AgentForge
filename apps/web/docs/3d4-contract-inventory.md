# Forge Web: integration inventory against the committed 3B contract

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

Status: design-side inventory for 3D-4, prepared without integrating anything. It compares the
customer preview (apps/web, synthetic data only) with Session 2's committed 3B contract,
`packages/contracts/openapi/control-plane.v1.json` and `packages/contracts/errors/error-codes.v1.json`
at revision `fe08cb2` of the 3B branch (93 operations, 84 schemas, 32 error codes). 3B is now on
`main` (merge `8525a15`, PR #30: 100 operations, 89 schemas, 32 error codes, 22 reasons). Sections 1
to 5 were re-checked against `main`; what changed since `fe08cb2` is in section 6. Checked again
against `main` at `116a943` (2026-12-23): the customer contract, the error registry and the
generated client are unchanged since `0e791f4`; readiness by screen is in
`3d4-migration-plan.md` section 7. Session 2's guide
for client authors is `docs/api/customer-api.md`, with the general rules in `docs/api/conventions.md`.
The route and action ledger (`3d4-route-action-ledger.md`) stays the working agreement; this file
adds what the committed contract settles, what it does not provide, and which screen states are
still missing. Nothing here is connected, and nothing here is accepted: 3D-4 and the owner's
acceptance remain open.

Status words in the tables:

- **drawn**: the preview draws the screen, the action and the states the contract can produce.
- **partial**: the screen exists; a field, action or state the contract has is not drawn yet.
- **not drawn**: the contract has the operation; the preview has no control for it.
- **BFF only**: the gateway or the web server calls it; no screen does.
- **not for Forge Web**: belongs to another surface (platform administration, the identity provider).

## 1. What the committed contract confirms from the ledger

Checked one by one against the schemas, not the prose (private script; summary here):

- `Problem`: `type`, `title`, `status`, `code`, `retryable`, `correlation_id` required; optional
  `reason` with 17 values: `account_disabled`, `already_decided`, `already_invited`,
  `already_member`, `archived`, `case_closed`, `current_session`, `email_unverified`,
  `exceeds_restriction`, `invitation_account_mismatch`, `last_owner`, `locked`, `request_expired`,
  `requester_left`, `scope_changed`, `scope_not_permitted`, `sign_in_again`. On `main` there are
  22: these and `historical_evidence`, `lead_left`, `personal_owner_present`, `personal_workspace`,
  `personal_workspace_exists` (section 6).
- Every code the ledger relies on exists, including `auth.step_up_required`, `auth.session_revoked`,
  `auth.csrf_invalid`, `tenant.suspended`, `entitlement.limit_reached`, `policy.self_elevation`,
  `policy.separation_of_duties` and `evidence.store_unavailable`. There is no `invitation.invalid`.
- `GET /api/v1/auth/providers` returns `{ methods: [{ id: password|google|github|sso, available }],
  self_registration }`, as `src/lib/auth-providers.ts` reads it.
- `GET /api/v1/auth/login` takes `return` (1 to 1024 characters), `login_hint`, `provider`
  (`google`, `github`), `prompt` (`create`, `login`), `acr` (`mfa`) and `action`. Failure words on
  `/auth/sign-in?error=`: `cancelled`, `expired`, `unavailable`, `account_disabled`,
  `registration_closed`, `failed`; after an action, `action_status` is `completed`, `cancelled` or
  `failed`.
- Session, sign-out (`200 { end_session_url }`), `Me`, `UpdateMe` (with `If-Match`), session items
  (`id`, `clients`, `device`, `second_factor`, `signed_in_at`, `last_active_at`, `current`),
  `InvitationOffer` (`member_of`, nullable `inviter_name`), `Invitation.delivery`
  (`queued`/`sent`/`failed`/null), `Membership` and `Organization` with `permissions` and
  `policy_version`, `Entitlement` with `reading` and `limit_kind`, settings with `can_write` and
  `revision`, service identities, audit events and every case, evidence, verification and export
  shape described in ledger items 13 to 15.
- Cursor pages (`{ data, page }`, `limit` 1 to 100, default 25) on every list.

- The generated client is `@agentforge/sdk-typescript` on `main`: `controlPlane({ baseUrl })` over
  `openapi-fetch` 0.17.0, typed for all 100 operations, exported as TypeScript source. It types
  `Idempotency-Key` and `If-Match` per operation; `X-CSRF-Token` is a security scheme, not a
  parameter, so one request middleware adds it. apps/web does not depend on it yet (section 1 of
  `3d4-migration-plan.md`).

## 2. Differences the committed contract adds (new since the ledger's last comparison)

| # | Contract fact | Preview today | For 3D-4 |
|---|---|---|---|
| C1 | `action=update_email` exists beside `update_profile`, `update_password`, `add_authenticator`, `add_passkey`, `replace_recovery_codes`, `link_google`, `link_github` | Security & login says e-mail, password and second factor are managed at the identity provider, with no link to each step | Offer each change as a link to `GET /api/v1/auth/login?action=…&return=/settings…` and show the returned `action_status` (completed, cancelled, failed). No working Disconnect for sign-in providers (Session 2's request); a link is fine |
| C2 | `CreateServiceIdentity` requires `name`, `kind` (`runtime_worker`, `collector`, `automation`, `integration`) and `allowed_actions`; optional `public_key` | API Access form asks for name, scopes and expiry; no kind, no public key | Add a kind choice; map "scopes" to `allowed_actions`; drop expiry (ledger item 14); offer "use a public key instead" (then no secret is ever shown) |
| C3 | `Setting.effect` is `immediate`, `next_run` or `restart`; `override` can be `locked`, `restrict_only` or `allowed`; `group` is `members` or `security` | Fixtures use `effect: "immediately"` and their own section names | Read `effect` and `override` from the item; draw `locked` and `allowed` as well as `restrict_only` |
| C4 | `Organization.status` and `Membership.status`: `active`, `suspended`, `pending_deletion` | No suspended or pending-deletion state anywhere. **Correction to the ledger:** section 4 lists "suspended (`tenant.suspended`)" among the states drawn for the organization switcher; the preview does not draw it (only "Organization not found" exists, `components/workspace/gates.tsx`) | Draw both states in the switcher, the Organizations list and on entry to the organization (read-only notice, no actions) |
| C5 | `Environment.class` is `development`, `test`, `staging` or `production`; the item has `id`, `name`, `class`, `revision` and times only | The preview's environment has `tier` without `test`, plus `status`, `url`, `region`, `autoDeploy`, `protected` and variables | Add `test`. Health, URL, region, auto-deploy, protection and variables have no 3B source (Phases 4 and 9): draw them as unavailable against the real server, not as sample values |
| C6 | `Member.is_you`, `Member.teams`; `Invitation.invited_by`, `sent_at`, `send_count`; `Project.status` `archived` | The preview derives "you" from the user ID and shows no send count | Use `is_you`; show "sent N times" only if useful; archived projects read-only |
| C7 | `GET /orgs/{org}/invitations` filters by `status` (`pending`, `accepted`, `declined`, `revoked`, `expired`) | The list shows every invitation with its status | Optional filter; no change required |

## 3. Every operation, by screen

### Health and sign-in

| Operation | Forge Web use | Status |
|---|---|---|
| `GET /livez`, `/healthz`, `/readyz` | The web server's own readiness may read `/readyz`; no screen | BFF only |
| `GET /api/v1/auth/login` (`startSignIn`) | Sign-in, sign-up (`prompt=create`), step-up (`acr=mfa`, `prompt=login`), account actions (C1) | drawn: account action results (S2) and both step-up kinds (S1); the action links return at once in the preview |
| `GET /api/v1/auth/callback` (`finishSignIn`) | Gateway only; the browser lands on `return` | BFF only |
| `GET /api/v1/auth/providers` (`listSignInMethods`) | Sign-in and sign-up methods, registration flag, discovery outage | drawn |
| `GET /api/v1/auth/session` (`getSession`) | BFF reads it; CSRF token stays server-side | BFF only |
| `POST /api/v1/auth/backchannel-logout` | Identity provider to gateway | not for Forge Web |
| `POST /api/v1/sessions/current/revoke` (`signOut`) | Sign out; follow `end_session_url` | drawn |

### Your account

| Operation | Forge Web use | Status |
|---|---|---|
| `GET /api/v1/me` | Profile, account menu | drawn |
| `PATCH /api/v1/me` | Profile: display name, title, time zone; last organization | drawn: "changed elsewhere" (412, S6) on Profile; last organization is device state in the preview |
| `GET /api/v1/me/sessions` | Settings → Sessions | drawn |
| `DELETE /api/v1/me/sessions/{session_id}` | Revoke one; 409 `current_session` | drawn, with the `sign_in_again` step-up (S1) |
| `POST /api/v1/me/sessions/revoke-others` | Revoke all others | drawn, with the `sign_in_again` step-up (S1) |

### Tenants

| Operation | Forge Web use | Status |
|---|---|---|
| `GET/POST /api/v1/tenants`, `GET /api/v1/tenants/{tenant_id}` | Platform provisioning (create is bearer only) | not for Forge Web |

### Organizations and people

| Operation | Forge Web use | Status |
|---|---|---|
| `GET /api/v1/me/organizations` | Select organization, switcher, account Organizations | drawn: `governance` and `status` labelled; a suspended or deleting organization opens nothing (S3) |
| `POST /api/v1/orgs` | Create organization | drawn |
| `GET /api/v1/orgs/{org_id}` | Organization entry, permissions | drawn |
| `PATCH /api/v1/orgs/{org_id}` | Rename the organization | not drawn: Settings → General has no organization name control |
| `GET /orgs/{org_id}/members`, `GET .../members/{user_id}` | Members list and detail | drawn |
| `PATCH .../members/{user_id}` | Change role (`If-Match`) | drawn; `policy.self_elevation` shares the "not allowed" state |
| `DELETE .../members/{user_id}` | Remove member | drawn (no test yet) |
| `POST /orgs/{org_id}/leave` | Leave organization | live (3D-4 slice 16): Settings → Account, after a question; "You left"; the last owner's refusal; leaving the open organization goes to the organization choice; tested |
| `GET/POST /orgs/{org_id}/teams`, `GET .../teams/{team_id}` | Teams list, create, detail | drawn |
| `PATCH .../teams/{team_id}` | Rename, describe a team | not drawn |
| `DELETE .../teams/{team_id}` | Delete a team | not drawn |
| `GET .../teams/{team_id}/members`, `PUT/DELETE .../members/{user_id}` | Team membership | drawn |
| `GET/POST /orgs/{org_id}/invitations` | Invitations list, invite | drawn (seat limit and duplicate states: no test yet) |
| `POST .../invitations/{id}/resend`, `DELETE .../invitations/{id}` | Resend, revoke | drawn (no test yet) |
| `POST /api/v1/invitations/lookup` | Invitation page, token from the fragment | drawn |
| `GET /api/v1/invitations/pending`, `GET /api/v1/me/invitations` | After sign-in, after a reload | drawn in the preview's terms; the server calls are 3D-4 |
| `POST /api/v1/invitations/accept`, `/decline` | Accept, decline | drawn: `email_unverified` (S4) from `Me.email_verified` |

### Projects and environments

| Operation | Forge Web use | Status |
|---|---|---|
| `GET/POST /orgs/{org_id}/projects`, `GET .../projects/{project_id}` | Projects list, create, detail | drawn |
| `PATCH .../projects/{project_id}` | Edit name, description, visibility | live app: the project page (`If-Match`, 412) |
| `POST .../archive`, `POST .../restore` | Archive and restore | live app: both on the project page; the preview draws restore (S5, S10) |
| `GET .../projects/{project_id}/members`, `PUT/DELETE .../members/{user_id}` | Project access (409 `archived`) | live app: the project page; not in the preview |
| `GET .../environments` | Environments page | partial (C5) |
| `POST/PATCH/DELETE .../environments[/{environment_id}]` | Create, rename, delete an environment (409 `archived`) | live app: the project page; not in the preview |

### API access, settings, usage, audit

| Operation | Forge Web use | Status |
|---|---|---|
| `GET/POST /orgs/{org_id}/service-identities`, `GET .../{id}` | API Access list, create, detail | live app: Settings → API Access lists and creates (C2: kind, the contract's actions, a client secret or a public key); no detail page |
| `PATCH .../{id}` | Rename, change actions | not drawn |
| `POST .../{id}/rotate` | Rotate: new client ID and secret once; null secret means already shown | live app: API Access, after a confirmation (S8, `CredentialResult`); the preview shows sample values |
| `POST .../{id}/disable` | Revoke | live app: API Access, as Disable after a confirmation; the preview draws Revoke (ledger item 14) |
| `GET /orgs/{org_id}/settings`, `PUT .../settings/{key}` | General and Security policy | live app: Settings → General, the server's five settings (`If-Match` per setting, 412, step-up, `exceeds_restriction`); the preview's keys without a server side are not drawn there (C3) |
| `GET .../settings/{key}/revisions` | Setting history with reasons (`audit.read`) | not drawn |
| `GET /orgs/{org_id}/entitlements` | Usage | live app: Settings → Usage, only the items the server sends; unknown and unavailable usage never read as zero |
| `GET /orgs/{org_id}/audit-events` | Recent Activity (filters `outcome`, `action`, `actor_id`, `target_id`, `from`, `to`) | live (3D-4 slice 14): `action` by the part before the dot, and `outcome`; `actor_id`, `target_id`, `from` and `to` not drawn yet. The preview's page reads sample activity |
| `GET .../audit-events/verification` | Check the audit hash chain | live (3D-4 slice 14): goes on from `last`, at most 10 answers per click; the head is shown, not stored |

### Cases and evidence (3B API; screens 14 to 16, owners Phases 2, 8, 11A)

| Operation | Forge Web use | Status |
|---|---|---|
| `POST/GET /orgs/{org_id}/cases`, `GET/PATCH .../cases/{case_id}` | Open, list, read, retitle a case | list and read live (3D-4 slice 17); open live (slice 19) at `/{org}/investigations/new`; retitle not built |
| `POST .../close`, `POST .../reopen` | Close, reopen (step-up) | reopen live (3D-4 slice 17), with its reason, the step-up and the plan refusal (S10); close live (slice 19), with its reason |
| `PUT .../scope`, `GET .../scope/revisions` | Case scope and its history | the current scope is live on the case (3D-4 slice 17); changing it is live (slice 19), against its revision; its history not built |
| `GET .../members`, `PUT/DELETE .../members/{user_id}` | Case roles | the list is live (3D-4 slice 17); adding, changing and removing live (slice 19); the preview's "request access" has no 3B endpoint |
| `GET .../evidence`, `.../evidence/{id}`, `.../evidence/{id}/raw` | Evidence list, record, raw (step-up) | partial: 503 `evidence.store_unavailable` and `scope_confirmed: false` drawn (S9); `completeness: not_reported` never shown as complete |
| `GET .../timeline`, `GET .../custody` | Timeline, custody (provisional) | partial |
| `POST/GET .../verifications`, `GET .../verifications/{id}` | Request and read verifications | not drawn |
| `POST/GET .../exports`, `GET .../exports/{id}`, `POST .../approve`, `/reject`, `/cancel` | Export requests and their decisions | not drawn |

### Personal workspaces and old cases (on `main` since `8525a15`)

| Operation | Forge Web use | Status |
|---|---|---|
| `PUT /api/v1/me/personal-workspace` (`ensurePersonalWorkspace`) | Open or create the caller's personal workspace from Select organization | drawn (owner decision P1), refused while the address is unconfirmed |
| `POST /orgs/{org_id}/convert` (`convertOrganization`) | Make a personal workspace a managed organization, after a confirmation that names both consequences | drawn in Settings → General → Workspace type, with the step-up |
| `GET /orgs/{org_id}/historical-cases` (`listHistoricalCases`) | "Old cases" list, shown when `case.handover.read` is in the organization's permissions | live (3D-4 slice 18) as "Cases from the personal workspace" on Investigations; the title is shown only when the API gives it |
| `POST .../historical-cases/{case_id}/handovers` (`requestCaseHandover`) | Former owner asks to open one, with a lead and a reason | live (3D-4 slice 18), with the step-up |
| `POST .../historical-cases/{case_id}/recovery` (`requestCaseRecovery`) | An owner asks in the former owner's place; 403 `personal_owner_present` while they are still there | live (3D-4 slice 18) |
| `POST .../handovers/{handover_id}/approve`, `/reject` (`approveCaseHandover`, `rejectCaseHandover`) | A security administrator who neither asked nor leads decides within 7 days | live (3D-4 slice 18); a rejection needs a reason |

## 4. Operations the screens need that 3B does not provide

| Screen | Needs | Owner, phase |
|---|---|---|
| Subscription, plan change, invoices, payment methods | subscription read, scheduled change, invoice list, payment method list, default and removal | billing, 14C |
| Inbox Updates, notification bell and center, Settings → Notifications | a notification feed (list, unread count, mark read), per-category preferences (`notifications.me.*`), organization rules (`notifications.*`) | notifications, Phase 10 |
| Security & login (C1) | the list of sign-in providers connected to the account | identity: **not planned in Phase 3** (the list lives only at the identity provider, which the API's tokens may not read). The page offers "Connect Google" and "Connect GitHub" as actions without state, only for providers `GET /api/v1/auth/providers` names, plus a link to the identity provider's account page for looking and disconnecting. Open point in 3B's coverage list |
| Investigations | notes, hypotheses, linked findings, access requests | Phase 8 |
| Repositories, tasks, conversations, agents, changes, reviews, tests | everything | Phases 5, 5A, 6 |
| Environments (C5), deployments, logs, monitoring | health, URL, region, auto-deploy, protection, variables, deployments, rollback | Phases 4, 9, 10 |
| Findings | list and triage | Phase 8 |
| Integrations | list, connect, disconnect | Phases 5, 10 |
| Models, agent limits | `models.*`, `agents.*`, `coding.me.*` settings | Phase 6 |

In the live app (3D-4 slice 15), each workspace page in this table, and the evidence and timeline
pages of section 3, opens at its address with "Not available yet", what it will show and what has to be
connected first. It has no sample rows and no control that would do nothing
(`src/lib/planned-sections.ts`). The evidence pages wait for the vault's connection and draw nothing
from the vault until then.

## 5. Frontend states still to draw (design work, no backend needed to draw them)

| # | State | Triggered by | Where |
|---|---|---|---|
| S1 | Step-up: "confirm it's you" before the change, then return and retry with the same `Idempotency-Key` | 401 `auth.step_up_required`; `reason: sign_in_again` → `prompt=login`, otherwise `acr=mfa` | revoke sessions, service identities create/change/rotate, security settings, granting `org_owner`, reading cases and the audit trail as a privileged role, reopening a case |
| S2 | Account action result: "Your e-mail address was changed", "cancelled", "didn't complete" | `action` and `action_status` on the return address | Security & login, Profile |
| S3 | Organization suspended; organization scheduled for deletion | `status` on the organization item; 403 `tenant.suspended` | switcher, Organizations, organization entry |
| S4 | Verify your address first | 403 `auth.forbidden` `reason: email_unverified` on accept | invitation page |
| S5 | Archived project: read-only, "This project is archived", no retry | `Project.status: archived`; 409 `reason: archived` | project detail, project access, environments |
| S6 | Changed by someone else | 412 `precondition.failed` | Profile, member role, team, project, settings (settings already draw it) |
| S7 | One mapping from every `Problem.code` (32) and `reason` (22 on `main`) to a screen state, with the correlation ID | every error | a shared module; the preview maps only the settings write codes (`src/lib/settings.ts`) |
| S8 | Rotate result: new client ID and the secret once; "already shown" for a null secret; public-key identities never show a secret | rotate, create | API Access |
| S9 | `evidence.store_unavailable` instead of "No evidence records"; `scope_confirmed: false` notice | 503; case item | Investigations, Evidence |
| S10 | Restore or reopen refused by the plan: "Your plan has no room for another project" (or case), with no retry | 403 `entitlement.limit_reached` or `entitlement.required` on `restoreProject` and `reopenCase` (on `main`, not in `fe08cb2`) | archived project, closed case |

Drawn on the design branch for owner decision P3 (recorded in coordination records not yet
published): S1 to S10. `src/lib/problems.ts` (S7) and `ProblemNotice`, `CredentialResult` and
`src/lib/account-actions.ts` import no preview code and are meant to be kept at 3D-4. Limits: S6 is
drawn on Profile and settings only (member role, team and project follow at 3D-4 with the same
notice); S3 shows no deletion date, as the API gives none; the preview decides the step-up's
freshness on this device, where the product learns it from the identity provider.

## 6. Since `fe08cb2`: personal workspaces and old cases

First recorded from Session 2's local revision `37d4c11`, then checked again against `main` at
`8525a15`, where it arrived with 3B: seven new operations, five new schemas, five new reasons, no
operation removed. Its guide is `docs/api/customer-api.md` ("Personal workspaces", "Cases and
evidence"). Facts for 3D-4; nothing here is drawn yet, and none of it needs a new screen before
3D-4 starts.

| Contract fact | For the screens |
|---|---|
| `Organization.governance`: `personal` or `managed` | Show which kind the organization is; the switcher and Organizations list read it from the item |
| `PUT /api/v1/me/personal-workspace` (no body) returns the caller's personal workspace and creates it the first time; 403 `auth.forbidden` `email_unverified`; 409 `personal_workspace_exists` | A "personal workspace" entry in Select organization; the unverified state is S4's |
| In a personal workspace, anything about other people is 403 `policy.denied` `personal_workspace`, and those permissions are absent from the list | Controls that follow the permission list disappear by themselves; a direct link shows the reason. Leaving answers `last_owner` |
| `POST /orgs/{org_id}/convert` (owner, fresh second factor): makes it managed for good and ends the owner's access to the old cases | A confirmation that says both consequences before the step-up (S1) |
| `GET /orgs/{org_id}/historical-cases`; `POST …/{case_id}/handovers`, `…/recovery`, `…/handovers/{handover_id}/approve`, `/reject`; the requester cannot approve; reasons `personal_owner_present`, `historical_evidence`, `already_decided`, `request_expired`, `requester_left`, `lead_left` | An "Old cases" list with handover requests and decisions, each refusal reason in words |
| A new case may be created with `awaiting_handover: true` and `role: null`: it exists but opens only after the handover | A case row that says it is waiting for a handover, with no way in |
| Case role `case_personal`, never offered in a role choice | Label it; never list it in a role picker |
| Evidence and timeline pages carry `withheld` (0 to 100; 0 outside personal-workspace history) | When not 0: "N records are withheld" beside the list; never hide the count |
| Export requests carry `approver_available`: `true`, `false` or null | False: "Nobody can approve this at the moment"; null: say nothing rather than guess |
| `restoreProject` and `reopenCase` can answer 403 `entitlement.limit_reached` or `entitlement.required`: a restored project or reopened case counts against the plan again | State S10 |
| `signOut` and `endOtherSessions` can answer 422 `request.validation_failed` | Covered by S7's shared mapping; no screen of its own |

## 7. How this was checked

Read-only comparison of `fe08cb2:packages/contracts/openapi/control-plane.v1.json` (schemas,
parameters, enums, response codes) with the preview's source on the design branch, then a
per-operation comparison of `fe08cb2` with `main` at `8525a15` (paths, methods, parameters, request
bodies, response codes and their error lists, schema properties, enums), plus a list of
the preview store's actions (`src/preview/store.tsx`). No server, browser or network request was involved, and no claim
here rests on a running system.
