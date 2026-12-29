# ADR-0030: Customer web workspace foundation and shared workspace primitives

| Field | Value |
|---|---|
| Status | Proposed (written by the Phase 3D-1 session; acceptance is the owner's) |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3D-1 session (`feat/3d-customer-web`) |
| Finalize in | Phase 3D-3 (settings over the 3A registry contract) and Phase 3D-4 (BFF integration, CSP nonces, session handling) |
| Related | [ADR-0005](ADR-0005-shared-design-tokens.md) (this record is the successor ADR it asks for in section 5); [ADR-0018](ADR-0018-platform-configuration-and-versioned-activation.md) (Accepted for development only since 2026-12-29; fit recorded below); design specification `docs/design/phase-3-dashboards.md` (recorded in coordination records not yet published); prompt 3D `prompts/03d-customer-web-workspace.md` (recorded in coordination records not yet published); [prompt 11A](../../prompts/11a-design-system-forge-web.md) |
| Records cited | Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published |

## Context

Phase 3D builds the authenticated customer workspace (`apps/web`) and Phase 3E the staff console (`apps/admin`). The design specification asks for one shared visual system, owned by 3D, with a semi-dark AI engineering look, shared accessible primitives, typed settings keys and isolated fixture previews while the backend does not exist. ADR-0005 kept `packages/ui` free of components and promised a separate ADR that decides how React is declared and where components live. The public website must stay independent and unchanged.

## Decision

### 1. `packages/ui` gains a workspace surface, a component stylesheet and a React subpath, and nothing else changes

| Export | Content |
|---|---|
| `@agentforge/ui/workspace.css` | An opt-in override of the dark theme for authenticated products, active only under `html[data-surface="workspace"]`: a lighter graphite canvas and charcoal panels (no near-black expanses), soft white text, a violet accent fill, and shell geometry and density variables (`comfortable`, `compact`). The light theme keeps the warm neutral values. |
| `@agentforge/ui/components.css` | Plain CSS classes (`af-*`) for buttons, panels, badges, alerts, form fields, switch, segmented control, table, empty state, skeleton, dialog and the fixture label. Only tokens supply color, radius, spacing, focus ring and motion. |
| `@agentforge/ui/react` | React primitives that produce those classes. React is an optional peer dependency (`^19`), declared for this subpath only. Token-only consumers import nothing from it. |

The existing exports (`tokens.css`, `tokens`, `brand/*`) and their values are untouched. The website does not set `data-surface`, does not import the new files, and still resolves exactly the same tokens. Plain CSS (not Tailwind classes inside the package) keeps the primitives usable by consumers without Tailwind, such as extension webviews, and avoids a Tailwind source-scanning contract between the package and its apps.

This partly supersedes ADR-0005 rule 4 (no peer dependencies) for the `./react` subpath, as ADR-0005 section 5 anticipated. The package still imports nothing from `apps/*`.

### 2. Accessibility and behavior live in the primitives

Status badges always carry text and, for status tones, an icon (color is never the only cue). Fields link label, hint and error with `aria-describedby` and `aria-invalid`. A pending button swallows further activations (duplicate-submit protection) and reports `aria-busy`. Dialogs use the native `<dialog>` element, so the browser traps focus, makes the page inert, closes on Escape and the component returns focus to the opener. Tables sit in a labelled, keyboard-focusable scroll region. Contrast of every workspace surface and role is checked by `packages/ui/test/workspace.test.ts` against the same targets as the brand themes.

### 3. `apps/web` is a Next.js App Router app that reads data through one seam

- The shell (collapsible sidebar, tablet icon rail, labelled mobile drawer, top bar with breadcrumbs, theme and density) is app code in `apps/web/src/components/shell`.
- Screens read through `src/data` only. Today `src/data` returns typed synthetic fixtures from `src/fixtures`, which is the only module that imports them. 3D-4 replaces the body of `src/data` with calls to the backend-for-frontend; screens and types do not change. A screen on the fixture path is labelled "Isolated fixture preview" and never counts as an integration test.
- The fixture role and data state (`?as=`, `?state=`) are URL parameters that select canned data. They are not a permission mechanism. Real authorization is the server's (3B). They disappear with the fixtures.
- Navigation lists only destinations that work.

### 4. Personal preferences are layered, with a stand-in store

Effective value = built-in default < organization layer < personal override, resolved by one function (`effectivePrefs`). The stand-in store keeps only the user's explicit overrides in `localStorage` (`af-web-prefs`) under the namespaced keys of the design (`ui.theme`, `ui.density`, `ui.sidebar.collapsed`, `tables.defaultPageSize`); a missing key means "inherited" and an explicit `false` is an override. A pre-paint script applies the stored theme, density and sidebar state, so there is no flash. When the 3A settings API exists, the server becomes the source of truth and this store becomes a cache. Key names do not change. Nothing in it is a secret, a policy or a role decision.

### 5. Settings fit with ADR-0018, recorded and not declared accepted

The fixture registry (`src/fixtures/settings.ts`) carries the fields the interface needs from a registry row (key, description, type, unit, allowed values or bounds, default, owner, permitted scopes, writers per scope, change effect, layers, restriction). `src/lib/settings.ts` implements effective-value resolution with locks flowing down, a rule-ordered `evaluateChange` (scope, role, lock, stale revision, shape, higher-priority bound) and registry hygiene checks. These are the rules the server must enforce; the client only displays outcomes, and the fixture screens label a rejection "simulated server response". The versioned activation, history and rollback of ADR-0018 are administrator features (3E) and are not built here. Whether the 3A contract matches this shape is decided when 3D-3 reads it.

### 6. Content security policy

The app serves `default-src 'self'`, `connect-src 'self'` and `frame-ancestors 'none'`, `no-store` caching and `noindex`. Scripts allow `'unsafe-inline'` because Next.js bootstrap scripts and the pre-paint script need it without nonces. Nonces, session cookies and the BFF are 3D-4 work, and CSP and session changes are an `opus` `xhigh` escalation trigger in the 3D prompt.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Change the brand dark tokens to the semi-dark values | Would alter the public website, which must stay independent and unchanged. A scoped surface keeps one token source and two looks. |
| Components as Tailwind class strings inside `packages/ui` | Needs a Tailwind source-scanning contract between package and apps and excludes non-Tailwind consumers. |
| A third-party component library | Brings its own visual identity and license terms; the constitution asks for an original, owned design system. |
| Per-user preferences in a cookie | The server would read them on every request for no benefit before 3A, and a cookie is a larger privacy surface than a UI-only `localStorage` stand-in. |
| Role and state from a cookie or header in fixture mode | Looks like authentication and could be mistaken for it. URL parameters are visibly not a security control. |

## Consequences

### Positive

- One visual system for 3D, 3E and later Forge Web (11A), with the website untouched.
- Screens and states can be reviewed visually now, and the same screens work against the real API when 3D-4 swaps the data seam.
- The settings rules are unit-tested before the backend exists.

### Negative and risks

- Fixture-mode preferences live in one browser and do not sync (labelled on the settings screen).
- A pre-paint inline script and `'unsafe-inline'` remain until nonces are introduced (3D-4).
- The workspace palette and primitives are provisional until Daniel's visual review. Brand approval (OD-02) is not closed by this ADR.
- `packages/ui` now has a React peer dependency on one subpath; a bundler that tree-shakes poorly could pull it into a token-only consumer. The website does not import the subpath, and its build is checked after every `packages/ui` change.

## Revision note, 2026-12-21: navigation, Settings dialog and sign-in design

Written by the Phase 3D session after Daniel's browser review. It changes presentation inside
`apps/web` only; the decisions above stand, and the status stays Proposed.

- The sidebar has five primary entries (New task, Search, Projects, Agents, More), a grouped More
  menu, pinned and recent lists and one account area. A persistent top-left toggle collapses it to
  a rail; the choice is a device preference (`ui.sidebar.collapsed`).
- Settings, people, usage and billing open in one Settings dialog over the current page, addressed
  by `?settings=` in the URL; the former routes redirect to it. Organization rows keep the
  inherited, overridden and locked states of section 5.
- Sign in and account screens use a full-page split layout. Identity providers come from typed
  configuration; none is live, and providers without an approved brand asset show text only.
- `packages/ui` tokens are unchanged; the overrides live in `apps/web/src/app/globals.css`.

Details: [apps/web/docs/workspace-preview.md](../../apps/web/docs/workspace-preview.md).

## Revision note, 2026-12-21 (second): More overlay, Home, voice, providers and a new account

Written by the Phase 3D session after Daniel's second design review. Presentation and preview
behaviour inside `apps/web` only; the decisions above stand, and the status stays Proposed.

- More is a modal overlay (native `<dialog>`, blurred backdrop) with the four groups in a grid,
  instead of a menu. Sidebar icons, labels and rows are larger; the width tokens are unchanged.
- Home keeps only the composer. What needs attention and the recent tasks move to an inbox drawer
  opened from the top bar or from a one-line notice. The composer's options become menu pickers.
- Search is a titled dialog with type filters, recents and key hints.
- Identity providers are GitHub and Google only, with their official marks in `apps/web/public/brand`
  ([provenance](../../apps/web/docs/brand-assets.md)). Neither is live.
- Voice (dictation and a sample conversation) runs on the device only; the production decision is
  [ADR-0039](ADR-0039-voice-interaction-customer-workspace.md) (Proposed, number provisional).
- The preview opens as a new, empty account. A device-level **Sample data** switch loads the sample
  organizations; the browser tests run with it on. A new organization is no longer forced into the
  empty data state, so what you create in it appears.
- `packages/ui` is unchanged. Shared components are coordinated with the staff console under
  DC-WEB-002 ([review](../../apps/web/docs/shared-components-review.md)); nothing moved into
  `packages/ui` in this revision.

## Verification

`pnpm --filter @agentforge/ui test` and `typecheck`; `pnpm --filter @agentforge/web lint`, `typecheck`, `test`, `build`; Playwright navigation, interaction, responsive and axe specs in both themes; the website's own lint, typecheck, test and build. The results are in [docs/evidence/phase-3d/README.md](../evidence/phase-3d/README.md).

## Owner decisions pending

- Visual acceptance of the workspace palette and layout, from the private gallery.
- Acceptance of this ADR, including the React peer dependency on `@agentforge/ui/react`.
