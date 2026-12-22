# Handoff: Phase 3D-4, connecting Forge Web to the 3B backend-for-frontend

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

Status: preparation only. Nothing here is connected, and no step below starts before Daniel
authorizes 3D-4 and Session 2 has committed the 3B OpenAPI document. The approved interface does
not change; 3D-4 replaces data sources, not screens.

Inputs:

- `apps/web/docs/3d4-route-action-ledger.md`: every page, sign-in step, Settings category and data
  change, with the proposed endpoint, the expected response, the states drawn and today's test.
  Section 10 holds Session 2's answers (plan until the OpenAPI lands).
- ADR-0030: screens read through `src/data` only; 3D-4 replaces its body.
- `2026-12-22-phase-3d-run1-triage-and-3d4-prep.md`, section 5: ownership (3B builds sessions,
  3D-4 consumes them) and the role mapping.
- DEC-1D-160: sessions in 3B; invitation redemption returns 404 for every unusable case.

## 1. What is already prepared

| Area | Prepared | Where |
|---|---|---|
| Session model | No auth material in JS-readable storage; only `af-web-prefs` and the preview-only `af-web-preview-sample` | `src/lib/prefs.ts`, `src/preview/store.tsx` |
| Roles | The six 3B roles for display; preview roles map onto them; auditor fixture in an isolated unit suite | `src/lib/roles.ts`, `tests/unit/roles.test.ts` |
| Errors | Screens branch on dotted codes and show the correlation ID; the sample error shows `service.unavailable` | `src/components/screens/registry.tsx` |
| Revision conflicts | Settings writes carry the revision read; a conflict shows "changed by someone else" and a reload | `src/preview/store.tsx` (`writeOrgSetting`), `e2e/interactions.spec.ts` |
| Missing measurements | `reading` and `limitKind` keep zero, unknown, unavailable, unlimited, not configured and not included apart; unknown seats are unchecked, never 0 | `src/components/settings/entitlement-display.ts`, its unit tests, `e2e/settings.spec.ts` |
| Authorization failures | Every page draws the server's 403 as a denial with the reason; the last owner cannot be demoted | `src/components/screens/registry.tsx`, `e2e/interactions.spec.ts` |
| Unavailable services | Every page draws `?state=error` with the code and correlation ID and never stale data; sign-in methods show "can't be loaded" and Try again | registry, `src/lib/auth-providers.ts` |
| Invitations | Fragment links (`#token=`), read once, removed from the URL, memory only, `Referrer-Policy: no-referrer`; one state for the four unusable cases | `src/lib/invitation-link.ts`, `src/components/screens/auth.tsx`, three test files |
| Sign-in methods | Discovery model; GitHub, Google, email (at the identity provider), company SSO, each independent | `src/lib/auth-providers.ts`, `tests/unit/auth-providers.test.tsx`, `e2e/auth.spec.ts` |
| Shipping build | No preview route, fixture, simulated sign-in, role or sample switch; no secret pattern (bundle scan, 0 hits on the code published as `98b2965`) | `e2e/isolation.spec.ts`, private scan script |
| Environment | `.env.example`, placeholders only; no secret belongs in apps/web | `apps/web/.env.example` |

## 2. Order of work once authorized

1. **Contract diff.** Compare the ledger with the committed 3B OpenAPI and generated SDK, row by
   row, for: authentication and registration, e-mail verification, password recovery, MFA,
   sessions, organization selection, invitations, members, teams, roles and permissions, auditor
   restrictions, settings and preferences, usage and entitlements, and every other destination.
   Record each discrepancy (path, method, field, code, pagination, revision header, idempotency)
   and agree the fix with Session 2 before writing code. API changes go through Session 2.
2. **Proxy and session.** A same-origin `/api/*` route that forwards to the gateway's internal URL
   (server-only `AF_WEB_API_ORIGIN`, name to confirm), passes `__Host-af_session` through, adds no
   credential of its own, and strips nothing the gateway needs. CSRF token from
   `GET /api/v1/auth/session`, sent as `X-CSRF-Token` on unsafe requests. Per-request CSP nonces
   replace `'unsafe-inline'` (an escalation trigger in `prompts/03d-customer-web-workspace.md`).
3. **Data seam.** Replace `src/data` with typed calls through the SDK, one area at a time, in the
   ledger's order: sign-in and session, organizations, members, teams, invitations, projects,
   settings, entitlements. Each area keeps its screen and its tests; fixtures stay for the preview
   build only.
4. **Permissions.** Read `permissions` and `policy_version` per organization; replace
   `ctx.can()` lookups with the server's list. The preview capability matrix stays preview-only.
5. **Retire preview-only paths** in the integrated build: `/auth/invitation/<token>` (path form),
   `?providers=`, `?as=`, `?state=`, the sample switch. They already do not exist in the
   integrated build; 3D-4 removes them from the screens' code paths too.
6. **Tests.** Contract tests against the generated SDK with recorded synthetic responses; the
   existing browser suite on the preview build; a new integrated-build suite against a local 3B
   stack with synthetic identities only (Keycloak in Docker, Session 2's fixtures), in a dedicated
   window.

## 3. Customer-facing behaviour to keep (acceptance)

- 401 `auth.unauthenticated` or `auth.session_revoked`: the session-expired screen, then back to
  the same page after sign-in.
- 401 `auth.step_up_required`: sign in again with `acr_values` and `max_age`, then retry with the
  same `Idempotency-Key`.
- 403 `auth.forbidden` and `policy.denied` with `reason`: the denial with its reason; never a
  silent failure.
- 412 `precondition.failed`: "changed by someone else", reload; no overwrite.
- 404 on invitations: the one generic state, the same for unknown, expired, withdrawn and used.
- Invitation 403 with `reason`: `invitation_account_mismatch` draws "Different account";
  `email_unverified` draws a new "verify your address first" state. A 429 shows when to try again
  from `Retry-After`.
- Sign-up: offered only when `self_registration` is true; its copy follows the provider's order
  (address, verification link, then password).
- 502 `dependency.unavailable`; 503 `service.unavailable`, `backend.unavailable`,
  `evidence.store_unavailable`: the error
  state with code and correlation ID, retry where `retryable`; never stale data, never 0.
- Entitlements: a missing measurement is shown as unknown or unavailable, never 0 or 0%.

## 4. Open items with Session 2

Answered on 2026-12-22 as Session 2's plan, binding once the 3B OpenAPI is committed (ledger
section 10, items 3, 8, 9 and 10):

1. Invitation token across sign-in: lookup sets a short-lived HttpOnly cookie with a sealed
   reference; `GET /api/v1/invitations/pending` after sign-in; `GET /api/v1/me/invitations`
   after a reload; accept and decline take `{}` or `{invitation_id}`. The page posts the token
   once and keeps nothing.
2. `auth/providers`: `sso` listed, false in Phase 3; one answer for sign-in and sign-up plus
   `self_registration` (done in the preview: missing or not `true` closes sign-up); outage 502
   `dependency.unavailable` (corrected from 503).
3. Token format: 43 URL-safe characters; the preview's 8 to 512 accepts it.
4. 404 parity on lookup, accept and decline, no token in any log and one rate-limit answer for
   valid and invalid tokens: written as 3B tests.
5. Auditors do not get `entitlement.read`; their billing pages draw not-permitted.
6. Pending cookie `__Host-af_invitation` (Lax, 60 minutes at most); lookup fields without an
   organization ID or slug; `Retry-After` on every 429; wrong account and unverified address are
   403 `auth.forbidden` with `reason` `invitation_account_mismatch` or `email_unverified`.

Still open:

1. The auditor's final action names (matrix file).
2. Everything the contract diff in section 2 finds once the OpenAPI is committed.

## 5. Holds

No live API, real identity provider, OAuth app, payment provider or customer data before Daniel
authorizes 3D-4. No PR, merge or deployment from this branch. `feat/3d-customer-web` is never
pushed; changes reach `publish/3d-customer-web` under A5.
