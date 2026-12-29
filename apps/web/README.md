# @agentforge/web

The AgentForge customer workspace (Phase 3D). **Status: in progress, local only.** It has two builds:

- **The live app** talks to the customer API (3D-4). People can sign in, choose or create an organization, and
  use projects, settings, the activity record and cases. It shows no evidence yet, and a page without a service
  says that it is not available yet.
- **The preview** runs on sample data. The rest of this introduction describes it.

All 37 destinations and actions, the Settings dialog and the signed-out screens run on typed sample
data in the browser tab, under a visible **Preview** indicator. It opens as a new, empty account;
**Preview → Sample data** loads the sample organizations. There is no sign-in,
no backend call, no saved server state, no payment and no provider contact. Nothing here is an
integration test.

It is not the public website (`apps/website`) and not the staff console (`apps/admin`, 3E).

Route inventory, the 37-entry checklist, the design checklist (More, sidebar, Home and inbox,
composer, search, providers, voice, new account), the auth-state table and the design decisions:
[docs/workspace-preview.md](docs/workspace-preview.md).

## Run

```bash
pnpm install --frozen-lockfile
pnpm --filter @agentforge/web dev            # http://localhost:3200 → /my-org (preview included in dev)
# production build with the preview:
pnpm --filter @agentforge/web build:preview && pnpm --filter @agentforge/web start:preview   # 127.0.0.1:3201
# production build without it, the live app (needs the API's origin; fixed at build time):
AF_WEB_API_ORIGIN=http://localhost:3001 pnpm --filter @agentforge/web build:integrated && pnpm --filter @agentforge/web start:integrated   # 127.0.0.1:3202
# the live app against the local API (3D-4, in progress): no preview, /api proxied to the API
AF_WEB_API_ORIGIN=http://localhost:3001 pnpm --filter @agentforge/web dev:integrated   # http://localhost:3200
```

`dev` is always the sample preview and never reaches a backend. `dev:integrated` is the live app: it
compiles no preview route and passes requests under `/api` with a plain path (no encoded or written
`..`, slash or backslash) on to the API named by the
server-side `AF_WEB_API_ORIGIN` (an origin only; plain http only for a loopback host). Without that
variable the development server has no proxy and `build:integrated` stops; an invalid value stops
either. The rule lives in
`config/api-proxy.ts`. A production build fixes the target when it is built. The backend runs with
`pnpm backend:dev` from the repository root (API on 3001); it expects the app at
`http://localhost:3200`.

Useful entry points: `/my-org` (your own organization, empty in a new account), `/auth/sign-in`,
`/auth/select-organization`. With **Sample data** on: `/northwind` (Home), `/northwind?settings=account`
(Settings), `/northwind/reviews/r-51` (a review). The browser tests turn Sample data on
(`playwright.config.ts`); a test about the new account uses `NEW_ACCOUNT` from `e2e/helpers.ts`.

Preview parameters (`?as=owner|admin|member|billing|security`, `?state=populated|empty|loading|error|stress`)
pick the sample role and data state, so a link reproduces a state. The same controls sit in the
preview panel. They are not authorization.

## Structure

| Path | Purpose |
|---|---|
| `src/app/(preview)` | Preview routes (`*.preview.tsx`, compiled only in dev or with `AF_WEB_FIXTURE_PREVIEW=1`): the organization catch-all, legacy account redirects, the auth screens |
| `src/components/workspace` | Shell: sidebar, More overlay, account menu, search, inbox, task composer, voice (dictation and Talk to AgentForge), preview panel, gates |
| `public/brand` | Official GitHub and Google marks for the sign-in buttons ([provenance](docs/brand-assets.md)) |
| `src/components/settings` | The Settings dialog and its panels (Personal, Workspace, Plan, Engineering) |
| `src/components/screens` | Work screens and the auth screens |
| `src/app/(live)` | Live-app routes (`*.live.tsx`, compiled only in a build without the preview): sign in, create account, signed out, session expired, access denied, the invitation link (`/auth/invitation`), choosing and creating an organization, and an organization's pages in the workspace frame (`[org]/layout.live.tsx`): the start page at `/{org}`, Projects at `/{org}/projects`, a new project and each project at `/{org}/projects/{address}`, Recent activity at `/{org}/activity` (the audit trail and its chain check, for roles with `audit.read`), Investigations at `/{org}/investigations` (the cases a person may read, each with its scope and people; opening and closing a case, changing its scope and its people; evidence waits for the vault; cases from a former personal workspace with their handovers), and a "Not available yet" page at each workspace address that no service provides yet, such as `/{org}/tasks` or `/{org}/evidence` (`src/lib/planned-sections.ts`). The root (`src/app/page.tsx`) opens the organization chosen last, or the choice. Signed-in pages carry Settings and signing out in their footer; on an organization's page Settings also has General (the organization's settings from the server), People (members, teams and invitations), Usage (the plan's allowances and what is used) and API Access (service identities), as the membership's permissions allow |
| `src/api` | The browser's API client, the in-memory CSRF token, sign-in links and sign-out |
| `src/components/live` | The live app's pages, on the server's answers, with no sample data |
| `src/components/settings/SettingsFrame.tsx`, `layout.tsx`, `links.tsx`, `src/lib/settings-sections.ts` | The Settings dialog's frame, sections and layout, shared by the preview and the live app; they hold no sample data |
| `src/preview` | Route records, settings locations and search, providers, the per-tab preview store |
| `src/fixtures` | Typed sample data and the settings registry |
| `src/lib` | Device preferences (`af-web-prefs`), formatting |
| `e2e` | Playwright: navigation, interactions, settings, auth, journeys, accessibility (axe), responsive, isolation, what the /api proxy lets through, private gallery |
| `tests/unit` | Vitest unit tests |

Shared primitives live in `packages/ui` (`@agentforge/ui/react`, `workspace.css`, `components.css`);
this app overrides presentation in `src/app/globals.css` and never edits the shared tokens. See
[ADR-0030](../../docs/adr/ADR-0030-customer-web-workspace-foundation.md).

## Checks

```bash
pnpm --filter @agentforge/web lint
pnpm --filter @agentforge/web typecheck
pnpm --filter @agentforge/web test
pnpm --filter @agentforge/web build:preview
pnpm --filter @agentforge/web test:e2e        # desktop and mobile projects, port 3201
# an origin where nothing listens except e2e/forwarding.spec.ts, so no run reaches a backend:
AF_WEB_API_ORIGIN=http://127.0.0.1:3399 pnpm --filter @agentforge/web build:integrated
pnpm --filter @agentforge/web test:isolation  # no preview text in the integrated build; what the /api proxy lets through; port 3202
```

Set `PLAYWRIGHT_BASE_URL` to run against a server that is already up instead.

## Private screenshot gallery

```bash
GALLERY_BEFORE=<folder of earlier PNGs, optional> pnpm --filter @agentforge/web gallery
```

Writes PNGs, `manifest.json` and a clickable `index.html` to
`$GALLERY_ROOT/phase-3d/web/<commit>_<time>/`, where `GALLERY_ROOT` (required) is
a private folder outside the repository. Key screens lead; before/after pairs follow when `GALLERY_BEFORE` is set. That
folder is outside Git and holds sample data only. Visual acceptance is the owner's.

## Known limitations

- Preview state lives in the tab and resets on reload; device preferences live in this browser's
  storage until the 3A settings API exists.
- Sign-in shows GitHub and Google only, with their official marks; neither is a working
  integration (sample hand-off only).
- Voice uses the browser's on-device speech recognition only; browsers without it show "not
  available". Browser tests use stand-ins for recognition and the microphone, so real speech,
  on-device accuracy and real-browser permission prompts are not verified. Replies in Talk to
  AgentForge are scripted samples. Production voice is open (ADR-0039, Proposed).
- The inline pre-paint theme script needs `'unsafe-inline'` in the CSP until 3D-4 introduces nonces.
- Automated accessibility checks cover a subset of WCAG 2.2 AA. No manual screen-reader pass.
- Chromium only in the browser checks. English only.
