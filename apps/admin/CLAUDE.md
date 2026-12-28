# apps/admin: scoped guidance

The root `CLAUDE.md` still applies in full and wins on any conflict. This file adds rules for the
staff Platform Administration Console (Phase 3E; 11C completes it). Prompt:
the Phase 3E prompt (recorded in coordination records not yet published). Design: the Phase 3 dashboard design (recorded in coordination records not yet published). Rules
of record: `docs/security/platform-administration.md` (matrix section 6, classes section 4,
separation of duty section 5).

## What this app is

- A staff-only surface on its own origin. Never the customer workspace (`apps/web`), the portal or
  the public website. No import from them, no shared session, cookie, token audience or runtime.
- Two build modes. The fixture preview (`AF_ADMIN_FIXTURE_PREVIEW=1`) runs on synthetic data and
  simulated decisions. The integrated build (default) contains no fixture code. Staff sign in through
  the administration API, and a page whose data is not connected says so and shows none.

## Rules

- Screens and shell import preview code only through `@/preview/runtime`. `src/preview/disabled.ts`
  must export every name `runtime.ts` exports and return nothing. Routes and gates import screens,
  the shell and the walkthroughs only through `@/screens` (stubbed by `src/screens-disabled.ts`).
  The preview's own interface and copy live in `src/preview`. `tests/unit/isolation.test.ts` and
  `e2e/integrated.spec.ts` enforce both; do not weaken them.
- `src/domain/matrix.ts` is a transcription of the security record. Change the record first (owner
  decision), then the transcription; `tests/unit/matrix.test.ts` compares them cell by cell.
- Simulated decisions explain refusals; they are never authorization and never evidence of server
  enforcement. Say so wherever an outcome is shown.
- No role sees tenant content, case evidence or secret values. Secrets are write or rotate only and
  their references are never rendered. No content viewer for delegated access or break-glass.
- No value for open owner decisions (OD-17, OD-18, OD-19, OD-21). Hold or refuse the flow; never
  pick a provisional duration, price, threshold or instance type, in code or in public records. A
  configuration key that no matrix row governs yet (OD-33) stays read-only.
- No inline script without the response's nonce, and no `'unsafe-inline'` for scripts. The policy
  is set only in `src/proxy.ts` from `src/lib/csp.ts`, never in `next.config.ts`; development
  allowances stay behind `NODE_ENV === "development"`.
- Rationale and the isolation design: `docs/adr/ADR-0036-staff-console-foundation-and-preview-isolation.md`.
- No prices. Plans are working hypotheses; amounts use the ISO 4217 test code.
- Synthetic operational data (infrastructure, finance, AI usage, workers, metrics) only in the
  fixture preview, each panel tagged "Synthetic" (DEC-1D-140, recorded in coordination records not yet published). Never present a fixture as real.
- The persona selector and preview tools live only in the fixture-preview shell; never in an
  integrated build.
- Class A actions confirm with a reason and step-up; class B and C go through the approval queue; class
  D is refused for every role. Unpermitted actions stay visible with a reason and record the refused
  attempt.
- Shared primitives come from `@agentforge/ui/react` (owned by 3D). Do not edit `packages/ui` from
  this app's work; propose promotions in the handoff.
- Keep inner components out of render bodies; no `setState` inside effects (React Compiler lint).
- Screenshots go to the private gallery outside Git, never into the repository.

- Live code (`src/api`, `src/components/live`, `src/components/shell/Frame.tsx`) imports nothing of
  the preview, the screens or the simulated decisions. What a person may do comes from the API's
  answers (`can`, `abilities`), never from a rule here; `panelVisible` only lists pages.
- The server forwards `/admin/v1` and `/support/v1` and nothing else (`config/api-forwarding.ts`).
  The CSRF token stays in memory. Signing in is a page link, never a request or a prefetch.

## Before you commit

```bash
pnpm --filter @agentforge/admin lint && pnpm --filter @agentforge/admin typecheck \
  && pnpm --filter @agentforge/admin test
npx prettier --check apps/admin
# heavy, one at a time, coordinated with the coordinating session (8 GiB Mac):
pnpm --filter @agentforge/admin build:preview && pnpm --filter @agentforge/admin test:e2e
AF_ADMIN_API_ORIGIN=http://127.0.0.1:3398 AF_ADMIN_SUPPORT_API_ORIGIN=http://127.0.0.1:3399 \
  pnpm --filter @agentforge/admin build && pnpm --filter @agentforge/admin test:integrated
```
