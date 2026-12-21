# apps/web: scoped guidance

The root `CLAUDE.md` still applies in full and wins on any conflict. This file adds rules for the
authenticated customer workspace (Phase 3D). Design: `docs/design/phase-3-dashboards.md`. Decision
record: `docs/adr/ADR-0030-customer-web-workspace-foundation.md`.

## What this app is

- The customer workspace (Forge Web foundation). It is not the public website (`apps/website`) and not
  the staff console (`apps/admin`, 3E). No import from either, and no shared runtime.
- Today every screen runs on typed sample data under the **Preview · Sample data** indicator. A
  fixture never counts as an integration test. 3D-4 (needs 3A and 3B, and `opus`) replaces the
  preview store with the backend-for-frontend. The preview compiles only from `*.preview.tsx` files,
  in dev or with `AF_WEB_FIXTURE_PREVIEW=1`; the integrated build must contain none of it
  (`pnpm test:isolation`).
- The navigation, Settings dialog and auth design is recorded in `docs/workspace-preview.md`. Keep
  exactly five primary sidebar entries, keep Settings a dialog addressed by `?settings=`, and keep
  all 37 destinations and actions reachable (the checklist there is generated from
  `src/preview/routes.ts`; regenerate it when that changes).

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
- No phase numbers, "fixture" or "synthetic" wording in screen copy; say "Planned" and what will
  provide it. No password, recovery code or OAuth token is ever collected, and no provider is
  contacted; an identity provider with no approved brand asset shows text only, never a stand-in glyph.
- Presentation overrides go in `src/app/globals.css`; do not change `packages/ui` tokens from here.
- Screenshots go to the private gallery outside Git (`pnpm gallery`), never into the repository.

## Before you commit

```bash
pnpm --filter @agentforge/ui test && pnpm --filter @agentforge/ui typecheck
pnpm --filter @agentforge/web lint && pnpm --filter @agentforge/web typecheck \
  && pnpm --filter @agentforge/web test && pnpm --filter @agentforge/web build:preview
pnpm --filter @agentforge/web test:e2e
pnpm --filter @agentforge/web build:integrated && pnpm --filter @agentforge/web test:isolation
# and, after any packages/ui change:
pnpm --filter @agentforge/website lint && pnpm --filter @agentforge/website typecheck \
  && pnpm --filter @agentforge/website test && pnpm --filter @agentforge/website build
```
