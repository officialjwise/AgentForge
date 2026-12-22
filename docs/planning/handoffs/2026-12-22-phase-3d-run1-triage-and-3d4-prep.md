# Handoff: Forge Web, first browser run, fixes, and 3D-4 preparation

**Written for:** Session 1 (coordinator), Session 2 (3B identity) and a session resuming Session 4's
Forge Web work. **Date:** 2026-12-22. **Session:** 4 (Forge Web customer experience).

## 1. Visual acceptance (DEC-1D-161)

- Daniel inspected the dev server on 127.0.0.1:3100 between about 11:09 and 11:31 UTC and accepted
  the visual design of the preview within its demonstrated scope.
- **Reviewed revision:** `57831ac` on `feat/3d-customer-web` (clean working tree when the server
  started). On `publish/3d-customer-web` the same application code is at `89b72ff`; the branches
  differ only in the three publication-scrubbed files (README gallery line, `gallery-lib.ts`, the 3D-1
  handoff).
- After the run ended at 11:27 the dev server hot-reloaded the brand-link label and hydration fixes
  (section 4); neither changes what is drawn.
- Functional, accessibility, production-build and integration acceptance are still pending.
  Visual acceptance does not close the functional verification gate. Major visual redesign stops;
  later work keeps the approved direction.

## 2. Playwright run 1

| Item | Value |
|---|---|
| Revision | `57831ac`, clean |
| Target | `next dev` on 127.0.0.1:3100 through `PLAYWRIGHT_BASE_URL`: dev mode, not a production build (builds were held for memory) |
| Projects, workers | desktop and mobile, 1 worker |
| Time | 11:11:49 to 11:27:04 UTC (15.2 min) |
| Result | **262 passed, 98 failed, 3 skipped; exit 1** |
| Resources | No stop rule fired; swap writes peaked near 11,600 pages per 15 s, never 20,000 for a minute |
| Kept | Log, all 98 failure contexts and a SHA-256 list in Daniel's private review folder, outside Git |

### Classification of the 98 failures

| Root cause | Tests | Kind | Status |
|---|---|---|---|
| Brand link named "Home" but showing "AgentForge" (axe label-content-name-mismatch, WCAG 2.5.3) | 58 axe | Application defect | Fixed, `efbbe75` |
| Resolved diff comments at 80% opacity: subtle timestamp about 3.55:1 in dark | 2 axe (ch-88, r-51) | Application defect | Fixed, `c52a049` |
| Accent badges and avatars in four Settings sections, dark theme only (Members, Organizations, Payment Methods, Sessions) | 4 axe | Not yet determined | The tokens compute at 4.7 to 5.4:1 on the dialog surfaces, so the measured colours are needed; `c0e3ead` makes the failure print them |
| Hydration mismatch on `/auth/select-organization` and `/auth/invitation/<token>` with sample data on | 2 | Application defect | Fixed, `52caaae`, with a unit test that fails on the old code |
| Creating a team showed an unsaved-changes question for an already saved form; Escape then answered it | 1 (sample-data reset) | Application defect (probable cause) | Fixed, `a89a3c4`; to be confirmed in the rerun |
| Tab left the Settings dialog after 20 presses (native modal) | 1 | Application defect (against the recorded design) | Fixed, `cbec2b2`; to be confirmed |
| Phone Settings shows one section with Back, no section list | 17 mobile | Outdated test (design recorded in `workspace-preview.md`) | Corrected, `5f6d496` |
| localStorage also holds the sample-data switch (D22) | 1 (journey 6) | Outdated test | Corrected, `5f6d496`; still exactly two non-sensitive keys |
| Name patterns without the space Chromium puts before a hidden suffix; case-sensitive `navTo`; ambiguous locators; two races; preview controls behind the modal | 10 | Test errors (never matched the product) | Corrected, `5f6d496` |
| Skip link not first in the Tab order | 1 | Suspected dev mode (the Next.js dev-tools button is first) | Check on the production build |
| Unknown routes return 200, not 404 | 2 (desktop, mobile) | Suspected dev mode | Check on the production build: status and the not-found screen |
| Usage expects "Unknown, not zero"; Northwind has no unknown metered value, only an unknown allowance shown as "Unknown" | 1 (journey 5) | Open: test or product wording | Unchanged; needs a decision |
| Environment or resource | 0 | None | |

### Other checks on the fixes

- eslint: exit 0. vitest: 6 files, 111 of 111 (both runs before the dev server stopped).
- `pnpm typecheck` exited 2 while dev-server types existed in `.next/dev/types`; the source was
  clean. `68786f1` gives typecheck its own `tsconfig.typecheck.json`, so it exits 0 on its own.

## 3. Next verification, in Session 1's schedule

1. Production build (`build:preview`), `start:preview` on 127.0.0.1, then the 98 failed tests with
   one worker. Answers the 404 and skip-link questions and gives the contrast measurements.
2. The complete desktop and mobile suite on the corrected revision.
3. `build:integrated` with `test:isolation`, website checks, the private gallery (`GALLERY_ROOT`
   required on the publication branch).
4. Update the checklist statuses in `apps/web/docs/workspace-preview.md` from the real results.

## 4. 3D-4 preparation with Session 2 (DEC-1D-160 (6), (7); DEC-1D-161 (4))

**Ownership.** 3B builds the reusable browser-session module (cookies, CSRF, renewal, logout and
logout everywhere, active sessions, step-up, organization switching, recovery and e-mail
verification, the GitHub and Google boundaries) and the customer instance. 3D-4 integrates it.
apps/web builds no session handling of its own.

**Contract the frontend expects (exact paths and codes come from 3B's contract):**

- Session endpoints through a same-origin `/api/*` proxy from apps/web.
- Unsafe requests carry `X-CSRF-Token`.
- `401 auth.step_up_required` leads to a fresh sign-in with `acr_values` and `max_age`.
- No token, session identifier, CSRF secret, PKCE verifier, state or nonce in any JavaScript-readable
  storage (localStorage, sessionStorage, IndexedDB, readable cookies).
- Non-sensitive preferences may stay in localStorage, with no tenant data, identifiers or personal
  data, and never as an authorization input. Today that is `af-web-prefs` (theme, density, sidebar,
  rows per page) and `af-web-preview-sample` ("on" only). The sample switch goes away or becomes
  inert when the real data path is wired.

**Places that assumed apps/web owned sessions, to change in 3D-4:**

1. ADR-0030 "Finalize in": "BFF integration, CSP nonces, session handling" becomes "consume the 3B
   session through the same-origin proxy"; CSP nonces stay in 3D-4.
2. The 3D-1 handoff describes 3D-4 as "BFF sign-in, organization selection…": sign-in, organization
   switching and step-up move to 3B; 3D-4 keeps the screens and calls the proxy.
3. Checklist rows 35 (Sessions), 36 (Organizations) and 37 (Sign out, "BFF session (11A)") move to
   the 3B web-session module.

Session 2 agreed with these adjustments.

**Roles.** Map the fixture roles to the 3B catalogue and add an auditor fixture (Daniel approved):

| Fixture today | 3B catalogue |
|---|---|
| `owner` | `org_owner` |
| `admin` | `org_admin` |
| `security` | `security_admin` |
| `billing` | `billing_admin` |
| (none) | `auditor`, new fixture |
| `member` | `member` |

**Kept as approved:** GitHub and Google as the only two social sign-in options, labelled as
simulated until 3B connects them; on-device dictation and Talk to AgentForge with scripted replies.

**ADR numbers.** ADR-0030 and ADR-0039 belong to 3D (coordination commit `d4e2956`); ADR-0039 keeps
its number, so "provisional" in earlier notes no longer applies.

## 5. Commits since the restart handoff (oldest first)

| Commit | Kind | What |
|---|---|---|
| `efbbe75` | Fix | Brand link named "AgentForge home" |
| `52caaae` | Fix | Hydrating components render the server's starting state; unit test |
| `68786f1` | Tooling | typecheck without the dev server's route types |
| `c52a049` | Fix | Resolved review comments at full contrast |
| `a89a3c4` | Fix | New team opens without a spurious unsaved-changes question |
| `cbec2b2` | Fix | Tab stays inside Settings |
| `c0e3ead` | Tests | [validation pending] axe contrast failures print the measured colours |
| `5f6d496` | Tests | [validation pending] Outdated tests and test errors from run 1 |
| this commit | Docs | This handoff |

## 6. Holds

- `feat/3d-customer-web` is never pushed (home paths in `b277755` and `ce32d4a`). New commits reach
  `publish/3d-customer-web` by replaying them under A5, explicit refspec, fast-forward only.
- No PR, merge, deployment or hosted CI. Heavy runs only in Session 1's windows, one Playwright
  worker.
