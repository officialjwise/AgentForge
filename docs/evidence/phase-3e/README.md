# Phase 3E-1 / 3E-2 / 3E-3 (preview) evidence: staff console shell and fixture previews

**Revisions:** the commit IDs in this record name the published commits. Each was rebuilt one for one from a local working commit with the same content, apart from private paths and the removed price fields (A6). The checks recorded here ran on those local commits before the rebuild, except where a row says it ran on the publication candidate itself.

**Status:** local evidence from one macOS session. The sections up to the chart fix window were recorded on the local branch `feat/3e-staff-console` (base `439c2b2`); their commit IDs are given as the matching commits of this publication branch, `publish/3e-staff-console`, rebuilt one for one onto `main` `6c66cd3`. The publication candidate is verified in the section "Publication candidate". Every screen runs on synthetic data and simulated decisions and is labelled "Isolated fixture preview". None of this is an integration test or evidence of server enforcement. 3E-4 proves that through 3C's API. Visual acceptance is Daniel's.

## Environment

| Item | Value |
|---|---|
| Host | macOS, Apple M2, 8 GiB, local only |
| Node / pnpm | v22.23.5 / 10.28.0 |
| Next.js / React / TypeScript | 16.5.0 (Turbopack) / 19.3.1 / 6.0.3 (strict) |
| Vitest / Playwright / axe | 5.1.2 (jsdom) / 1.63.0 (Chromium) / @axe-core/playwright 4.14.1 |
| New dependencies | none: `apps/admin` declares only versions the workspace already pins; the lockfile gains the `apps/admin` importer and nothing else |

## Commands and results

Run from `apps/admin` in the worktree unless stated. Exit codes are the shell's, for each command.

| Check | Command | Exit | Result |
|---|---|---|---|
| Lint | `pnpm lint` | 0 | PASS |
| Typecheck | `pnpm exec tsc --noEmit` | 0 | PASS (includes the e2e specs) |
| Format | `{ git ls-files apps/admin; git ls-files --others --exclude-standard apps/admin; } \| xargs npx prettier --check --ignore-unknown` from the root | 0 | PASS, "All matched files use Prettier code style!". The root `pnpm format:check` also scans the untracked build directories `apps/admin/.next-dev`, `.next-preview` and `.next-integrated`, which the root `.prettierignore` does not list yet (reported to the coordinator) |
| Unit tests | `pnpm exec vitest run --maxWorkers=1` | 0 | PASS, 6 files, 115 tests: matrix 59, decisions 24, store journeys 14, isolation 9, configuration 6, charts 3 |
| Fixture-literal mutation check | the old literals put back into `src/components/auth/AuthFlow.tsx`, isolation tests run, file restored | 1, then 0 | PASS: "writes no value of the synthetic dataset into code outside src/preview" failed naming both literals, and passed after the restore |
| Matrix mutation check | row 3's Owner cell changed to `X` in `src/domain/matrix.ts`, tests run, file restored with `git checkout` | 1, then 0 | PASS: the matrix test failed on "row 3 matches the document cell by cell", and passed again after the restore |

The rows below ran on 2026-12-22 in the window the coordinating session allocated (DEC-1D-161, recorded in coordination records not yet published), at `88ca201` unless stated, one step at a time. Raw logs and measurements are kept in the private review folder outside Git.

| Check | Command | Exit | Result |
|---|---|---|---|
| Lint | `pnpm --filter @agentforge/admin lint` from the root | 0 | PASS |
| Typecheck | `pnpm --filter @agentforge/admin typecheck` (`next typegen && tsc --noEmit`) | 0 | PASS |
| Unit tests | `pnpm --filter @agentforge/admin test -- --maxWorkers=1` | 0 | PASS, 8 files, 130 tests: the 115 above, pricing 3 (`d23a64f`), CSP and proxy 12 |
| Preview build, baseline | `pnpm --filter @agentforge/admin build:preview` at `9000dc6` (before the nonce change), clean output directory, under `/usr/bin/time -l` | 0 | PASS. 11.99 s, maximum resident set 564 MB. 18 routes static or prerendered, 5 dynamic |
| Preview build | the same at `88ca201` | 0 | PASS. 10.85 s, maximum resident set 590 MB. All 22 routes dynamic, plus the proxy |
| Preview e2e (desktop and mobile) | `pnpm --filter @agentforge/admin test:e2e` (serves `.next-preview` on 3301) | 1 | FAIL: 67 passed, 84 failed, 2 skipped. The first run of these specs. None of the failures comes from the nonce change (control below) |
| Control: the same e2e on the baseline build | the identical specs against the `9000dc6` build, swapped into `.next-preview` | 1 | 62 passed, 89 failed, 2 skipped: the same 84 failures, plus 5 of the 6 CSP tests, which fail without a nonce as designed. No test fails at `88ca201` alone |
| Integrated build | `pnpm --filter @agentforge/admin build` under `/usr/bin/time -l` | 0 | PASS. 10.96 s, maximum resident set 610 MB. All routes dynamic |
| Integrated e2e | `pnpm --filter @agentforge/admin test:integrated` (serves `.next-integrated` on 3302) | 0 | PASS, 34 of 34: no synthetic value in the bundle (and the cross-check that the values exist in the preview bundle), the unavailable state and no preview controls on every route, and the CSP spec |
| Private gallery | `pnpm --filter @agentforge/admin gallery` with `AF_ADMIN_GALLERY_DIR` and `AF_ADMIN_GALLERY_BEFORE` | 0 | PASS: 75 screenshots after, 16 before-and-after pairs, in the private folder |

### Fix window, 2026-12-22 (from 12:37Z)

The 84 failures were fixed in `apps/admin` alone, with no change to `packages/ui`, and the suites were rerun one step at a time. Each run's revision and counts:

| Run | Revision | Command | Exit | Result |
|---|---|---|---|---|
| Fix run 1 | `bc38b22` | `test:e2e` after `build:preview` | 1 | 75 passed, 79 failed, 2 skipped |
| Fix run 2 | `9d03201` | the same | 1 | 149 passed, 5 failed, 2 skipped |
| Fix run 3 | `2d0738e` | the same | 1 | 152 passed, 2 failed, 2 skipped (overflow at 320 px) |
| Responsive reruns | `e2423f5` and the working tree before `165dfdf` | `playwright test e2e/responsive.spec.ts` | 1, 1, 1, 0 | the last run: 14 of 14 |
| Final preview | `165dfdf` | `build:preview`, then `test:e2e` | 0, 0 | 166 passed, 0 failed, 2 skipped (by design: the drawer test on desktop, the sidebar-rail test on mobile) |
| Final integrated | `165dfdf` | `build` (5.18 s, 479 MB), then `test:integrated` | 0, 0 | 37 of 37: isolation, the unavailable state, and the CSP spec with three new tests (a spoofed inbound policy or nonce is ignored; the not-found page and a client navigation run under the policy; a redirect is not cached and its target has a fresh nonce) |
| Unit tests | `165dfdf` | `vitest run --maxWorkers=1` | 0 | 138 of 138 in 10 files (adds the modal focus wrap and the staff action inventory checks) |
| Gallery | `165dfdf` | `gallery` | 0 | 75 screenshots, private |

Temporary diagnostic specs were run against the preview build to locate two of the defects. They were never committed and were deleted.

What was wrong, and what changed:
- **Menus:** a fixed popover closed on any scroll, and opening one near the bottom of the window scrolled the page, so menu items vanished mid-click. Now:
  - focus no longer scrolls the page;
  - a panel with no room below opens above its button;
  - the panel follows the button on scroll, and closes only when the button leaves the view.
- **Outcomes lost:** a configuration change and an approval decision unmounted or remounted their own confirmation dialog, which hid the outcome or reset the dialog to step 1. The dialogs now stay in place.
- **Focus:**
  - Chromium lets Tab leave a native modal dialog. A focus wrap mounted by the shell keeps focus inside the topmost modal, the shared `Dialog` included.
  - The search field's focus ring is now full strength.
- **Label in name (WCAG 2.5.3):** popover triggers, the brand link and the search button had an `aria-label` that left out their visible words. Their names now include the visible text.
- **Contrast:** upcoming rollout stages were dimmed below AA. A dashed border marks them instead.
- **Narrow pages:** at 320 px three things widened the page:
  - visually hidden labels positioned outside a table's scroller;
  - the shared panel header's unshrinkable actions;
  - the shared segmented control.
  The scrollers now contain their positioned children, and console-scoped rules wrap the shared controls.
- **Specs:**
  - the mobile project now sets `isMobile`, so its existing desktop-only and drawer-only skips apply;
  - break-glass's reason field is found by its real label;
  - hidden breadcrumbs are included in lookups;
  - failures report the offending elements.

Two shared-primitive gaps were reported to the coordinator for Session 4, and the console's workarounds stay until they are resolved:
- the `Dialog`'s focus trapping;
- the `PanelHeader` actions wrapper and `.af-segmented` wrapping.

### Bundle scan of the `165dfdf` builds

`node scripts/scan-bundles.mjs` reads the build output only. It mirrors the customer web's pattern names. Exit code 1, 23 hits, all in the integrated build's preview patterns.

- **Secret patterns, 0 hits in all four outputs.** The patterns are `client_secret`, `private_key`, `bearer_literal`, `jwt_literal`, `oidc_library`, `home_path`, `next_public` other than the mode name, and `token_storage`. The outputs:

  | Output | Files |
  |---|---|
  | preview client | 39 |
  | preview server | 523 |
  | integrated client | 37 |
  | integrated server | 523 |
- **Synthetic data, 0 hits in the integrated build:** identifiers, organization names and test-currency amounts. The cross-check found them in the preview build, so the check can fail.
- **Finding:** the integrated build still carried the preview's own interface as code that never renders. That is the persona selector and the "Isolated fixture preview", "Preview tools" and "Synthetic preview data" text: 3 client files and 5 server files. The integrated e2e passed because nothing rendered it.
  - The statement that the persona selector is absent from the integrated bundle (ADR-0036 section 2, `src/preview/runtime.ts`) is therefore **not verified for the `165dfdf` integrated build**.
  - `64553dd` moves that interface into `src/preview/ui.tsx`, behind the runtime alias.
  - The integrated e2e and the scan check the rebuilt output in the next coordinated window.

### Isolation window, 2026-12-22 13:47 to 13:55Z, at `289f0fd`

| Check | Command | Exit | Result |
|---|---|---|---|
| Integrated build | `pnpm --filter @agentforge/admin build` | 0 | 9.00 s, 466 MB |
| Bundle scan | `node scripts/scan-bundles.mjs` | 1 | integrated client: 14 files, 0 hits on every pattern. Integrated server: 421 files, 0 secret hits, 3 preview-pattern hits, all in server source maps (embedded source text, not executable and not sent to browsers): a Next.js framework comment ("Simulate a RegExp match", a false positive, 2 files) and the default label of `packages/ui`'s `FixtureLabel`, which the console never uses (1 file). Preview client 39 files and server 523 files: 0 secret hits |
| Integrated e2e | `pnpm --filter @agentforge/admin test:integrated` | 0 | 37 of 37 |
| Preview build | `pnpm --filter @agentforge/admin build:preview` | 0 | 13.14 s, 484 MB |
| Preview e2e | `pnpm --filter @agentforge/admin test:e2e` | 0 | 166 passed, 0 failed, 2 skipped by design |
| Gallery | `pnpm --filter @agentforge/admin gallery`, then a private screenshot comparison with the `165dfdf` run | 0 | 75 screenshots. 69 byte-identical to `165dfdf`; 6 differ, all in chart areas |

- **Before this window:** an earlier scan in the same window, at `7876a5c`, still found the preview console's "Simulated refusal" view in the integrated client. `289f0fd` moves it behind `@/screens`.
- **The statement now holds:** the integrated build carries no preview material of the console's own (ADR-0036 section 2).
- **It is still not a working console:** the integrated build is a temporary integration boundary, not a working administration console (`apps/admin/docs/3e-4-integration-inventory.md`).

**Known intermittent defect: chart bars offset (resolved at `6318e10`, see the chart fix window).** The column charts sometimes draw their bars offset from their category labels and grid lines, although all three use the same measured width.
- Seen in the `88ca201` and `289f0fd` galleries. It predates the fix work. This entry first said `165dfdf` was aligned. Comparing it with the fixed runs later showed offsets there too, in 11 chart screenshots, so all three galleries before the fix captured the defect in some charts.
- Its cause is not yet diagnosed; that needs a browser window.
- The six differing screenshots are this defect, not a change in the preview's design.

### Chart fix window, 2026-12-22 14:57 to 15:03Z, at `6318e10`

**Root cause of the chart offset:**
- The reduced-motion rules set `transition-duration: 0.01ms` on every element. `transition-property` defaults to `all`, so every animatable property transitioned.
- In Chrome that includes SVG geometry: a rect's `x` and `width`, and a path's `d`. It does not include a text's `x` or a line's `x1`/`x2`.
- After a chart re-rendered at its measured width, its bars and lines were therefore a frame behind their labels and grid, and a screenshot could catch that frame.
- A diagnostic at `289f0fd` (14:24Z, temporary spec, not committed) confirmed it: a bar's `x` attribute was already final while its position on screen still moved, and its computed transition was `1e-05s`.

**Fix:** reduced motion now sets `transition: none`. Nothing relies on `transitionend`. No screenshot tolerance, mask or delay was changed.

| Check | Exit | Result |
|---|---|---|
| `build:preview` | 0 | |
| `playwright test e2e/accessibility.spec.ts` (desktop and mobile, 1 worker) | 0 | 86 of 86, including the new test that no chart mark transitions under reduced motion and that a resize starts none |
| Gallery, three consecutive runs | 0, 0, 0 | 75 screenshots each. Run 1 against run 2: 75 of 75 byte-identical. Run 2 against run 3: 75 of 75 byte-identical. Against `165dfdf`: 64 identical and 11 differing chart areas, where `165dfdf` shows the offset (inspected on the owner and infrastructure dashboards) and run 3 is aligned |
| `build` (integrated), then the bundle scan | 0, 1 | client output 0 hits; server output the same 3 source-map-only hits as at `289f0fd` |
| `test:integrated` | 0 | 38 of 38, including the new test that no `.map` file is in the client output and that every guessable path to a server source map returns 404 |

The earlier entry "known intermittent defect: chart bars offset" is resolved by this fix.

**Server source maps:** the server keeps 120 source maps for its own stack traces. `productionBrowserSourceMaps` is false, so no map is in the client output. The integrated test above shows none is served. The 3 remaining scan hits are embedded source text in those unserved maps:
- a Next.js framework comment;
- `packages/ui`'s `FixtureLabel` default label, which the console never uses.

**Skipped tests:** the two skips in the preview e2e are by design and still justified. The navigation drawer exists only below the desktop breakpoint, so its test is skipped on desktop. The sidebar's icon rail exists only at tablet width and above, so its test is skipped on mobile.

### CSP nonce (DEC-1D-161, ADR-0036 section 8)

- In both builds, `e2e/csp.spec.ts` passed 6 of 6:
  - every script in the document carries the response's nonce;
  - two requests get two different nonces;
  - `script-src` has no `'unsafe-inline'` or `'unsafe-eval'`;
  - `Cache-Control` is `private, no-store`;
  - the other security headers are unchanged;
  - framework scripts, hydration and the theme script run with no policy violation.
- The controlled local fixture injected four cases into a served document, and all four were blocked in both builds: an inline script, a script with a wrong nonce, an external script without a nonce, and an inline event handler.
- On the baseline build the same spec fails, which shows it can fail.
- The other preview e2e specs run under the enforced policy, and the integrated route checks fail on any console error.

Measured cost of dynamic rendering. Both builds were served with `next start` on 3301 with the preview variables, after one warm-up request. The measurement was `node scripts/measure-render.mjs http://127.0.0.1:3301 50`: one copy of the script for both runs, 5 warm-up and 50 sequential requests per route. Times are in milliseconds:

| Route | Status | Bytes before → after | Headers p50 / p95, before | after | Full body p50 / p95, before | after |
|---|---|---|---|---|---|---|
| `/` | 200 | 11963 → 12443 | 1.24 / 2.90 | 3.99 / 7.37 | 1.49 / 3.26 | 4.57 / 7.94 |
| `/configuration` | 200 | 11999 → 12375 | 1.22 / 1.52 | 3.59 / 5.00 | 1.45 / 2.04 | 4.02 / 6.16 |
| `/approvals` | 200 | 11988 → 12364 | 1.16 / 1.77 | 3.34 / 4.82 | 1.38 / 2.42 | 3.72 / 5.20 |
| `/audit` | 200 | 12226 → 12649 | 1.03 / 1.32 | 3.16 / 4.44 | 1.20 / 1.59 | 3.58 / 4.83 |
| `/auth/sign-in` | 200 | 17840 → 18100 | 1.17 / 1.45 | 3.75 / 5.00 | 1.38 / 1.76 | 4.29 / 5.43 |
| `/no-such-route` | 404 | 10035 → 10500 | 0.99 / 1.57 | 2.94 / 4.09 | 1.20 / 2.20 | 3.30 / 4.41 |

Server resident memory (`ps -o rss=`) before and after those 300 requests: 88 MB and 107 MB at `9000dc6`, 125 MB and 184 MB at `88ca201`. Each document is rendered per request instead of served prerendered, about 2.5 to 3 times slower and a few hundred bytes larger, with more server memory. On one local machine these are single-digit milliseconds. These are local measurements on an 8 GiB Mac with other sessions idle, not a load test or a production figure.

### Preview e2e failures, recorded as they happened

All 84 also fail on the baseline build, so they predate the nonce change. They are defects in the console or in the specs, found by their first run, and are not fixed yet:
- axe: `label-content-name-mismatch` on 72 route and persona checks (1 to 4 elements each), where a control's accessible name does not contain its visible text; `color-contrast` on 4 (3 elements each);
- focus: the focus-indicator walk (tab stop 10), and focus containment in the confirmation dialog, on desktop and mobile;
- journeys: 4 desktop journeys whose row-action menu item detaches from the page during the click; the configuration journey's "Done (simulated)" never appears;
- layout: a 4 px horizontal overflow on `/approvals` at 320 px, on desktop and mobile;
- mobile: the sidebar collapse and the breadcrumbs.

Defects found and fixed during this session's checks, all of the same kind: a fixture value written into code that the integrated build compiles, even though it never renders there.
- The step-up walkthrough named a synthetic approval and organization. Found by the new isolation test from source, before a build; fixed in `4a736ce`.
- The infrastructure screen named a synthetic pool, and the dashboards wrote the test currency code. Found when the list became derived from the whole dataset; fixed in `3a78959`.

DEC-1D-140 (recorded in coordination records not yet published) allows synthetic data in the isolated preview only. It does not relax the integrated or production isolation checks.

Ad hoc screenshot passes against the development server (port 3300) were taken during the redesign and inspected. They are review aids, not test evidence, and are kept outside Git.

### Publication candidate, 2026-12-22 17:56 to 18:12Z, at `bf23dd3`

The branch is `publish/3e-staff-console`. It has the 54 local commits rebuilt one for one onto `main` `6c66cd3` (the merge of 3D, post-merge run 16 of 16 green), then the reconciliation commit `6585e97` and `bf23dd3`, which adopts Session 4's shared fixes. Every check below ran on `bf23dd3`. The commit that adds this section changes only `CHANGELOG.md`, `docs/adr/README.md` and this file, which no check reads. Local macOS, Chromium only.

**Shared fixes, Daniel's condition 2.** Session 4's `packages/ui` fixes are on `main` (`3ece60c`, `fbe62dd`, `c6cef2a`, `dc98ba1`, `de7d0fc`).
- The console's `.af-segmented` and `.af-panel-header > *` rules are removed; `main`'s rules cover both, and every responsive overflow check passes without them.
- `useModalFocusWrap` now skips the shared `Dialog` (`.af-dialog`), which wraps Tab itself. The hook stays for the console's own native dialogs: the navigation drawer, the command palette and Settings.
- The confirmation dialog test asserts that it is the shared `Dialog`. Its ten Tab presses pass the last control, where Chromium would otherwise send focus to its own interface. It also checks that Tab and Shift+Tab from the page body land inside the dialog.

**Lockfile.** Regenerated on `6c66cd3` with `pnpm install --lockfile-only` (pnpm 10.28.0). A second run is byte-identical. The diff adds the `apps/admin` importer. Regenerating the lockfile with a third Next.js importer collapsed the website's eslint-config-next peer variant onto the shared one; no package version changed.
- Packages are unchanged. Snapshots are reshuffled peer variants of eslint-plugin-import, eslint-module-utils and eslint-import-resolver-typescript.
- The overrides are unchanged, and the `apps/web` importer is byte-identical.
- The private rebuild check therefore reports its lockfile rule as failed (41 changed lines outside the admin importer). The coordinator accepted this as pnpm's canonical output.

| Check | Exit | Result |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0 | lockfile unchanged |
| `pnpm format:check` (repository-wide, console build folders present) | 0 | |
| Console lint, typecheck | 0, 0 | |
| Console unit tests (`vitest run --maxWorkers=2`) | 0 | 151 of 151 in 12 files, including pricing, CSP, focus wrap, isolation and the inventory checks |
| `build:preview` | 0 | 7.6 s, 556 MB peak |
| Preview e2e (desktop and mobile, 1 worker) | 0 | 168 passed, 0 failed, 2 skipped by design |
| Gallery against the chart-fix run 3 | 0 | 75 screenshots: 74 byte-identical; `home-release.png` differs in 2 pixels at chip edges, visually identical |
| `build` (integrated), then the bundle scan | 0, 1 | client output 0 hits; server output the same 3 source-map-only hits as before |
| `test:integrated` (1 worker) | 0 | 38 of 38, including the CSP nonce tests and the source-map 404 test |
| Website lint, typecheck, unit tests, build | 0, 0, 0, 0 | 45 of 45; its built output (301 files, build ID normalised) is identical to a build on `main` `6c66cd3`, so its Playwright suite was not rerun |
| `apps/web` lint | 0 | 2 warnings in 3D's `SettingsDialog.tsx` |
| Licence policy (`check-licenses.mjs --pnpm`) | 0 | 635 allowed, 24 approved exceptions; checker tests 16 of 16 |
| gitleaks over `6c66cd3..bf23dd3` | 0 | no leaks |
| `pnpm audit --audit-level high` | 0 | no known vulnerabilities |

Ports 3300 to 3302 were closed afterwards, and no server or browser was left running.

## What the suites cover

**Unit (run):**
- **Matrix:** parses section 6 of `docs/security/platform-administration.md` and compares all 52 rows with the transcription, cell by cell. Also covers verb parsing, ceremony participation, class D rows, signing keys (rotation only) and the Auditor holding no mutating verb.
- **Decisions:** initiation by class (A, routine, B, C, B-or-C, consent, D), inactive principals, approval with self-approval refused, the class C refusal without an independent approver, the class B cooling-off hold in single-operator mode, incompatible grants (Auditor exclusive; Finance and Super), minimum reason, and panel visibility checked against raw matrix cells.
- **Configuration:** open owner decisions have no value; secrets and their references are never displayed; validation; tightening versus broadening rows.
- **Store journeys:** dual-control proposal and approval, single-operator hold, refused attempts audited, break-glass (refused in single-operator mode, blocked without OD-19 after approval, refused for roles without the verb), the consent flow, the append-only audit sequence, class D refused for every role.
- **Isolation:** none of the 114 distinctive values of the synthetic dataset (derived by `tests/fixture-values.ts`) appears in source outside `src/preview`; screens import only `@/preview/runtime`; the domain layer imports no preview code; the integrated alias exists; the stub has only type imports and exports exactly the runtime's names; the root guards exist; the persona selector exists only in the shell, which only the guarded root imports.

**Playwright (committed in `f212c42`, not yet run):**
- **Roles:** for each of the nine roles, the dashboard title; navigation equal to the visible panels; direct URLs to hidden panels refused and audited.
- **Journeys:** dual control, refused suspension, a class A cordon that requires a reason, class C refused in single-operator mode, break-glass blocked, consent, signing keys.
- **Configuration:** an audited change with history and rollback, a refused unauthorized change, protected controls without a switch, a secret never shown, an open-decision key that cannot be set.
- **Walkthroughs:** no credential input or form action; no registration route.
- **Navigation:** skip link, palette, settings dialog, theme and sidebar persistence, mobile drawer, breadcrumbs, tabs, security headers.
- **Accessibility:** axe with the WCAG 2.0, 2.1 and 2.2 A/AA tags on 18 page and persona pairs in dark and light plus the authentication pages; focus indicators, dialog focus trap, reduced motion.
- **Responsive:** no document overflow at 320, 390, 768, 1024, 1280, 1440 and 1920 px.
- **Integrated:** none of the 114 values derived from the synthetic dataset (`tests/fixture-values.ts`: names, identifiers, titles and amounts) in the integrated build's client or server output, failing closed if the build is missing, and cross-checked as present in the preview build; every route shows the unavailable state with no preview tools, no fixture labels or values and no preview storage.

## Manual gaps

- No manual screen-reader pass and no manual keyboard-only walkthrough beyond the automated focus checks.
- Chromium only.
- Automated axe cannot judge reading order, label quality or copy.
- No performance measurement.

## Private screenshot gallery

Not committed. `pnpm gallery` writes PNGs, a `manifest.json` (origin, commit, route, persona, viewport, theme, state) and an `index.html` with before-and-after pairs to a private folder outside Git, named in the handoff.

## Known limitations

- The persona selector and `?state=` are preview controls, not authorization.
- Preview state is kept in this browser's local storage and resets from the fixture snapshot.
- Scripts run only with a per-request CSP nonce (DEC-1D-161, ADR-0036 section 8); styles keep `'unsafe-inline'`. Its checks and the measured cost of dynamic rendering are recorded with this session's verification window.
- OD-17, OD-18, OD-19 and OD-21 have no value; the affected flows are held or refused.
