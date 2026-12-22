# @agentforge/admin

The AgentForge Platform Administration Console (Phase 3E foundation; 11C completes it). **Status: shell and isolated fixture preview, local only.** It is a staff-only surface on its own origin. It is not the customer workspace (`apps/web`), the customer portal or the public website (`apps/website`).

The fixture preview runs every screen on typed synthetic data and simulated decisions, and labels itself "Isolated fixture preview" and "Synthetic". Nothing in it signs anyone in, reaches a backend, or counts as evidence of server enforcement: the administration API (3C) decides every request. Integration (staff sign-in, a real approved action, self-approval rejected through the API, wrong-realm access rejected, audit records verified) is 3E-4 and needs 3C.

## Two build modes

| Mode | How | What it contains |
|---|---|---|
| Fixture preview | `AF_ADMIN_FIXTURE_PREVIEW=1` (`pnpm dev`, `pnpm build:preview`) | Synthetic dataset, the persona selector in the preview tools menu, simulated decisions, auth walkthroughs |
| Integrated (default) | `pnpm build` | No fixture code and no screen. `@/preview/runtime` is aliased to `src/preview/disabled.ts` and `@/screens` to `src/screens-disabled.ts`; every route says staff sign-in is not available yet. No silent fallback to fixtures |

Synthetic infrastructure, finance, AI usage, worker and operational metrics appear only in the fixture preview, each panel tagged "Synthetic" (DEC-1D-140, recorded in coordination records not yet published). Design and rationale: [ADR-0036](../../docs/adr/ADR-0036-staff-console-foundation-and-preview-isolation.md). Integrated builds show unavailable states.

The integrated build is **not a working administration console**. Its two stand-ins are temporary integration boundaries:
- `src/screens-disabled.ts` replaces every screen;
- `src/preview/disabled.ts` replaces the preview runtime.

Every route renders only the unavailable state, so its passing tests prove isolation, not administration functions. 3E-4 connects the console to 3C's API and removes the stand-ins (`docs/3e-4-integration-inventory.md`).

## Run

```bash
pnpm install --frozen-lockfile
pnpm --filter @agentforge/admin dev            # fixture preview, http://127.0.0.1:3300
pnpm --filter @agentforge/admin build:preview  # then: start:preview (port 3300)
pnpm --filter @agentforge/admin build          # integrated, then: start (port 3302)
```

## Routes

| Route | Content |
|---|---|
| `/` | A dashboard per role: governance (Owner), staff and configuration (Super), fleet (Infrastructure), security posture, finance, AI operations, release channels, support queue, audit review |
| `/approvals`, `/approvals/[id]` | Approval queue (awaiting you, mine, open, all) and the decision workspace: change, eligible approvers, separation of duty, history |
| `/staff` | Staff directory, role grants (class B or C), suspension, incompatible-role rules |
| `/organizations` | Directory with suspension (class A) and reinstatement (class B); detail side panel |
| `/configuration`, `/configuration/[key]` | Registry; per-key workspace with value, history, compare and audit tabs; protected controls; secrets write or rotate only; open owner decisions cannot be set |
| `/audit`, `/audit/[id]` | Append-only audit trail (own records for roles with "own"), detail and export proposal |
| `/infrastructure`, `/infrastructure/incidents/[id]` | Pools, workers, allocation, incidents, maintenance |
| `/security`, `/security/events/[id]` | Events, tool registry pins, abuse cases, policy defaults, signing keys (never readable) |
| `/ai-operations` | Routing rollout, evaluations, model catalogue, agent manifests, provider credentials (rotate only) |
| `/releases` | Channels, promotion (class B), revocation (class A), flags |
| `/finance` | Ledger scoped by role, adjustments, plans (no prices), subscriptions, invoices (ISO 4217 test code) |
| `/support` | Ticket queue and workspace, consent requests, simulated tenant decisions, routed actions |
| `/access` | Delegated-access grants and break-glass requests (no grant is issued while OD-19 has no value) |
| `/recovery` | Bootstrap record, readiness, the governed recovery procedure (started outside the console) |
| `/walkthroughs`, `/auth/[flow]` | Staff authentication walkthroughs: sign-in, step-up, expired, denied, suspended, signed out, bootstrap, recovery. No credential field anywhere |

`?state=loading|empty|error|stale|unavailable` shows a panel's other states. The persona selector and `?state=` are preview controls, not authorization. A direct URL to a panel outside the persona's roles shows the simulated refusal and records it.

## Structure

| Path | Purpose |
|---|---|
| `src/proxy.ts`, `src/lib/csp.ts` | The Content Security Policy, with a fresh script nonce for every request (ADR-0036 section 8) |
| `src/domain` | Roles, the permission matrix (a transcription of `docs/security/platform-administration.md` section 6, checked cell by cell by `tests/unit/matrix.test.ts`), simulated decision rules, panels, configuration rules |
| `src/screens.ts` | The only import path for screens, the shell and the walkthroughs; `src/screens-disabled.ts` replaces it in integrated builds |
| `src/preview` | The fixture preview: synthetic data, the store, selectors, and the preview's own interface (`ui.tsx`: persona selector, synthetic-data labels). `runtime.ts` is the only module screens import; `disabled.ts` replaces it in integrated builds |
| `src/components/shell` | Sidebar and icon rail, top bar, command palette, settings dialog, preview tools |
| `src/components/screens` | Screens |
| `src/components/ui` | Console components: data grid, tabs, charts, tooltips, toasts, copy control, confirmation dialog. Candidates to promote to `packages/ui` with Session 4 (3D) |
| `e2e` | Playwright: roles, journeys, configuration, walkthroughs, navigation, accessibility, responsive, CSP nonce (both builds), integrated isolation, private gallery |
| `tests/unit` | Vitest: matrix, decisions, configuration, store journeys, isolation, charts, pricing, CSP and proxy |
| `scripts/scan-bundles.mjs` | Scans both builds' output for secrets and the integrated build for anything of the preview |
| `scripts/measure-render.mjs` | Times document requests against a running server, to compare builds |

## Checks

```bash
pnpm --filter @agentforge/admin lint
pnpm --filter @agentforge/admin typecheck
pnpm --filter @agentforge/admin test
pnpm --filter @agentforge/admin build:preview && pnpm --filter @agentforge/admin test:e2e   # serves on 3301
pnpm --filter @agentforge/admin build && pnpm --filter @agentforge/admin test:integrated     # serves on 3302
```

Builds and Playwright are heavy on the 8 GiB Mac: run one at a time and coordinate with the coordinating session.

## Private screenshot gallery

```bash
AF_ADMIN_GALLERY_DIR=<private review folder>/<commit>_<time> \
AF_ADMIN_GALLERY_BEFORE=<private review folder>/before-ee3205b \
pnpm --filter @agentforge/admin gallery
```

Writes PNGs, `manifest.json` (origin, commit, route, persona, viewport, theme, state) and `index.html` with before-and-after pairs, outside Git. Synthetic data only. Visual acceptance is the owner's.

## Environment and configuration

The console has no `.env` file and needs no secret today. No variable below is a secret, and none reaches the browser except `NEXT_PUBLIC_AF_ADMIN_MODE`, which only names the build mode.

| Variable | Side | Required in | Secret | Source and default |
|---|---|---|---|---|
| `AF_ADMIN_FIXTURE_PREVIEW` | build time, server | fixture preview only (`1`) | no | the `build:preview`, `start:preview` and `dev` scripts; unset means integrated |
| `NEXT_PUBLIC_AF_ADMIN_MODE` | build-time public | every build | no | derived in `next.config.ts` from the variable above: `fixture-preview` or `integrated`; never set by hand |
| `AF_ADMIN_DIST_DIR` | build and start | every build | no | the package scripts: `.next-dev`, `.next-preview` or `.next-integrated`; default `.next` |
| `NEXT_TELEMETRY_DISABLED` | build and start | every script | no | the package scripts, `1` |
| `NODE_ENV` | build time | every build | no | set by Next.js; only `development` (`next dev`) adds the CSP's development allowances |
| `AF_E2E_TARGET` | test only | integrated e2e (`integrated`) | no | `test:integrated` |
| `PLAYWRIGHT_BASE_URL` | test only | optional | no | an already running server instead of the configured one |
| `CI` | test only | CI | no | the CI runner; forbids `test.only` and does not reuse servers |
| `AF_ADMIN_GALLERY_DIR`, `AF_ADMIN_GALLERY_BEFORE` | test only | gallery | no | a private folder outside Git |

The CSP nonce is not configuration: `src/proxy.ts` makes one per request.

3E-4 will add the staff session settings. 3C owns them, because the staff session instance is 3B's module mounted by 3C on the administration entry point. They stay server-side, and none of them is read by this app's browser code:
- the staff realm's issuer, the client ID and the token audience;
- the callback URL on the console's own origin;
- the session store and its keys;
- the administration API base URL.

The staff client is expected to be confidential, with any client secret held by 3C's server, not by this app; whether to also use PKCE is 3C's design. The following are owner or 3C decisions, not values this app can choose:
- the console's origin;
- the network restriction or identity-aware access in front of it (ADR-0016; an IP allowlist alone is not enough);
- phishing-resistant MFA for production staff (ADR-0017);
- the cooling-off, recovery and break-glass durations (OD-17 to OD-19).

## Known limitations

- Every decision is simulated in the browser. Server enforcement, sessions, step-up and the audit hash chain are 3C and 3E-4.
- Durations for cooling-off (OD-17), recovery waiting (OD-18) and the break-glass maximum (OD-19), and adjustment thresholds (OD-21), have no value; the console holds or refuses the affected flows instead of assuming one.
- Styles keep `'unsafe-inline'` in the CSP (React style attributes cannot carry a nonce). Scripts run only with a per-request nonce, so every route is dynamically rendered (ADR-0036 section 8).
- Automated accessibility checks cover a subset of WCAG 2.2 AA; no manual screen-reader pass.
- English only; shell copy is in `src/messages/en.ts`.
