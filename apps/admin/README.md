# @agentforge/admin

The AgentForge Platform Administration Console (Phase 3E foundation; 11C completes it). **Status: shell and isolated fixture preview, local only.** It is a staff-only surface on its own origin. It is not the customer workspace (`apps/web`), the customer portal or the public website (`apps/website`).

The fixture preview runs every screen on typed synthetic data and simulated decisions, and labels itself "Isolated fixture preview" and "Synthetic". Nothing in it signs anyone in, reaches a backend, or counts as evidence of server enforcement: the administration API (3C) decides every request. Integration (staff sign-in, a real approved action, self-approval rejected through the API, wrong-realm access rejected, audit records verified) is 3E-4 and needs 3C.

## Two build modes

| Mode | How | What it contains |
|---|---|---|
| Fixture preview | `AF_ADMIN_FIXTURE_PREVIEW=1` (`pnpm dev`, `pnpm build:preview`) | Synthetic dataset, the persona selector in the preview tools menu, simulated decisions, auth walkthroughs |
| Integrated (default) | `pnpm build` | No fixture code. `@/preview/runtime` is aliased to `src/preview/disabled.ts`; every route says staff sign-in is not available yet. No silent fallback to fixtures |

Synthetic infrastructure, finance, AI usage, worker and operational metrics appear only in the fixture preview, each panel tagged "Synthetic" (DEC-1D-140). Design and rationale: [ADR-0036](../../docs/adr/ADR-0036-staff-console-foundation-and-preview-isolation.md). Integrated builds show unavailable states.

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
| `src/preview` | The fixture preview: synthetic data, the store, selectors. `runtime.ts` is the only module screens import; `disabled.ts` replaces it in integrated builds |
| `src/components/shell` | Sidebar and icon rail, top bar, command palette, settings dialog, preview tools |
| `src/components/screens` | Screens |
| `src/components/ui` | Console components: data grid, tabs, charts, tooltips, toasts, copy control, confirmation dialog. Candidates to promote to `packages/ui` with Session 4 (3D) |
| `e2e` | Playwright: roles, journeys, configuration, walkthroughs, navigation, accessibility, responsive, CSP nonce (both builds), integrated isolation, private gallery |
| `tests/unit` | Vitest: matrix, decisions, configuration, store journeys, isolation, charts, pricing, CSP and proxy |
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

## Known limitations

- Every decision is simulated in the browser. Server enforcement, sessions, step-up and the audit hash chain are 3C and 3E-4.
- Durations for cooling-off (OD-17), recovery waiting (OD-18) and the break-glass maximum (OD-19), and adjustment thresholds (OD-21), have no value; the console holds or refuses the affected flows instead of assuming one.
- Styles keep `'unsafe-inline'` in the CSP (React style attributes cannot carry a nonce). Scripts run only with a per-request nonce, so every route is dynamically rendered (ADR-0036 section 8).
- Automated accessibility checks cover a subset of WCAG 2.2 AA; no manual screen-reader pass.
- English only; shell copy is in `src/messages/en.ts`.
