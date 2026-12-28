# apps/web: scoped guidance

The root `CLAUDE.md` still applies in full and wins on any conflict. This file adds rules for the
authenticated customer workspace (Phase 3D). Design: `docs/design/phase-3-dashboards.md`. Decision
record: `docs/adr/ADR-0030-customer-web-workspace-foundation.md`.

## What this app is

- The customer workspace (Forge Web foundation). It is not the public website (`apps/website`) and not
  the staff console (`apps/admin`, 3E). No import from either, and no shared runtime.
- Today every screen runs on typed sample data under the **Preview** indicator. The preview opens as
  a new, empty account (`/my-org`); the **Sample data** switch loads the sample organizations, and
  the browser tests run with it on. A
  fixture never counts as an integration test. 3D-4 (needs 3A and 3B, and `opus`) replaces the
  preview store with the backend-for-frontend. The preview compiles only from `*.preview.tsx` files,
  in dev or with `AF_WEB_FIXTURE_PREVIEW=1`; the integrated build must contain none of it
  (`pnpm test:isolation`).
- The navigation, Settings dialog and auth design is recorded in `docs/workspace-preview.md`. Keep
  exactly five primary sidebar entries, keep Settings a dialog addressed by `?settings=`, and keep
  all 37 destinations and actions reachable (the checklist there is generated from
  `src/preview/routes.ts`; regenerate it when that changes). The design checklist (D1 onwards) in
  the same file covers More, the sidebar, Home and the inbox, the composer, search, providers, voice
  and the new account; extend it with every new design behaviour.
- Home belongs to the composer: lists that need a decision go in the inbox drawer, not beside it.

## Rules

- Screens read data only through `src/data`. Only `src/data` imports `src/fixtures`.
- The browser reaches the API only through this app's same-origin `/api` proxy
  (`config/api-proxy.ts`), which exists only in a build without the preview and only when the
  server-side `AF_WEB_API_ORIGIN` is a valid origin. No other prefix is proxied, and no API address
  appears in browser code or in a `NEXT_PUBLIC_*` variable.
- Live-app routes are `*.live.tsx` under `src/app/(live)`, compiled only in a build without the
  preview; preview routes are `*.preview.tsx`. A live page imports nothing from `src/preview`,
  `src/fixtures` or `src/data/preview` and shows no sample value.
  `tests/unit/live-imports.test.ts` walks the imports of every live route, the root files,
  `src/components/live` and the modules shared with the preview (the Settings frame, its sections
  and layout) and fails on any path into those folders. A module shared by both stays free of them.
- Browser requests go through `src/api/client.ts`. The CSRF token stays in memory (`src/api/csrf.ts`):
  never in storage, a cookie, the URL or a log. Changes carry it; reads do not. Sign-in is a page
  navigation, never a request. A repeated request keeps its `Idempotency-Key`.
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
  contacted. Sign-in offers GitHub and Google only, with the official marks in `public/brand`
  (`docs/brand-assets.md`); a provider without an approved asset shows text only, never a stand-in glyph.
- Voice runs on the device only: on-device speech recognition, local voices, no recording and no
  upload, never a cloud fallback. Server-side speech needs the owner's decision (ADR-0039) first.
- Presentation overrides go in `src/app/globals.css`; do not change `packages/ui` tokens from here.
- Screenshots go to the private gallery outside Git (`pnpm gallery`), never into the repository.

## Before you commit

```bash
pnpm --filter @agentforge/ui test && pnpm --filter @agentforge/ui typecheck
pnpm --filter @agentforge/web lint && pnpm --filter @agentforge/web typecheck \
  && pnpm --filter @agentforge/web test && pnpm --filter @agentforge/web build:preview
pnpm --filter @agentforge/web test:e2e
AF_WEB_API_ORIGIN=http://127.0.0.1:3399 pnpm --filter @agentforge/web build:integrated && pnpm --filter @agentforge/web test:isolation
# and, after any packages/ui change:
pnpm --filter @agentforge/website lint && pnpm --filter @agentforge/website typecheck \
  && pnpm --filter @agentforge/website test && pnpm --filter @agentforge/website build
```
