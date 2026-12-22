# Handoff: Forge Web, browser runs 1 and 2, fixes, and 3D-4 preparation

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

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
  (section 6); neither changes what is drawn.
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

Each test is counted once, under its cause; the rows add up to 98. An earlier version of this table
counted causes rather than tests (the brand link in 58 axe tests, contrast in 6), and two tests had
both, so its rows added up to 100. Counted from the run log: 62 axe tests failed, 56 on the brand link
only, 2 on the brand link and contrast (ch-88, r-51), 4 on contrast only. A test stops at its first
failed assertion, so a test counted under one cause can hide another; run 2 found three that way.

| Root cause | Tests | Kind | Status after run 2 |
|---|---|---|---|
| Brand link named "Home" but showing "AgentForge" (axe label-content-name-mismatch, WCAG 2.5.3) | 56 axe | Application defect | Fixed, `efbbe75`; passed |
| The brand link, and resolved diff comments at 80% opacity (subtle timestamp about 3.55:1 in dark) | 2 axe (ch-88, r-51) | Application defects (two) | Fixed, `efbbe75` and `c52a049`; passed |
| Accent badges and avatars in four Settings sections, dark theme only (Members, Organizations, Payment Methods, Sessions) | 4 axe | Application defect, measured in run 2 | See run 2 |
| Hydration mismatch on `/auth/select-organization` and `/auth/invitation/<token>` with sample data on | 2 | Application defect | Fixed, `52caaae`, with a unit test that fails on the old code; passed |
| Creating a team showed an unsaved-changes question for an already saved form; Escape then answered it | 1 (sample-data reset) | Application defect | Fixed, `a89a3c4`; passed, so the cause is confirmed |
| Tab left the Settings dialog after 20 presses (native modal) | 1 | Application defect (against the recorded design) | Fixed, `cbec2b2`; the Tab steps passed, and the test then found a focus-return defect (run 2) |
| Phone Settings shows one section with Back, no section list | 17 mobile | Outdated test (design recorded in `workspace-preview.md`) | Corrected, `5f6d496`; passed |
| localStorage also holds the sample-data switch (D22) | 1 (journey 6) | Outdated test | Corrected, `5f6d496`; the step passed, still exactly two non-sensitive keys; the journey then failed later (run 2) |
| Name patterns without the space Chromium puts before a hidden suffix; case-sensitive `navTo`; ambiguous locators; two races; preview controls behind the modal | 10 | Test errors (never matched the product) | Corrected, `5f6d496`; passed, journey 1 then failed later (run 2) |
| Skip link not focused by the first Tab | 1 | Not dev mode: a test race (run 2) | See run 2 |
| Unknown routes return 200, not 404 | 2 (desktop, mobile) | Application defect, confirmed on the production build | See run 2 |
| Usage expects "Unknown, not zero"; Northwind has no unknown metered value, only an unknown allowance shown as "Unknown" | 1 (journey 5) | Test, by Daniel's decision | See run 2 |
| Environment or resource | 0 | None | |

### Other checks on the fixes

- eslint: exit 0. vitest: 6 files, 111 of 111 (both runs before the dev server stopped).
- `pnpm typecheck` exited 2 while dev-server types existed in `.next/dev/types`; the source was
  clean. `68786f1` gives typecheck its own `tsconfig.typecheck.json`, so it exits 0 on its own.

## 3. Playwright run 2: the 98, on the production build

| Item | Value |
|---|---|
| Revision | `bf2ae46`, the server built from a clean tree |
| Target | `build:preview` then `start:preview` on 127.0.0.1:3201: production build |
| Scope | Only run 1's 98 failures (`--last-failed`), desktop and mobile, 1 worker |
| Time | 11:59:20 to about 12:02:40 UTC (3.2 min); build 11:57:03 to 11:57:18, peak 425 MB |
| Result | **83 passed, 15 failed, 0 skipped; exit 1** |
| Resources | No stop rule fired |
| Kept | Log, the 15 failure contexts and a SHA-256 list in Daniel's private review folder, outside Git |

`5f6d496` (publication `f403630`) is validated except journeys 5 and 6. `c0e3ead` (`7cc7898`) is
validated: it printed the colours below.

**HTTP status on the production build (curl):**

| Path | Status |
|---|---|
| `/auth/bogus`, `/account/bogus`, `/my-org/nope`, `/my-org/projects/a/b` | 404 |
| `/northwind/nope`, `/northwind/projects/a/b` | 200, a defect: the not-found title and noindex were sent, with the gate's wait state |
| `/no-such-org` | 200, by design: the in-app "Organization not found" state |

**The 15, each counted once:**

| Root cause | Tests | Kind | Status |
|---|---|---|---|
| Unknown paths of a sample organization answer 200: the organization gate renders its wait state on the server, so the page's `notFound()` never reaches the HTML | 2 (desktop, mobile) | Application defect | `062cf91`, a slot outside the gate answers 404 |
| The reveal highlight (1.6 s) tints the group behind accent badges and avatars: #a597ff on #424062, 3.95:1, 11 and 12 px; about 5.1:1 afterwards | 4 axe, dark | Application defect | `d6682e7`, a ring and halo without a fill |
| More tiles named by `aria-label` while their visible text also holds the description (axe 4.14, WCAG 2.5.3, 15 tiles) | 1 axe (More overlay) | Application defect, hidden by the brand link in run 1 | `065083c`, the link holds only the name |
| The More panel runs past the bottom of a 900 px window (288 to 1033 px from the rail, 220 to 965 px from the full sidebar) | 1 (collapsed-sidebar entries) | Application defect | `065083c`, the panel moves up to fit |
| Settings opened from the account menu returns focus to the main content, not the Account menu button | 2 (dialog accessibility; draft regression) | Application defect, hidden in run 1 | `8e4ee96`, focus goes back to the menu button |
| "Back to the workspace preview" links to `/`, outside the preview route group: the preview state remounts and a signed-out user is signed in again | 1 (journey 6) | Application defect, and the journey still expected `/northwind` (since `fa3036d`) | `b8ffa99`; expectations corrected in `d50ecec` |
| Chromium reports the two font preloads as unused on the sign-in screens | 1 (journey 1) | Application, probable cause the prefetch of `/` | `b8ffa99`; unverified |
| The speech stand-in hears its transcript once per page, and the dictation step used it | 1 axe (voice) | Test error | `d50ecec`, two tests on their own pages |
| The skip-link test pressed Tab before the workspace rendered; a scripted check showed the first Tab reaches the skip link | 1 | Test race | `d50ecec`, waits for the main heading |
| Journey 5 expects "Unknown, not zero" in Northwind | 1 | Test, by Daniel's decision: keep the Evidence retention allowance as "Unknown" with supporting text, correct the test, add a separate scenario with unknown measured usage that is never shown as zero, and keep zero, unknown, unavailable, unlimited, not configured and not included distinct | `c2e4d88` (application), `3caefb2` (tests and the journey). The journey was changed on Daniel's instruction, not adapted to pass. His words: "Retain the distinction between an unknown allowance and unknown measured consumption. Keep the existing Evidence retention allowance displayed as Unknown with accurate supporting text. Correct the test to reflect the actual allowance semantics. Add a separate synthetic usage scenario where the measured consumption is unknown, and verify that it is never rendered as zero. Maintain distinct semantics for zero, unknown, unavailable, unlimited, not configured and not included." |

Six distinct application defects if the font warnings share the Back link's cause, seven if they do
not (to be shown by the rerun); three test problems; one test changed by Daniel's Usage decision. The
regression tests are in `dc3f175`. None of the commits after `bf2ae46` has been linted, type-checked,
built or run yet.

While writing the Usage change, one more place treated an unknown value as zero: the plan change
counted unknown seats in use as 0, so a downgrade check could pass unseen. `c2e4d88` fixes it (no
fixture has unknown seats today, so no test failed).

## 3a. Run 3, and the new tests against the code before the fixes

Run 3, 2026-12-22, Session 4's window, revision `06496f5`, built from a clean tree. Checks one at a
time: eslint exit 0, typecheck exit 0, vitest exit 0 (7 files, 125 tests), `build:preview` exit 0,
`start:preview` on 127.0.0.1:3201. HTTP: `/` 307, `/auth/sign-in` 200, `/northwind/nope` and
`/northwind/projects/a/b` 404, `/my-org/nope`, `/auth/bogus` and `/account/bogus` 404,
`/northwind` 200.

Playwright, one worker, 22 tests named by pattern: run 2's 15, the regression tests in `dc3f175` and
the usage test in `3caefb2`. **20 passed, 0 failed, 2 skipped**, exit 0, 1.4 min. The two skipped
cases are the phone runs of the sidebar and rail tests, which skip below 1024 px by design (the
phone has the drawer, not the sidebar). Journeys 5 and 6 pass, so `5f6d496` is now validated in full.

The same five new browser tests were then run against a production build of `bf2ae46`, the revision
before the fixes, in a temporary detached worktree that was removed afterwards. **5 of 5 failed**,
each for the defect it guards: after sign-out, Back showed the signed-in workspace; the menu button
was not focused after an item was chosen; `/northwind/nope` returned 200; the More panel's bottom
was at 964.7 px in a 900 px window; "Unknown, not zero" was absent. `seatCheck` (`ef20dc7`) is
covered by its unit test (`9be57e8`) only.

Validated by these runs: `062cf91`, `8e4ee96`, `065083c`, `d6682e7`, `b8ffa99`, `dc3f175`,
`d50ecec`, `c2e4d88`, `3caefb2`, `ef20dc7`, `9be57e8`. The font preload warnings were not checked
separately; the full suite's console checks will show them. Results, with checksums, are in the
private review folder, outside the repository. The server was stopped and the port confirmed closed.

## 4. Next verification, in Session 1's schedule

1. Done in run 3 (section 3a).
2. The complete desktop and mobile suite on the corrected revision.
3. `build:integrated` with `test:isolation`, website checks, the private gallery (`GALLERY_ROOT`
   required on the publication branch).
4. Update the checklist statuses in `apps/web/docs/workspace-preview.md` from the real results.

## 5. 3D-4 preparation with Session 2 (DEC-1D-160 (6), (7); DEC-1D-161 (4))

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

**Route and action ledger.** `apps/web/docs/3d4-route-action-ledger.md` lists every page, sign-in
step, Settings category and data change, with the proposed endpoint, expected response, states
drawn and today's test. A contract check against 3A's OpenAPI (`6760995`) passes 23 expectations
and finds 5 error codes for 3B to add (`auth.step_up_required`, `auth.session_revoked`,
`auth.csrf_invalid`, `tenant.suspended`, `invitation.invalid`). Session 2 confirmed the session
model: the gateway is the backend-for-frontend with confidential OIDC clients and PKCE S256, the
browser holds only the HttpOnly cookie `__Host-af_session`, and `X-CSRF-Token` comes from
`GET /api/v1/auth/session`. apps/web holds no backend secret; at 3D-4 it needs only the gateway's
internal URL, server-side.

Light checks on `0ba276f` and `7180c53`: the role and workspace unit tests pass (27) and eslint is
clean on the changed files. The full typecheck, vitest and both builds wait for Session 4's next
window.

## 6. Commits since the restart handoff (oldest first)

| Commit | Kind | What |
|---|---|---|
| `efbbe75` | Fix | Brand link named "AgentForge home" |
| `52caaae` | Fix | Hydrating components render the server's starting state; unit test |
| `68786f1` | Tooling | typecheck without the dev server's route types |
| `c52a049` | Fix | Resolved review comments at full contrast |
| `a89a3c4` | Fix | New team opens without a spurious unsaved-changes question |
| `cbec2b2` | Fix | Tab stays inside Settings |
| `c0e3ead` | Tests | [validation pending] axe contrast failures print the measured colours |
| `5f6d496` | Tests | Outdated tests and test errors from run 1; validated by run 2 except journeys 5 and 6 |
| `bf2ae46` | Docs | This handoff, first version |
| `062cf91` | Fix | [validation pending] 404 for unknown paths of a sample organization |
| `8e4ee96` | Fix | [validation pending] Focus returns to the menu button when an item is chosen |
| `065083c` | Fix | [validation pending] More stays inside the window; tiles named by their visible text |
| `d6682e7` | Fix | [validation pending] Reveal highlight without a fill |
| `b8ffa99` | Fix | [validation pending] Signed out stays signed out on the way back to the workspace |
| `dc3f175` | Tests | [validation pending] Regression tests for run 2's application defects |
| `d50ecec` | Tests | [validation pending] Three tests corrected (voice, skip link, journey 6) |
| `3b2217d` | Docs | This handoff: run 1's counts by unique test, run 2 |
| `c2e4d88` | Fix | [validation pending] Usage keeps the six meanings apart; unknown seats are not zero |
| `3caefb2` | Tests | [validation pending] Usage unit and browser tests; journey 5 per Daniel's decision |
| `b8c34ef` | Docs | This handoff: the Usage commits |
| `ef20dc7` | Fix | `seatCheck` as a pure function |
| `9be57e8` | Tests | Its unit test: unknown seats unchecked, never zero |
| `06496f5` | Docs | Daniel's wording beside journey 5 |
| `4de6343` | Docs | Run 3 and the regression check against `bf2ae46` |
| `a88d79d` | Docs | `apps/web/.env.example`: build-mode and test variables, placeholders only; no secret belongs in apps/web |
| `90e9d87` | Fix | [validation pending] `build:integrated` sets `AF_WEB_INTEGRATED=1`, so the fixture guard always applies |
| `efafd6b` | Fix | [validation pending] The sample error state shows the 3A code `service.unavailable` |
| `0ba276f` | Fix | [validation pending] `src/lib/roles.ts`: the six 3B roles, display only; preview roles map onto them |
| `7180c53` | Tests | [validation pending] Role mapping unit tests with an isolated `auditor` fixture |
| `5effea7` | Docs | `apps/web/docs/3d4-route-action-ledger.md`, sent to Session 2 |
| `65e6834` | Docs | This handoff: the commits above |
| `efafd6b`…`dba3e7b` | | (see the ledger) partial window at `dba3e7b`: typecheck, vitest 131, `build:integrated`, `test:isolation` 3/3, bundle scan 0 hits, all exit 0; validates `90e9d87`, `efafd6b`, `0ba276f`, `7180c53` |
| `33f367e`, `ce1aefb` | Fix, Tests | [validation pending] One state for any unusable invitation link (DEC-1D-160 (4)); its browser test |
| `f1703ea`, `b64153f`, `e8015d4` | Data, Tests | Withdrawn sample invitation; unit tests: the four cases identical signed in and signed out (lint fix in `e8015d4`) |
| `e0eab9f`, `8363135`, `c4e6293` | Fix, Tests | [validation pending] Fragment invitation links: read once, removed, memory only, no referrer |
| `302c887`, `b440afc`, `dcb537e` | Fix, Tests | [validation pending] Sign-in methods from discovery; Continue with email (Daniel's instruction); tests for each scenario, cancel and failure |
| `dd61ab9`, `002fee1`, `49b8a08`, `ffca71b` | Fix, Tests | [validation pending] packages/ui: Dialog focus wrap; panel header actions and segmented controls wrap; unit and browser tests |
| this commit | Docs | This handoff and the ledger: the work above |

These are `feat/3d-customer-web` hashes; the publication branch has its own for the same changes.

## 7. Holds

- `feat/3d-customer-web` is never pushed (home paths in `b277755` and `ce32d4a`). New commits reach
  `publish/3d-customer-web` by replaying them under A5, explicit refspec, fast-forward only.
- No PR, merge, deployment or hosted CI. Heavy runs only in Session 1's windows, one Playwright
  worker.
