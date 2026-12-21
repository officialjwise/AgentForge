# @agentforge/web

The AgentForge customer workspace (Phase 3D). **Status: 3D-1 shell and 3D-2 fixture previews, local only.** Every screen runs on typed synthetic data and carries an "Isolated fixture preview" label. There is no sign-in, no backend call and no saved server state. Nothing here is an integration test. Integration with the real API is 3D-4 and needs 3A and 3B.

It is not the public website (`apps/website`) and not the staff console (`apps/admin`, 3E).

## Run

```bash
pnpm install --frozen-lockfile
pnpm --filter @agentforge/web dev        # http://localhost:3200
# or the production build:
pnpm --filter @agentforge/web build && pnpm --filter @agentforge/web start
```

## Routes

| Route | Content | Data |
|---|---|---|
| `/` | Home: recent projects, one clear action, invitations and attention items only when data backs them, first-time empty state | fixture |
| `/projects` | Searchable, filterable, sortable, paginated table with long-value handling | fixture |
| `/projects/new` | Project form: validation summary, live re-validation, pending state, duplicate-submit protection, unsaved-change warning | fixture (submit does nothing and says so) |
| `/members` | Members, invitations, invite form, role-change confirmation with impact | fixture |
| `/settings` | Personal preferences (really persisted in this browser), inherited organization value, higher-priority restriction, platform lock, simulated rejection | personal preferences: browser storage; the rest: fixture |
| `/organization/policy` | Permission-denial view for a member; read-only limits for an admin | fixture |

Preview controls (`?as=owner|admin|member`, `?state=populated|empty|loading|error`) pick the synthetic role and data state. They are URLs on purpose so a screenshot or link reproduces a state. They are not authorization.

## Layout

Three layouts follow the design: an expanded sidebar at 1024 px and wider (an icon rail when the personal preference `ui.sidebar.collapsed` is set), an icon rail from 768 to 1023 px with labels as tooltips and accessible names, and a labelled drawer below 768 px.

## Structure

| Path | Purpose |
|---|---|
| `src/app` | Routes. `(workspace)` holds the shell layout and the screens |
| `src/components/shell` | Sidebar, drawer, top bar, preview bar, theme script |
| `src/components/screens` | Screen components |
| `src/data` | The single data seam. Only this module imports `src/fixtures` |
| `src/fixtures` | Typed synthetic data and the settings registry |
| `src/lib` | Preferences store, settings rules, preview controls, formatting |
| `src/messages` | Shared message resources |
| `e2e` | Playwright: navigation, interactions, accessibility (axe), responsive, private gallery |
| `tests/unit` | Vitest unit tests |

Shared primitives live in `packages/ui` (`@agentforge/ui/react`, `workspace.css`, `components.css`). See [ADR-0030](../../docs/adr/ADR-0030-customer-web-workspace-foundation.md).

## Checks

```bash
pnpm --filter @agentforge/web lint
pnpm --filter @agentforge/web typecheck
pnpm --filter @agentforge/web test
pnpm --filter @agentforge/web build
pnpm --filter @agentforge/web test:e2e   # serves the production build on port 3201
```

## Private screenshot gallery

```bash
pnpm --filter @agentforge/web build && pnpm --filter @agentforge/web gallery
```

Writes PNGs, `manifest.json` and a clickable `index.html` to
`$GALLERY_ROOT/phase-3d/web/<commit>_<time>/`, where `GALLERY_ROOT` (required) is
a private folder outside the repository. That folder is outside Git. It holds synthetic data only. Visual acceptance is the
owner's.

## Known limitations

- Personal preferences live in this browser's storage until the 3A settings API exists.
- The inline pre-paint theme script needs `'unsafe-inline'` in the CSP until 3D-4 introduces nonces.
- Automated accessibility checks cover a subset of WCAG 2.2 AA. Manual screen-reader and zoom checks are not done.
- Only English. Copy for the shell is in `src/messages/en.ts`, the seam for localization.
