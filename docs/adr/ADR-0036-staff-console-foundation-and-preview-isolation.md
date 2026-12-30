# ADR-0036: Staff console foundation, fixture-preview isolation and simulated decisions

| Field | Value |
|---|---|
| Status | Proposed (written by the Phase 3E session; acceptance is the owner's) |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3E session (`feat/3e-staff-console`) |
| Finalize in | Phase 3E-4 (staff sign-in and the real administration API, after 3C) and Phase 11C (the remaining panels) |
| Related | [ADR-0016](ADR-0016-administration-surface-and-api-boundary.md); [ADR-0017](ADR-0017-platform-identity-roles-and-privileged-access.md); [ADR-0018](ADR-0018-platform-configuration-and-versioned-activation.md) (Accepted for development only since 2026-12-29); [ADR-0030](ADR-0030-customer-web-workspace-foundation.md) (shared primitives); [platform administration record](../security/platform-administration.md); design specification (recorded in coordination records not yet published); prompt 3E (recorded in coordination records not yet published); [prompt 11C](../../prompts/11c-platform-administration-console.md); DEC-1D-140 (recorded in coordination records not yet published) |

## Context

Phase 3E builds the first staff console in `apps/admin` before its backend exists. 3C (the administration API) needs 3A and 3B. The design asks for a shell, role-specific views, approvals, configuration, audit, recovery and delegated access, all with every state shown, so that the interface can be reviewed early. Two risks follow from building against fixtures: synthetic data or a persona selector could reach a build that someone mistakes for the real console, and the browser could appear to enforce rules that only the server may enforce. Daniel's clarification (DEC-1D-140) allows synthetic infrastructure, finance, AI usage, worker and operations metrics in the isolated preview only, labelled synthetic, with unavailable states in integrated and production builds and tests that enforce this.

## Decision

### 1. A separate app with its own origin and no shared session

`apps/admin` is a Next.js App Router app that imports nothing from `apps/web` or `apps/website` and shares no cookie, storage key, session or token audience with them (ADR-0016). It uses the shared tokens and React primitives from `@agentforge/ui` (ADR-0030) without modifying them. Every response carries a restrictive CSP (`frame-ancestors 'none'`, `connect-src 'self'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow, noarchive`. Scripts still allow `'unsafe-inline'` for the framework bootstrap and the pre-paint theme script until staff sessions bring nonces in 3E-4.

### 2. Two build modes, and fixture code is absent from the integrated build

| Mode | Selected by | Contains |
|---|---|---|
| Fixture preview | `AF_ADMIN_FIXTURE_PREVIEW=1` | The synthetic dataset, the persona selector (in a "Preview tools" menu), the simulated store and decisions, the authentication walkthroughs |
| Integrated (default) | anything else | No fixture code. Every route rendered "Staff sign-in is not available yet" until 3E-4, which connects sign-in first and then the pages |

- Screens, shell and layouts import preview code only through one module, `@/preview/runtime`. In the integrated build the bundler aliases that module to `src/preview/disabled.ts`, a stub with only type imports that exports the same names, returns empty values and throws when called.
- The console root and the authentication layout check the build mode before rendering anything else and show the unavailable state in the integrated build. There is no fallback from a failing backend to fixtures.
- The persona selector and the preview's labels live in `src/preview/ui.tsx`, behind the same alias. Routes and gates import every screen, the shell and the walkthroughs only through `@/screens`, which the integrated build aliases to `src/screens-disabled.ts`, so no screen code reaches that bundle. A scan of the built output found the selector's code and labels in the integrated bundle before this was done (`docs/evidence/phase-3e/README.md`).
- Enforcement is automated. `tests/unit/isolation.test.ts` checks the import seam, the alias, the stub's exports and the guards. `e2e/integrated.spec.ts` searches the integrated build's client and server output for strings that exist only in fixtures (and confirms that the preview build does contain them), and loads every route of the integrated build to check that it shows the unavailable state, with no preview tools, no fixture labels or values and no preview storage.
- The alias is configured for Turbopack, the default bundler of `next build` in the pinned Next.js version. A build with another bundler would not apply it. The bundle search in `e2e/integrated.spec.ts` is the check that catches this, so it runs before any integrated build is used.

### 3. The permission matrix is a transcription that is checked against its record

`src/domain/matrix.ts` transcribes rows 1 to 52 of the permission matrix in section 6 of the platform administration record, cell by cell, including notes. `tests/unit/matrix.test.ts` parses that section of the document and compares every row with the transcription. A change to the matrix is therefore made in the record first (an owner decision), and the console cannot drift from it silently. Navigation, panel visibility, row actions and action outcomes derive from the matrix, not from separate per-screen rules.

### 4. Decisions in the preview are simulations that explain, never authorization

`src/domain/decide.ts` turns the matrix and the action classes (section 4 of the record) into an outcome with a reason: routine, class A (immediate, with a reason and step-up), class B (approval queue, cooling-off hold in single-operator mode), class C (needs an independent approver; refused when none exists), class D (refused for every role), self-approval and incompatible grants refused (separation of duty, section 5). The preview applies these outcomes to browser state and appends an audit entry for every attempt, including refusals. The interface labels these outcomes as simulated. They are not evidence of server enforcement. 3C's API decides every request, and 3E-4 proves the decisions through it.

### 5. Open owner decisions have no value in the console

The cooling-off period (OD-17), the recovery waiting period (OD-18), the break-glass maximum (OD-19) and the adjustment thresholds (OD-21) have no built-in default. Configuration rows for them show "Not set" with the decision ID and cannot be set from the console, and flows that depend on them are held or refused with that reason. No price is shown: plans are working hypotheses, and amounts use an ISO 4217 test code.

### 6. Synthetic operational data only within DEC-1D-140

Infrastructure, finance, AI usage, worker and operations panels in the preview use synthetic fixtures. The shell's environment band labels every page "Isolated fixture preview · synthetic data · simulated decisions". Each panel with such figures or a chart carries a "Synthetic" tag in its header, chart captions say synthetic, and the operational pages add a source chip and a notice naming the service and phase that will supply real data. Customer content, case evidence and secret values are never displayed. Secrets are write or rotate only, and their references are not rendered.

### 7. Console components stay in the app until they are promoted

The data grid, tabs, charts with a table alternative, tooltip, toast, copy control and confirmation dialog live in `apps/admin/src/components/ui`. They are built on the shared tokens and primitives and add no dependency. Promotion of any of them to `packages/ui` is proposed to the 3D session, which owns the shared visual system; this ADR does not change `packages/ui`.

### 8. Scripts run only with a per-request nonce

DEC-1D-161 (recorded in coordination records not yet published) removes `'unsafe-inline'` from the console's script policy, in both builds. `src/proxy.ts` makes 128 random bits into a fresh nonce for every request it handles. It sends the policy from `src/lib/csp.ts` on the request, where Next.js reads the nonce and stamps it on the framework's scripts, and on the response, where the browser enforces it. `script-src` is `'self' 'nonce-…' 'strict-dynamic'`, so a nonced script may load the chunks it needs and nothing else runs. A policy or `x-nonce` sent by the client is replaced, never trusted. The root layout reads the nonce for the pre-paint theme script; without a nonce from the proxy that script carries none and is blocked, so the console fails closed. `next dev` alone adds `'unsafe-eval'` and WebSocket connections. Every other directive and security header is unchanged, and `style-src` keeps `'unsafe-inline'`, because React style attributes cannot carry a nonce.

## Consequences

- The console can be reviewed with all roles and states before 3C exists, and an integrated build cannot show fixture data by accident.
- Two builds must be maintained and both checked. The integrated e2e project needs its own production build.
- The integrated build is not a working administration console until 3E-4. Its stand-ins for the screens and the preview runtime are temporary integration boundaries. A passing integrated build shows isolation only. `apps/admin/docs/3e-4-integration-inventory.md` lists every route, stand-in and action that 3E-4 connects or restores.
- The matrix test ties the console to the security record: an owner change to the record makes the test fail until the transcription follows, which is intended.
- Simulated outcomes may later disagree with 3C's server decisions in detail. 3E-4 replaces the preview store with the API, and the server's decision is the one shown.
- Until promotion, some components exist in both `apps/web` and `apps/admin` in different forms.
- Every route is dynamically rendered, because a nonce has to be made per request; no page is prerendered at build time. Documents are sent with `Cache-Control: private, no-store`, so no shared cache keeps a nonce. The measured cost is in `docs/evidence/phase-3e/README.md`. For a staff console with few users this is acceptable; it would not suit a cached public site.

## Alternatives considered

- **Fixtures behind a runtime flag in one build.** Rejected: the synthetic dataset and persona selector would ship in every bundle, and a configuration mistake would show them in production.
- **A separate preview app.** Rejected: the screens would be duplicated or shared through another package, and the preview would no longer test the code that ships.
- **Hand-written per-screen permission checks.** Rejected: they drift from the record. One transcription with a cell-by-cell test does not.
- **Hashes or Subresource Integrity instead of a nonce.** Not chosen: Next.js's hash-based option (`experimental.sri`) is experimental and was not evaluated here, and whether it covers the framework's inline scripts without `'unsafe-inline'` is unverified. A nonce is the framework's documented method for a strict script policy. The option would keep pages static, so it can be revisited if the measured cost of dynamic rendering matters.
- **Mock service worker or a fake API server.** Rejected for 3E: it would add a dependency and imply an API contract that 3C has not defined. 3E-4 integrates with the real one.
