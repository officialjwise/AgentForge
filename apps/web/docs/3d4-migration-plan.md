# Forge Web: migration plan from fixture data to the live API (3D-4)

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

Status: preparation only. Nothing here is connected, and writing this plan starts no integration:
3D-4 begins only with the owner's separate integration instruction (the owner instruction of
2026-12-23 keeps live integration unauthorized). The plan was first read from `main` at `0e791f4`
(3B merged as `8525a15`) and checked again against `main` at `116a943`: the customer contract and
the generated client are unchanged between the two (100 operations); what `116a943` adds for these
screens is Phase 2B's evidence-access contracts, which are a vault's service interface, not a
browser one (section 7). Sources: the contract `packages/contracts/openapi/control-plane.v1.json`
(100 operations), the generated client `packages/sdk-typescript`, Session 2's guides
`docs/api/customer-api.md` and `docs/api/conventions.md`, `docs/setup/local-development.md`,
`docs/setup/environment-variables.md`, the realm file `infrastructure/identity/customer-realm.json`
and the gateway's settings registry. Operation by operation, the comparison is in
`3d4-contract-inventory.md`; the working agreement is `3d4-route-action-ledger.md`.

Proposals are marked as such. A name proposed here (a variable, a module) is not a decision until
3D-4 adopts it.

## 1. Where the application stands

- Two builds. The preview build (`AF_WEB_FIXTURE_PREVIEW=1`, routes in `*.preview.tsx`) contains the
  fixture world; the integrated build (`AF_WEB_INTEGRATED=1`) contains none of it and today shows
  only "Sign-in is not connected in this build" at `/` (`src/app/page.tsx`). `pnpm test:isolation`
  checks the integrated build.
- One data seam. Fixtures enter through `src/data/preview.ts` into the preview store
  (`src/preview/store.tsx`, class `PreviewStore`, 50 methods). 34 files under `components`, `app`
  and `lib` import from `src/preview`; a text search counts 88 occurrences of `useOrgContext(`, 40
  of `useStore(` and 18 of `usePreviewState(`.
- Seven component files read catalogue data straight from `@/data/preview`, so they are not yet
  reusable on an integrated route: `components/settings/common.tsx`, `settings/panels/engineering.tsx`,
  `settings/panels/personal.tsx` and `workspace/TaskComposer.tsx` (`settingRegistry`),
  `settings/panels/workspace.tsx` (`safetyInvariants`), `workspace/TaskComposer.tsx` and
  `screens/shared.tsx` (`MODEL_PROFILES`), `workspace/gates.tsx` (`OWN_ORG_SLUG`). Two files import
  types from `src/fixtures/settings` (`components/settings/common.tsx`, `lib/settings.ts`), which the
  app's rule "only `src/data` imports `src/fixtures`" does not allow even for types.
- The generated client is not a dependency of apps/web yet. It exports TypeScript source, so Next.js
  has to transpile it as it does `@agentforge/ui`.
- `packages/email`'s tests import `apps/web/src/lib/roles.ts`: a change there is checked by that
  package's tests too.

## 2. Target shape (proposal)

- **Same origin.** The Next.js server passes `/api/*` to the customer API. The browser keeps only the
  HttpOnly cookie `__Host-af_session`; no token, session ID, CSRF secret, PKCE value or tenant ID in
  page JavaScript. The CSP keeps `connect-src 'self'`.
- **Reading.** Server components call the API with the incoming cookie forwarded; client components
  call the same-origin `/api` with `credentials: "same-origin"`.
- **Writing.** One client instance from `controlPlane({ baseUrl })` with one middleware that adds
  `X-CSRF-Token` (from `GET /api/v1/auth/session`, kept in memory only) to unsafe requests, and an
  `Idempotency-Key` where the operation declares one. `If-Match` comes from the revision read with
  the record.
- **A live data module beside the preview one** (proposed `src/data/live.ts`): it returns the shapes
  the screens read today, mapped from the contract's types by small tested functions. The screens
  keep their markup; the store's methods are replaced one area at a time.
- **Errors** branch on `Problem.code` and `reason`, never on text, through one shared mapping (state
  S7 in the inventory), and every error view shows `correlation_id`.

## 3. Steps, in order

Each step names what replaces the simulation, what is removed from the integrated application, and
how it is checked. A step is done when its screens work against the local backend with synthetic
accounts and its preview behaviour is absent from the integrated build.

| # | Area | Live source | Simulation removed from the integrated build | Check |
|---|---|---|---|---|
| 1 | Wiring | dependency on `@agentforge/sdk-typescript`; `transpilePackages`; a server-side rewrite of `/api/:path*` to the API origin; one client and its middleware | none yet | typecheck; `test:isolation` still passes; no request leaves the origin |
| 2 | Sign-in and session | `GET /api/v1/auth/providers`; sign-in and registration as page navigations to `GET /api/v1/auth/login?return=…` (`prompt=create`, `provider=`, `login_hint=`); `GET /api/v1/auth/session`; `POST /api/v1/sessions/current/revoke` and `end_session_url` | `store.signIn`, `store.signOut`, the simulated second step, recovery and verify-email steps (they happen at the identity provider); the "simulated" provider labels | journeys against the local Keycloak with seed accounts; error words on `/auth/sign-in?error=`; return path refused unless same-origin |
| 3 | Step-up and expiry | 401 `auth.step_up_required` → `acr=mfa`, or `prompt=login` for `sign_in_again`, then the same request with the same `Idempotency-Key`; 401 `auth.unauthenticated` and `auth.session_revoked` → session expired | `store.signOut("expired")` as a trigger | states S1 in the inventory |
| 4 | Account | `GET/PATCH /api/v1/me` (`If-Match`), sessions, revoke one and the others; account actions as navigations with `action=` and the returned `action_status` | `updateProfile`, `revokeSession`, `revokeOtherSessions` | 412 on Profile (S6); `current_session` 409; S2 |
| 5 | Organizations and governance | `GET /api/v1/me/organizations` with `governance`, `status`, `permissions`; `POST /api/v1/orgs`; `PUT /api/v1/me/personal-workspace`; `POST /orgs/{org_id}/convert`; last organization through `PATCH /api/v1/me` | `createOrganization`, `setLastOrg`; the assumption that every account starts with an organization of its own (`OWN_ORG_SLUG`, `loadNewAccountSeed`) | no organizations → the start state (owner decision P1); suspended and pending deletion (C4, S3); `personal_workspace` refusals |
| 6 | People | members, teams, invitations, the invitation page (`#token=` → `POST /api/v1/invitations/lookup`, pending, accept, decline) | `invite`, `resendInvitation`, `revokeInvitation`, `changeMemberRole`, `removeMember`, `leaveOrganization`, `createTeam`, `setTeamMember`, `holdInvitationToken`, `acceptInvitation`, `declineInvitation` | the existing invitation tests, now against the API; four unusable cases still identical; `email_unverified` (S4); `policy.denied` `personal_workspace` |
| 7 | Projects and environments | projects, archive and restore, project access, environments | `createProject`, `setAutoDeploy`; environment health, URL, region, auto-deploy, protection and variables (no 3B source: shown as unavailable, never as sample values, C5) | S5, S10 |
| 8 | Settings | `GET /orgs/{org_id}/settings` items carry `type`, `min`, `max`, `units`, `allowed_values`, `default_value`, `override`, `can_write`, `effect`, `revision`; `PUT …/settings/{key}`; revisions | `writeOrgSetting` against the fixture registry; every organization setting the server does not have (section 4) | the panels render from the server's items; 412 already drawn |
| 9 | API access, usage, audit | service identities (C2, S8); `GET …/entitlements`; audit events with filters and the chain verification | `createApiKey`, `revokeApiKey`; sample activity | unknown is never 0; only items the server sends |
| 10 | Cases and evidence | cases, scope, members, evidence, timeline, custody, verifications, exports, historical cases and handovers | `requestCaseAccess` (no endpoint: people are added by a security administrator or a lead), `addInvestigationNote` (Phase 8) | 503 `evidence.store_unavailable` instead of an empty list (S9); `scope_confirmed`; `withheld`; `approver_available` |
| 11 | Everything without a 3B source | none: inventory section 4 | sample rows in repositories, tasks, conversations, changes, reviews, tests, deployments, logs, findings, integrations, models, agents, plans and billing (`createTask`, `cancelTask`, `retryTask`, `postMessage`, `rerunTests`, `decidePlan`, `addReviewComment`, `decideReview`, `toggleCommentResolved`, `triageFinding`, `setRepoConnection`, `setIntegrationState`, `schedulePlanChange`, `cancelPlanChange`, `removePaymentMethod`, `setDefaultPaymentMethod`) | each page says what will provide it ("Planned"), with no sample values and no working control |
| 12 | Preview-only controls | none | `setRole`, `setSampleData`, `resetData`, `simulateConcurrentEdit`, `simulateRollback`, `?as=`, `?state=`, the Preview indicator, the key `af-web-preview-sample`, the fixture modules | `test:isolation` extended: the integrated bundle holds no fixture name, no `af-web-preview-sample`, no preview control |

Stays on the device in both builds: `af-web-prefs` (theme, density, sidebar, rows per page), pins,
recents, composer drafts and notices (`togglePin`, `visit`, `saveDraft`, `dismissNotice`, `notify`).
Personal preferences on the server are not planned (`docs/api/customer-api.md`, "What does not exist
yet"), so `writeUserSetting` stays a device setting and says so.

## 4. Settings: preview keys against the server

The server has five organization settings (`services/api-gateway/src/settings/registry.ts`). The
preview's registry has its own names and limits; the server's item is the source at 3D-4.

| Server key | Type and limits on the server | Preview key | Difference |
|---|---|---|---|
| `invitation.expiry` | integer, 1 to 7 days, default 7 | `org.invitations.expiryDays` | preview allows 1 to 30 (platform 14) |
| `auth.mfa.requirement` | `privileged_roles` or `everyone`, default `privileged_roles` | `security.mfa.required` | preview has a yes/no switch, default no |
| `auth.session.idle_timeout` | integer, 5 to 30 minutes, default 30 | `security.session.maxIdleMinutes` | preview allows 5 to 480, default 60 |
| `auth.session.absolute_lifetime` | integer, 1 to 12 hours, default 12 | none | not drawn |
| `auth.step_up.max_age` | integer, 1 to 15 minutes, default 15 | none | not drawn |

Without a server key, so not working controls in the integrated build: `tables.defaultPageSize`,
`org.defaultProjectVisibility`, `models.default.profile`, `models.default.effort`,
`models.fallback.enabled`, `agents.maxConcurrentRuns`, `notifications.approvals.enabled`,
`notifications.digest.hourUtc`, `notifications.findings.minSeverity`, `security.sso.enforced`,
`api.keys.maxLifetimeDays`, `api.keys.requireExpiry`. Personal keys (`ui.*`, `notifications.me.*`,
`coding.me.permissionMode`) stay on the device or are planned.

## 5. Local environment

### Backend (Session 2's, from `docs/setup/local-development.md`)

```bash
pnpm setup:dev      # packages, passwords, containers and database
pnpm db:seed        # example organizations (optional)
pnpm backend:dev    # customer API on http://localhost:3001 and the relay
```

| What | Address |
|---|---|
| Customer API | `http://localhost:3001` (`/readyz` answers `{"status":"ok"}`) |
| Customer issuer | `http://localhost:58080/realms/agentforge-customer` |
| Mail catcher | `http://localhost:58025` |

Seed accounts are made up (`.test` addresses), with passwords that exist on the machine only:
`pnpm identity:users`, `pnpm identity:credentials <address> --copy`, `pnpm identity:otp <address>`.
Tests read them at run time; none goes into the repository, a log or a screenshot.

### What the API needs to know about the web application

| Variable (API side) | Default | Effect for Forge Web |
|---|---|---|
| `WEB_ORIGIN` | `http://localhost:3200` | the sign-in callback address, the accepted `Origin`, and the links in emails |
| `AUTH_PROVIDERS` | `password` | which sign-in methods `GET /api/v1/auth/providers` names; `google` and `github` only after the owner has configured them at the identity provider (`KC_GOOGLE_*`, `KC_GITHUB_*`) |
| `AUTH_SELF_REGISTRATION` | `true` | whether "Create an account" is offered |

`WEB_ORIGIN`'s default is the address of `pnpm --filter @agentforge/web dev` (port 3200), which is
the one to use for integration work. The integrated build's own script listens on
`127.0.0.1:3202`; using that address would need `WEB_ORIGIN` changed and the realm provisioned again
(its redirect addresses are written from `WEB_ORIGIN`), which belongs to Session 2. Use `localhost`
consistently: the cookie, the `Origin` check and the redirect addresses compare the host exactly.

### Web application variables

None of the web application's variables is a secret, and none may be (`NEXT_PUBLIC_*` reaches the
browser). Today there are only the build flags `AF_WEB_FIXTURE_PREVIEW`, `AF_WEB_INTEGRATED`,
`AF_WEB_DIST_DIR` and `AF_WEB_TSCONFIG`. 3D-4 needs one more, server-side only: the origin the
rewrite passes `/api` to (proposed name `AF_WEB_API_ORIGIN`, development value
`http://localhost:3001`). It is never `NEXT_PUBLIC_`, and the integrated build fails without it
rather than falling back to a guess.

### Sign-in redirect configuration (customer realm, client `forge-web`)

| Setting | Value in the realm file | For the web application |
|---|---|---|
| Client | confidential, standard flow, PKCE S256; its key is the API's `OIDC_CLIENT_KEY` | the web application never sees it |
| Redirect addresses | `${WEB_ORIGIN}/api/v1/auth/callback`, `${API_ORIGIN}/api/v1/auth/callback` | the callback is the API's, reached through the `/api` rewrite; Forge Web has no callback page |
| After sign-out | `${WEB_ORIGIN}/auth/signed-out` (and `${API_ORIGIN}/livez` for tools) | the integrated build needs a real `/auth/signed-out` page |
| Back-channel sign-out | `${API_CONTAINER_ORIGIN}/api/v1/auth/backchannel-logout` | not the web application's concern |
| Failures | the browser returns to `/auth/sign-in?error=<word>` | the integrated build needs a real `/auth/sign-in` page that reads `error` |
| Return address | `return`: a same-origin path, 1 to 1024 characters; anything else is 422 | build it from the current path only |

Two browser details for 3D-4. Sign-in is a page navigation (a link or `location.assign`), never a
`fetch` and never a form submission: the CSP's `form-action 'self'` would stop a form whose response
redirects to the issuer. And Safari may refuse the `Secure` session cookie on plain-HTTP localhost
(Session 2's guide): run the journeys in Chromium, and note Safari as untested.

## 6. Decisions for the owner before or during 3D-4

| # | Question | Why it is open |
|---|---|---|
| P1 | What a new account sees when it has no organization yet | The preview opens every new account in an organization of its own on the free plan. The API creates none: a person creates an organization or opens a personal workspace (`PUT /api/v1/me/personal-workspace`). The Select organization screen needs a personal-workspace entry beside "Create organization", which changes an approved screen |
| P2 | Whether to draw the personal-workspace screens: the governance label, the convert confirmation, the Old cases page with handovers | New screens the contract now supports (inventory section 6) |
| P3 | Drawing states S1 to S10 | They change approved screens; no backend is needed to draw them |
| P4 | The Security policy panel from the server's five settings | The preview's yes/no second-factor switch becomes a choice between "privileged roles" and "everyone", and two new limits appear |

Daniel approved P1 to P4 for design and implementation preparation, subject to the existing
security controls (recorded in coordination records not yet published). They are drawn on the
design branch: P1 in Select organization, P2 in the organization lists, Settings → General and
Investigations, P3 as the inventory's section 5 lists, P4 in the Security policy panel. Visual
acceptance is still Daniel's, and live integration still waits for its own instruction.

## 7. Readiness by screen at `main` `116a943`

Each screen is in one of four groups. **Ready on merged APIs**: every operation it needs is in the
customer contract on `main` (3B). **Waiting for 3C**: it depends on work in Session 2's 3C branch,
which is not merged. **Waiting for the vault**: its operations are in the contract, but the evidence
store behind them (Phase 2B's vault) is not merged, so the API answers 503
`evidence.store_unavailable`. `main` now holds the contract between the control plane and a vault
(`packages/contracts/schemas/evidence-access/`: `evidence.list`, `evidence.get`, `custody.history`,
case-scope registration and custody records, with its own error codes). Forge Web never calls it: the
browser reads evidence only through the customer API, so those codes reach the screens only as the
customer API's problems. **Without a backend**: no merged or branch API provides it; the
integrated build shows what will provide it, with no sample values and no working control.

| Screen | Group | Sign-in and permissions | Loading, empty, error | Preview data removed at 3D-4 |
|---|---|---|---|---|
| Sign in, create account, signed out, sign-in errors | Ready on merged APIs (`auth/providers`, `auth/login`, `auth/session`) | navigation to the identity provider; only the methods the server names; `?error=` words | discovery unavailable: no method, "try again" (never a guess) | simulated second step, recovery, verify-email and connect steps (they happen at the identity provider); the sample hand-off |
| The identity provider's own pages (sign-in theme, inbox countdown, connect a provider) | Waiting for 3C (Session 2's theme) | not Forge Web's | not Forge Web's | none: Forge Web's preview pages are designs for that theme |
| Select organization, organization switcher, create organization, personal workspace | Ready | `GET /me/organizations` with `permissions`; no organization: the start state (P1) | empty: the start state, never a sample organization; S3 for suspended or deleting | `OWN_ORG_SLUG`, `loadNewAccountSeed`, the sample organizations |
| Account: profile, security and login, sessions | Ready | step-up S1; 412 S6; account actions S2 | loading skeleton; errors through S7 with the correlation ID | `updateProfile`, `revokeSession`, `revokeOtherSessions`; sample sessions |
| Members, teams, invitations, invitation page | Ready | controls follow `permissions`; 403 `personal_workspace`; S4 | empty: "No invitations"; errors S7 | the people store actions (step 6) and the sample people |
| Projects, project detail, project access, archive and restore | Ready | S5 archived; S10 plan refusal | empty: "No projects yet" (the real empty state); errors S7 | `createProject`, sample projects |
| Environments | Ready for the list; health, URL, region, protection and variables without a backend | as projects | the missing fields say "not available yet", never sample values (C5) | `setAutoDeploy` and every sample environment field |
| Settings: organization settings, security policy | Ready for the server's five settings (section 4) | `can_write` per item; 412 S6; step-up S1 | the panel renders only the server's items | the preview registry's keys the server does not have |
| API access, usage, audit | Ready (service identities, entitlements, audit and its chain check) | S8 for secrets; step-up S1 | unknown is never 0 | `createApiKey`, `revokeApiKey`, sample activity |
| Cases: list, detail, members, scope, old cases and handovers | Ready on merged APIs for the case records | case roles; S1 for privileged reads and reopening; S10 | empty case list is real only when the API returns it; errors S7 | `requestCaseAccess`, `addInvestigationNote` (no endpoint; Phase 8), sample cases |
| Evidence: list, record, raw, timeline, custody, verifications, exports | Waiting for the vault | case scope; S1 for raw reads | 503 `evidence.store_unavailable` is shown as "The evidence store isn't available", never as an empty list or an empty case (owner instruction of 2026-12-23; S9); `scope_confirmed: false` and `withheld` drawn | sample evidence records, timelines and custody |
| Inbox Updates, notification categories, Settings → Notifications | Waiting for 3C (the shared notification catalogue) and without a backend (no notification feed; Phase 10) | per-category preferences stay on the device and say so | no feed: the inbox says Updates are not available yet | sample notifications |
| Plugins and connectors: directory, detail, connect, manage, actions, artifacts | Without a backend (Phases 5 and 5A) | not drawn against permissions until the connector API exists | each page says "Planned"; no install, request or connect control works | the whole plugin store and its sample catalogue |
| Repositories, tasks, conversations, agents, changes, reviews, tests | Without a backend (Phases 5, 5A, 6) | | "Planned", no sample rows | the store actions in step 11 |
| Findings, deployments, logs, monitoring | Without a backend (Phases 8, 9, 10) | | "Planned" | sample rows |
| Subscription and billing | Without a backend (14C) | | "Planned"; no payment control | `schedulePlanChange`, `cancelPlanChange`, payment-method actions |
| Preview controls (role, sample data, states, Preview indicator) | Removed | | | `setRole`, `setSampleData`, `resetData`, the simulations, `?as=`, `?state=`, `af-web-preview-sample`, the fixture modules |

Checks carried from section 3: `test:isolation` grows to show that the integrated bundle holds no
fixture name, no preview control and no `af-web-preview-sample`; each "Ready" screen runs against the
local backend with synthetic accounts; each "Waiting" or "Without a backend" screen is checked to
show its unavailable state, with no sample value and no working control.

Before live use, the sign-in buttons are checked again against GitHub's and Google's current
sign-in branding rules (`brand-assets.md`).
