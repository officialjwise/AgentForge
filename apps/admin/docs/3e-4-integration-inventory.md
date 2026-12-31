# 3E-4 integration inventory: what must be connected or restored

**Status:** working record of 3E-4. The first slice connects staff sign-in, the session, the console's frame and sign-out. The second connects the approvals, the third their reviews, and the fourth the reads of the staff. No other page reads its data yet. The API's real operation names, which win over the names proposed here, are in [the integration guide](../../../docs/api/staff-console-integration.md). `tests/unit/integration-inventory.test.ts` fails if a route, a stand-in export or a preview action is missing from this record.

## What the integrated build is today

The integrated build (`pnpm build`) is **not a working administration console**. It is a temporary integration boundary:
- **Sign-in and session:** the console asks the administration API who is signed in (`src/api/session.ts`), leads to its sign-in, and signs out through it.
- **Approvals:** `/approvals` and `/approvals/[id]` read the requests and send a decision (`src/api/approvals.ts`). The buttons come from the answer's `can`.
- **Staff:** `/staff` and `/staff/[id]` read the members of staff (`src/api/staff.ts`). They change nothing yet.
- **Routes:** with a session, every other route shows the console's frame and says that its data is not connected or not available yet (`src/domain/panels.ts`, `serviceState`). Without one it asks for a sign-in, and without an answer it says so.
- **Screens:** `@/screens` is replaced by `src/screens-disabled.ts`, so no screen, shell or walkthrough code is in the bundle.
- **Preview runtime:** `@/preview/runtime` is replaced by `src/preview/disabled.ts`, so it holds no data, no persona and no simulated decision.
- **Headers:** its security headers and per-request CSP are real.

Its passing tests prove isolation, meaning no preview material and no secret in the bundle, and what the console does with prepared answers. They prove nothing about the administration API. Only the fixture preview (`pnpm build:preview`) shows the screens, and every outcome there is simulated in the browser.

3E-4 removes the two stand-ins and replaces the preview runtime with the administration API client. The order is:
1. the staff session instance (3B module, mounted by 3C);
2. the API reads;
3. the mutations, each with one `Idempotency-Key` for one decision (`src/components/live/DecisionDialog.tsx` is the first);
4. removing the unavailable gate route by route as each route's service exists.

Session 2's planned order for 3C's reads, which 3E-4 follows:
- 3C.1: the signed-in principal (roles, step-up state, session times);
- 3C.2: staff and roles, then approvals;
- 3C.3: audit, organizations, the configuration registry with history, protective controls;
- 3C.4: delegated access, consent, break-glass and governance views;
- last: the overview, with counts from existing services only.

The base path is proposed as `/admin/v1`, in 3C's own process.

A route whose service belongs to a later phase keeps a typed "not available, owned by phase X" state from the API. It never gets numbers.

## Routes

The operations are proposals; Session 2 owns them in 3C's OpenAPI document. Rows and classes are in `docs/staff-action-inventory.md`.

| Route | Screen (from `@/screens`) | Reads needed | Actions to connect | Owner of the data |
|---|---|---|---|---|
| `/` | `HomeScreen` | overview aggregates per role; my action queue | none | 3C (aggregates); later phases' figures stay unavailable |
| `/approvals` | `ApprovalsScreen` | approvals list (cursor), filters | none (opens detail) | 3C |
| `/approvals/[id]` | `ApprovalDetail` | approval, change, eligible approvers, audit records | approve, reject, cancel | 3C |
| `/staff` | `StaffScreen` | staff directory, roles, separation-of-duty conflicts | propose role (rows 7, 8); invite; suspend with impact | 3C |
| `/staff/[id]` | `StaffScreen`: the preview shows its list, which has no page for one person | one member of staff: roles, former roles, account, authenticators | propose role (7, 8); suspend; end sessions; reset authenticators | 3C |
| `/access` | `AccessScreen` | consent grants, break-glass requests, rules | request break-glass (row 28) | 3C |
| `/organizations` | `OrganizationsScreen` | organization directory and detail (metadata only) | suspend (3); propose reinstatement (4) | 3C |
| `/finance` | `FinanceScreen` | plans (no price), subscriptions, invoices, ledger, adjustments | propose adjustment (33); reconcile | 14C, 9C-5; unavailable until then |
| `/infrastructure` | `InfrastructureScreen` | pools, workers, allocation, incidents, maintenance | cordon (17), remove cordon (18), maintenance on and off (45, 46) | 9C; unavailable until then |
| `/infrastructure/incidents/[id]` | `IncidentDetail` | incident timeline | note; mitigate; resolve | 9C, 10 |
| `/ai-operations` | `AiOperationsScreen` | rollout, evaluations, models, manifests, credential metadata | rollout step (11), disable (12), rotate credential (14), review evaluation | 6, 10; unavailable until then |
| `/releases` | `ReleasesScreen` | channels, releases | promote (40), revoke (41) | 12, 14D; unavailable until then |
| `/security` | `SecurityScreen` | events (metadata), tool registry, abuse cases, policy defaults, vault health | acknowledge (38); policy proposals (35, 36); tool pins (37) | 3C for policy; 8 and 2 for events and vault |
| `/security/events/[id]` | `SecurityEventDetail` | event detail | acknowledge | 8 |
| `/audit` | `AuditList` | audit search (cursor, filters) | request export (50) | 3C |
| `/audit/[id]` | `AuditDetail` | audit record, chain position | request export | 3C |
| `/configuration` | `ConfigList` | registry (keys, effective values, locks) | none (opens detail) | 3A registry, 3C activation |
| `/configuration/[key]` | `ConfigDetail` | key, revisions, compare, audit | change with validation; roll back | 3A, 3C |
| `/support` | `SupportScreen` | tickets, redacted diagnostics, consent state | request consent (27); route a requested action (5); ticket state (47) | 3C (support and consent) |
| `/recovery` | `RecoveryScreen` | readiness checks, owner decisions | none: the ceremony is 3C's | 3C |
| `/walkthroughs` | `WalkthroughsScreen` | none | none: replaced by the real flows | 3E-4 |
| `/auth/[flow]` | `AuthFlow` | the staff session's state | sign-in, step-up, expired, denied, suspended, signed out, bootstrap, recovery: through the staff session instance | 3B module, 3C instance |
| every console route | `Shell` | the signed-in principal; search | sign out | 3C (3C.1). Notifications stay "not available" until a 3C requirement for them is confirmed |

Sign-in facts from Session 2's staff realm (2026-12-22), which the walkthroughs already reflect:
- A code from an authenticator app is an ordinary second factor. Only a passkey gives the phishing-resistant level, and the identity provider starts passkey setup when that level is requested and none exists. The console's step-up therefore asks for a passkey.
- A passkey will be able to replace the code at the second sign-in step. That needs no console change.
- The hosted sign-in pages, with their AgentForge staff theme, are the identity provider's and Session 2's. The console never shows a credential field.
- At the second step a staff member may use either the authenticator app or a passkey. Staff have no recovery codes. Lost access goes through governed recovery (3C, OD-18).
- The hosted signed-out page links "Sign in again" to `/auth/sign-in` on the console's origin. 3E-4 keeps that route name: today it is the sign-in walkthrough, and in 3E-4 it starts the staff sign-in through the staff session instance.

## Stand-in exports to replace

**`src/screens-disabled.ts`** (stand-ins for `@/screens`): restored by removing the alias in `next.config.ts` once the routes above have their data. The list is `AccessScreen`, `AiOperationsScreen`, `ApprovalDetail`, `ApprovalsScreen`, `AuditDetail`, `AuditList`, `ConfigDetail`, `ConfigList`, `FinanceScreen`, `HomeScreen`, `IncidentDetail`, `InfrastructureScreen`, `OrganizationsScreen`, `RecoveryScreen`, `ReleasesScreen`, `SecurityEventDetail`, `SecurityScreen`, `StaffScreen`, `SupportScreen`, `WalkthroughsScreen`, `AuthFlow`, `Shell` and `PreviewConsole` (the preview's console and its simulated access refusal; in 3E-4 the console renders the server's typed 403 instead).

**`src/preview/disabled.ts`** (stand-ins for `@/preview/runtime`): replaced by an API-backed module with the same names where they still apply.

| Export | Replacement in 3E-4 |
|---|---|
| `PREVIEW_ENABLED` | stays false; the API-backed module exports the integrated mode |
| `PREVIEW_STORAGE_KEY` | removed: no preview state in an integrated build |
| `usePreviewState` | per-screen API queries |
| `actorOf` | the principal from the staff session (3C), never from the browser |
| `actions` | the mutations below; approvals through `settleApproval` (`src/api/approvals.ts`) |
| `actionQueue` | `GET` approvals awaiting the signed-in principal |
| `auditScope` | decided by the server from the principal's verbs (row 49) |
| `notifications` | the notifications API |
| `search`, `searchIndex` | a server-side search over authorized records |
| `FIXTURE_SNAPSHOT`, `PERSONAS`, `TEST_CURRENCY` | removed: fixture-only |
| `MODEL_USAGE`, `ALLOCATION_SERIES`, `PERIODS`, `SUBSCRIPTIONS`, `INVOICES`, `WORKERS`, `INCIDENT_TREND`, `TICKET_TREND`, `SECURITY_TREND` | the owning phase's API, or its typed unavailable state |
| `PREVIEW_COPY`, `PreviewToolsButton`, `SourceChip`, `ServiceNotice` | stay preview-only; integrated pages show the API's availability state instead |

## Preview actions and their API counterparts

| Preview function (`src/preview/store.ts`) | 3E-4 counterpart |
|---|---|
| `usePreviewState`, `actorOf` | see the table above |
| `setPersona`, `setApproverPool`, `resetPreview` | none: preview controls, never connected |
| `markNotificationsRead` | mark notifications read |
| `propose` | the proposal endpoint of the action's row |
| `approve`, `reject`, `cancel` | `POST /admin/v1/approvals/{id}:approve`, `:reject`, `:cancel` |
| `attempt` | none: the server audits every refused attempt itself |
| `proposeRoleGrant` | `POST /admin/v1/staff/{id}/role-grants` |
| `suspendOrganization`, `proposeReinstate` | `POST /admin/v1/organizations/{id}:suspend`, `:reinstate` |
| `proposeConfigChange`, `proposeConfigRollback` | `POST /admin/v1/config/{key}/revisions` (with `expected_revision`), rollback by revision |
| `cordonPool`, `uncordonPool` | `POST /admin/v1/infrastructure/pools/{id}:cordon`, `:uncordon` |
| `requestMaintenance`, `endMaintenance` | `POST /admin/v1/maintenance`, `:end` |
| `addIncidentNote`, `setIncidentState` | incident notes and transitions |
| `acknowledgeSecurityEvent` | `POST /admin/v1/security/events/{id}:acknowledge` |
| `proposeAdjustment`, `reconcileAdjustment` | `POST /admin/v1/finance/adjustments`, reconciliation |
| `reviewEvaluation`, `proposeRolloutStep`, `disableModel`, `rotateProviderCredential` | AI operations endpoints (rows 11, 12, 14) |
| `revokeRelease` | `POST /admin/v1/releases/{id}:revoke` |
| `requestConsent`, `attemptContentView`, `routeRequestedAction`, `setTicketState` | support and consent endpoints (rows 5, 27, 47) |
| `simulateTenantDecision` | none: the tenant decides in the customer app, never the console |
| `proposeBreakGlass` | `POST /admin/v1/break-glass` |

## Tests that change in 3E-4

- `e2e/integrated.spec.ts` asserts today that every page says its data is not there. As a page is connected, its test instead checks the data for a prepared answer. The bundle checks for fixture values, preview labels and secrets stay unchanged.
- The acceptance list at the end of `docs/staff-action-inventory.md` is added as e2e against a disposable local 3C: sign-in, approval, self-approval refusal, class C refusal, step-up retry with the same key, expired session, wrong realm, and audit verification.
- The fixture-preview suites keep running unchanged against the preview build.

## Shared-component workarounds (removed)

Session 4's shared fixes are on `main`: the `Dialog` wraps Tab from a document capture listener for the topmost modal, `PanelHeader` actions shrink, and `.af-segmented` wraps. On the publication branch the console therefore:
- no longer has the `.af-panel-header > *` and `.af-segmented` rules in `globals.css`;
- keeps `src/lib/focus-wrap.ts` only for its own native dialogs (navigation drawer, command palette, Settings), which do not use the shared `Dialog`; the hook skips `.af-dialog`, so the confirmation dialogs are kept in by the shared code.

Checked after the change: keyboard focus and focus return in the dialogs, Tab containment including focus that has escaped to the page (the confirmation dialog test asserts the shared `Dialog`), and the accessibility and responsive suites.
