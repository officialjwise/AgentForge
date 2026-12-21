# apps/web: scoped guidance

The root `CLAUDE.md` still applies in full and wins on any conflict. This file adds rules for the
authenticated customer workspace (Phase 3D). Design: `docs/design/phase-3-dashboards.md`. Decision
record: `docs/adr/ADR-0030-customer-web-workspace-foundation.md`.

## What this app is

- The customer workspace (Forge Web foundation). It is not the public website (`apps/website`) and not
  the staff console (`apps/admin`, 3E). No import from either, and no shared runtime.
- Today every screen runs on typed synthetic fixtures and carries the "Isolated fixture preview"
  label. A fixture never counts as an integration test. 3D-4 (needs 3A and 3B, and `opus`) replaces
  `src/data` with the backend-for-frontend.

## Rules

- Screens read data only through `src/data`. Only `src/data` imports `src/fixtures`.
- No token, secret, role decision or tenant ID in browser code. The `?as=` and `?state=` preview
  parameters select fixture data; they are not authorization.
- No dead controls and no fabricated success. A fixture action says what it did not do.
- Color, radius, spacing and motion come from the `--af-*` tokens; shared controls come from
  `@agentforge/ui/react`. A change to `packages/ui` needs the website's lint, typecheck, test and build.
- Every configurable behaviour has a namespaced settings key and one source of truth (design section 2).
  Do not add a client-only switch for server policy.
- Copy for the shell lives in `src/messages/en.ts`.
- Keep inner components out of render bodies (they remount and drop keyboard focus); use render
  functions. No `setState` inside effects (React Compiler lint).
- Screenshots go to the private gallery outside Git (`pnpm gallery`), never into the repository.

## Before you commit

```bash
pnpm --filter @agentforge/ui test && pnpm --filter @agentforge/ui typecheck
pnpm --filter @agentforge/web lint && pnpm --filter @agentforge/web typecheck \
  && pnpm --filter @agentforge/web test && pnpm --filter @agentforge/web build
pnpm --filter @agentforge/web test:e2e
# and, after any packages/ui change:
pnpm --filter @agentforge/website lint && pnpm --filter @agentforge/website typecheck \
  && pnpm --filter @agentforge/website test && pnpm --filter @agentforge/website build
```
