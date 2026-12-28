# @agentforge/admin

The AgentForge Platform Administration Console (Phase 3E foundation; 11C completes it). **Status: isolated fixture preview, and an integrated console with staff sign-in and no page data yet; local only.** It is a staff-only surface on its own origin. It is not the customer workspace (`apps/web`), the customer portal or the public website (`apps/website`).

The fixture preview runs every screen on typed synthetic data and simulated decisions, and labels itself "Isolated fixture preview" and "Synthetic". Nothing in it signs anyone in, reaches a backend, or counts as evidence of server enforcement: the administration API (3C) decides every request. Integration (staff sign-in, a real approved action, self-approval rejected through the API, wrong-realm access rejected, audit records verified) is 3E-4 and needs 3C.

## Two build modes

| Mode | How | What it contains |
|---|---|---|
| Fixture preview | `AF_ADMIN_FIXTURE_PREVIEW=1` (`pnpm dev`, `pnpm build:preview`) | Synthetic dataset, the persona selector in the preview tools menu, simulated decisions, auth walkthroughs |
| Integrated (default) | `pnpm build` with both API origins | Staff sign-in, session and sign-out through the administration API, and the console around every page. No fixture code and no preview screen: `@/preview/runtime` is aliased to `src/preview/disabled.ts` and `@/screens` to `src/screens-disabled.ts`. A page whose data is not connected says so and shows none. No silent fallback to fixtures |

Synthetic infrastructure, finance, AI usage, worker and operational metrics appear only in the fixture preview, each panel tagged "Synthetic" (DEC-1D-140, recorded in coordination records not yet published). Design and rationale: [ADR-0036](../../docs/adr/ADR-0036-staff-console-foundation-and-preview-isolation.md). Integrated builds show no figure.

The integrated build is **not a working administration console** yet. Staff can sign in, see which pages their roles list, and sign out. No page reads or changes anything. Its two stand-ins are temporary:
- `src/screens-disabled.ts` replaces every preview screen;
- `src/preview/disabled.ts` replaces the preview runtime.

3E-4 connects the pages one group at a time (`docs/3e-4-integration-inventory.md`).

### How the integrated console reaches the API

The browser talks only to the console. The console's server passes on `/admin/v1` to the administration API and `/support/v1` to the customer API, and nothing else (`config/api-forwarding.ts`). The preview passes on nothing. Signing in is a page navigation, and the password and second factor are entered on the identity provider's page. The CSRF token stays in the tab's memory. The rules are in [the integration guide](../../docs/api/staff-console-integration.md).

## Run

```bash
pnpm install --frozen-lockfile
pnpm --filter @agentforge/admin dev            # fixture preview, http://127.0.0.1:3300
pnpm --filter @agentforge/admin build:preview  # then: start:preview (port 3300)
AF_ADMIN_API_ORIGIN=http://127.0.0.1:3002 AF_ADMIN_SUPPORT_API_ORIGIN=http://127.0.0.1:3001 \
  pnpm --filter @agentforge/admin build        # integrated, then: start (port 3302)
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
| `config/api-forwarding.ts` | The two prefixes the integrated console's server passes on, and the check of their origins |
| `src/api` | The staff client, the session, problems and role identifiers of the administration API |
| `src/components/live` | The integrated console: sign-in pages, shell and the pages without data |
| `src/components/shell/Frame.tsx` | The console's frame, used by the preview's shell and the live one |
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
AF_ADMIN_API_ORIGIN=http://127.0.0.1:3398 AF_ADMIN_SUPPORT_API_ORIGIN=http://127.0.0.1:3399 \
  pnpm --filter @agentforge/admin build && pnpm --filter @agentforge/admin test:integrated    # serves on 3302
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

The console has no `.env` file and needs no secret; `.env.example` lists what can be set. No variable below is a secret, and none reaches the browser except `NEXT_PUBLIC_AF_ADMIN_MODE`, which only names the build mode.

| Variable | Side | Required in | Secret | Source and default |
|---|---|---|---|---|
| `AF_ADMIN_FIXTURE_PREVIEW` | build time, server | fixture preview only (`1`) | no | the `build:preview`, `start:preview` and `dev` scripts; unset means integrated |
| `NEXT_PUBLIC_AF_ADMIN_MODE` | build-time public | every build | no | derived in `next.config.ts` from the variable above: `fixture-preview` or `integrated`; never set by hand |
| `AF_ADMIN_API_ORIGIN` | build time, server | integrated build | no | origin of the administration API, which gets `/admin/v1`; no default, and `pnpm build` stops without it |
| `AF_ADMIN_SUPPORT_API_ORIGIN` | build time, server | integrated build | no | origin of the customer API, which gets `/support/v1` and nothing else; no default, and `pnpm build` stops without it |
| `AF_ADMIN_DIST_DIR` | build and start | every build | no | the package scripts: `.next-dev`, `.next-preview` or `.next-integrated`; default `.next` |
| `NEXT_TELEMETRY_DISABLED` | build and start | every script | no | the package scripts, `1` |
| `NODE_ENV` | build time | every build | no | set by Next.js; only `development` (`next dev`) adds the CSP's development allowances |
| `AF_E2E_TARGET` | test only | integrated e2e (`integrated`) | no | `test:integrated` |
| `PLAYWRIGHT_BASE_URL` | test only | optional | no | an already running server instead of the configured one |
| `CI` | test only | CI | no | the CI runner; forbids `test.only` and does not reuse servers |
| `AF_ADMIN_GALLERY_DIR`, `AF_ADMIN_GALLERY_BEFORE` | test only | gallery | no | a private folder outside Git |

The CSP nonce is not configuration: `src/proxy.ts` makes one per request.

The staff realm, the client and its secret, the callback, the session store and its keys belong to the administration API. None of them is configured here or read by this app. The following are owner decisions, not values this app can choose:
- the console's origin;
- the network restriction or identity-aware access in front of it (ADR-0016; an IP allowlist alone is not enough);
- phishing-resistant MFA for production staff (ADR-0017);
- the cooling-off, recovery and break-glass durations (OD-17 to OD-19).

## Known limitations

- In the preview, every decision is simulated in the browser. In the integrated build, no page is connected yet: only sign-in, session and sign-out reach the administration API.
- The integrated build has been checked against prepared answers, not against a running administration API.
- Durations for cooling-off (OD-17), recovery waiting (OD-18) and the break-glass maximum (OD-19), and adjustment thresholds (OD-21), have no value; the console holds or refuses the affected flows instead of assuming one.
- Styles keep `'unsafe-inline'` in the CSP (React style attributes cannot carry a nonce). Scripts run only with a per-request nonce, so every route is dynamically rendered (ADR-0036 section 8).
- Automated accessibility checks cover a subset of WCAG 2.2 AA; no manual screen-reader pass.
- English only; shell copy is in `src/messages/en.ts`.
