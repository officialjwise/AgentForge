# Phase 3E-1 / 3E-2 / 3E-3 (preview) evidence: staff console shell and fixture previews

**Status:** local evidence from one macOS session on branch `feat/3e-staff-console` (base `ce32d4a`). Nothing is pushed (DEC-1D-116). Every screen runs on synthetic data and simulated decisions and is labelled "Isolated fixture preview". None of this is an integration test or evidence of server enforcement. 3E-4 proves that through 3C's API. Visual acceptance is Daniel's.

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
| Preview build | `pnpm build:preview` | | NOT RUN: held by the coordinating session for the DEC-1D-136 lab window (8 GiB Mac) |
| Preview e2e (desktop and mobile) | `pnpm test:e2e` (serves `.next-preview` on 3301) | | NOT RUN: same hold |
| Integrated build | `pnpm build` | | NOT RUN: same hold |
| Integrated isolation e2e | `pnpm test:integrated` (serves `.next-integrated` on 3302) | | NOT RUN: same hold |
| Private gallery | `pnpm gallery` with `AF_ADMIN_GALLERY_DIR` | | NOT RUN: same hold |

Defect found and fixed during this session's checks: the step-up walkthrough named a synthetic approval and organization as literals. The component is compiled into the integrated build, so they would have reached its bundle. The new isolation test found this from source, before a build; fixed in `dfc21a7`.

Ad hoc screenshot passes against the development server (port 3300) were taken during the redesign and inspected. They are review aids, not test evidence, and are kept outside Git.

## What the suites cover

**Unit (run):**
- **Matrix:** parses section 6 of `docs/security/platform-administration.md` and compares all 52 rows with the transcription, cell by cell. Also covers verb parsing, ceremony participation, class D rows, signing keys (rotation only) and the Auditor holding no mutating verb.
- **Decisions:** initiation by class (A, routine, B, C, B-or-C, consent, D), inactive principals, approval with self-approval refused, the class C refusal without an independent approver, the class B cooling-off hold in single-operator mode, incompatible grants (Auditor exclusive; Finance and Super), minimum reason, and panel visibility checked against raw matrix cells.
- **Configuration:** open owner decisions have no value; secrets and their references are never displayed; validation; tightening versus broadening rows.
- **Store journeys:** dual-control proposal and approval, single-operator hold, refused attempts audited, break-glass (refused in single-operator mode, blocked without OD-19 after approval, refused for roles without the verb), the consent flow, the append-only audit sequence, class D refused for every role.
- **Isolation:** no value of the synthetic dataset (staff names and emails, organizations, approval, ticket, worker, security event and invoice IDs) appears in source outside `src/preview`; screens import only `@/preview/runtime`; the domain layer imports no preview code; the integrated alias exists; the stub has only type imports and exports exactly the runtime's names; the root guards exist; the persona selector exists only in the shell, which only the guarded root imports.

**Playwright (written, not yet run):**
- **Roles:** for each of the nine roles, the dashboard title; navigation equal to the visible panels; direct URLs to hidden panels refused and audited.
- **Journeys:** dual control, refused suspension, a class A cordon that requires a reason, class C refused in single-operator mode, break-glass blocked, consent, signing keys.
- **Configuration:** an audited change with history and rollback, a refused unauthorized change, protected controls without a switch, a secret never shown, an open-decision key that cannot be set.
- **Walkthroughs:** no credential input or form action; no registration route.
- **Navigation:** skip link, palette, settings dialog, theme and sidebar persistence, mobile drawer, breadcrumbs, tabs, security headers.
- **Accessibility:** axe with the WCAG 2.0, 2.1 and 2.2 A/AA tags on 18 page and persona pairs in dark and light plus the authentication pages; focus indicators, dialog focus trap, reduced motion.
- **Responsive:** no document overflow at 320, 390, 768, 1024, 1280, 1440 and 1920 px.
- **Integrated:** no fixture-only string in the integrated build's client or server output (cross-checked as present in the preview build); every route shows the unavailable state with no preview tools, no fixture labels and no preview storage.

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
- `'unsafe-inline'` scripts in the CSP until 3E-4 brings nonces.
- OD-17, OD-18, OD-19 and OD-21 have no value; the affected flows are held or refused.
