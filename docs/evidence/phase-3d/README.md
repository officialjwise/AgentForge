# Phase 3D-1 / 3D-2 evidence: customer web shell and fixture previews

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

**Status:** local evidence from one macOS session on branch `feat/3d-customer-web` (base `c3edd9b`). Nothing is pushed (DEC-1D-116). Every screen runs on synthetic data and is labelled "Isolated fixture preview". None of this is an integration test, and none of it claims visual acceptance: that belongs to Daniel.

## Environment

| Item | Value |
|---|---|
| Host | macOS, Apple M2, 8 GiB, local only |
| Node / pnpm | v22.23.5 / 10.28.0 |
| Next.js / React / TypeScript | 16.5.0 / 19.3.1 / 6.0.3 (strict) |
| Playwright / axe | 1.63.0 / @axe-core/playwright 4.14.1 (Chromium) |
| New dependencies | none beyond versions `apps/website` already pins; `packages/ui` gains dev-only React and Testing Library entries (lockfile importers only) |

## Commands and results

Run from the repository root of the worktree. Exit codes are those printed by the shell for each command.

| Check | Command | Exit | Result |
|---|---|---|---|
| UI typecheck | `pnpm --filter @agentforge/ui typecheck` | 0 | PASS |
| UI unit tests | `pnpm --filter @agentforge/ui test` | 0 | PASS, 72 tests (38 existing token tests plus 34 new workspace and primitive tests) |
| Web lint | `pnpm --filter @agentforge/web lint` | 0 | PASS |
| Web typecheck | `pnpm --filter @agentforge/web typecheck` | 0 | PASS |
| Web unit tests | `pnpm --filter @agentforge/web test` | 0 | PASS, 26 tests |
| Web production build | `pnpm --filter @agentforge/web build` | 0 | PASS, routes `/`, `/projects`, `/projects/new`, `/members`, `/settings`, `/organization/policy`, `/_not-found` |
| Web e2e (desktop and mobile projects) | `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3201 pnpm exec playwright test --project=desktop --project=mobile` against `next start --port 3201` | 0 | PASS, 93 passed, 0 failed, 0 flaky, 7 skipped (viewport-specific tests that do not apply to the project that skipped them) |
| Website lint | `pnpm --filter @agentforge/website lint` | 0 | PASS |
| Website typecheck | `pnpm --filter @agentforge/website typecheck` | 0 | PASS |
| Website unit tests | `pnpm --filter @agentforge/website test` | 0 | PASS, 45 tests |
| Website production build | `pnpm --filter @agentforge/website build` | 0 | PASS |
| Tokens unchanged | `git diff --stat -- packages/ui/src/tokens.css packages/ui/src/tokens.ts` | 0 | PASS, empty diff, so the website's tokens are unchanged |
| Website e2e | not run | | NOT RUN: `apps/website` was not edited; only its lint, typecheck, test and build were required and passed. Run its own `test:e2e` before merging if wanted |

The e2e run above is the third full run. The first two found real defects, all fixed and then re-verified: light-theme contrast on the fixture label, a missing `h1` on the loading and denial views, sort buttons and a breadcrumb link below the 24 px minimum target, a settings draft that went stale after hydration, and a horizontal overflow at 320 px.

## What the e2e suite covers

- **Navigation:** every route renders with one h1, the active item is marked, security headers and noindex, preview controls survive navigation, unknown route shows the not-found view.
- **Interactions:** projects search, filter, sort and pagination; new-project validation summary and live re-validation, pending state, duplicate-submit protection, unsaved-change warning and discard dialog; members role-change dialog with impact and invite validation; settings theme and density live preview, Save, Discard, Reset, persistence across reload, inherited, restricted and locked rows, simulated rejection.
- **Accessibility (axe, WCAG 2.2 A/AA tags):** every route in dark and light, and in empty, loading, error and denial states; dialogs and the mobile drawer open; 24 px minimum target size check on interactive controls; focus never lands on the inert page behind a modal.
- **Responsive:** layout mode follows the breakpoints (drawer below 768 px, icon rail 768 to 1023 px, expanded sidebar from 1024 px); no horizontal page overflow at the widths listed in `e2e/responsive.spec.ts`; long values truncate or wrap; the table region scrolls on its own. The 200 % zoom case is a gallery screenshot (CSS zoom), not an assertion.

## Viewports and themes tested

Asserted by e2e: the widths in `e2e/responsive.spec.ts`, plus 1440×900 (desktop project) and 390×844 (mobile project). Screenshot-only (gallery): 1024×768, 768×1024, 320×640, 1920×1080, 2560×1440 and a 200 % CSS-zoom case. dark (default) and light; comfortable and compact density; reduced motion on.

## Manual gaps

- No manual screen-reader pass (VoiceOver, NVDA or JAWS) and no manual keyboard-only walkthrough beyond the automated focus assertions.
- Chromium only. WebKit and Firefox were not run.
- Automated axe cannot judge reading order, label quality or whether the copy makes sense. Contrast was checked by axe and by unit tests on the token values, not by an independent tool.
- Real browser zoom to 400 % and Windows high-contrast mode were not exercised.
- No performance measurement was taken.
- Visual acceptance of the palette, density and layout is Daniel's decision.

## Private screenshot gallery

Screenshots are not committed. The gallery is generated by `pnpm --filter @agentforge/web exec playwright test --project=gallery` into a private folder on the Mac outside Git, with an `index.html` and a `manifest.json` that record the commit, the time, the viewport, the theme, the state and the data source of every shot. Its location is given in the handoff, not here.

## Known limitations

- Fixture role and state come from URL parameters. They are not authorization; the product server decides and returns 403.
- Personal preferences are kept in this browser's local storage. They are not synced and are not the settings service.
- Organization and platform setting rows are fixtures that follow the ADR-0018 fit recorded in ADR-0030; no 3A registry exists yet.
- The security headers use `script-src 'unsafe-inline'` until 3D-4 introduces nonces.
