# AgentForge public website

The public commercial website for AgentForge, built in Phase 0A. It is a static-first Next.js
App Router site with original brand, design tokens, interactive concept demos and honest
availability labels. It is not the authenticated Forge Web workspace.

## Run it

From the repository root (Node 22.22.2 or newer on the 22 line, pnpm 10 through Corepack):

```bash
corepack enable
pnpm install
pnpm dev            # http://localhost:3000 with hot reload
```

Production preview, which matches what the tests exercise:

```bash
pnpm build && pnpm start   # http://localhost:3000
```

## Checks

| Check | Command |
|---|---|
| Format | `pnpm format:check` |
| Lint | `pnpm --filter @agentforge/website lint` |
| Types | `pnpm --filter @agentforge/website typecheck` |
| Unit and component tests | `pnpm --filter @agentforge/website test` |
| Build | `pnpm build` |
| Browser install (once) | `pnpm --filter @agentforge/website exec playwright install chromium` |
| Navigation, interaction and accessibility | `pnpm --filter @agentforge/website exec playwright test --project=desktop --project=mobile` |
| Screenshots | `pnpm --filter @agentforge/website screenshots` |

The Playwright config builds nothing itself. It starts `next start` on port 3100, so run
`pnpm build` first. Set `PLAYWRIGHT_BASE_URL` to test a server you already started.

## Environment variables

None are required. Two optional variables control indexing, and both default to off:

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | Owner-approved canonical origin. Without it, no canonical URLs are emitted, and `sitemap.xml` and metadata fall back to the local preview origin `http://localhost:3000`. |
| `NEXT_PUBLIC_SITE_INDEXABLE` | Set to `true` only for an approved public launch, together with `NEXT_PUBLIC_SITE_URL`. Indexing needs both: otherwise every response carries `X-Robots-Tag: noindex, nofollow`, every page has a `noindex` robots meta tag and `robots.txt` disallows all. The condition lives in `src/lib/site.ts` and is repeated in `next.config.ts`. |

## Routes

Home, `/product` with projects, agents, ide, cli, integrations, deploy, cloud, devsecops and
forensics sub-pages, `/enterprise`,
`/pricing`, `/download`, `/docs` (8 pages with client-side search, including `/docs/api`),
`/changelog`, `/blog` (2 posts), `/company`, `/contact`, `/support`, `/signin`, `/early-access`,
`/trust`, `/status`, `/legal/privacy`, `/legal/terms`, `/legal/notices` and a `/brand` page with
the provisional brand guidelines. `/brand` is linked from the footer's Resources group for the
owner design review, but it is always `noindex`, left out of the sitemap and disallowed in
`robots.txt` after launch; Phase 14A decides whether it stays linked. The full registry lives in `src/content/routes.ts`; the site
map is in `docs/commerce/site-map.md`.

## Concept previews

All previews run on local UI state with synthetic data. None calls a backend, and each carries a
visible label.

| Preview | Component | Label |
|---|---|---|
| Project workspace (board, timeline, activity, AI summary; planned for a later phase) | `demos/workspace/` | Concept preview |
| Forge IDE story (task, plan, edits, terminal, tests, approval) | `demos/forge-ide/` | Illustrative demo |
| ForgeMCP governed tool call and tool families | `demos/ToolCallDemo.tsx` | Illustrative demo |
| ForgeDeploy release pipeline, environments, history and local rollback | `demos/DeployFlowDemo.tsx` | Illustrative demo |
| Multi-device story (monitor, laptop, phone) | `demos/DeviceShowcase.tsx` | Concept preview |
| Agent roles orbit | `demos/AgentOrbit.tsx` | Concept preview |
| Design studio (spec, architecture, data model, wireframes, refined UI) | `demos/design-studio/` | Illustrative demo |
| Pipeline terminal (terminal, tests, logs, evidence tabs) | `demos/PipelineTerminal.tsx` | Illustrative demo |
| ForgeSensor console and ForgeForensics workbench | `demos/forensics/` | Concept preview plus "Simulated telemetry" or "Synthetic case" |
| Product film | `film/FilmPlayer.tsx` | Concept preview |

Every auto-playing preview has a pause control, pauses offscreen and shows a complete static state
under `prefers-reduced-motion` or without JavaScript. Scripted demos use state and CSS transitions,
not keyframe entrances: a paused or finished preview pauses every keyframe animation inside it, so
an entrance animation would leave new content invisible. The component inventory is in
`docs/design/component-inventory.md`.

The workspace, tool call, release and film previews read one synthetic story from
`src/content/story.ts` (also used by the film). The homepage follows the lifecycle: film, why,
lifecycle, plan, agents, design, build, tools, governance, deliver, evidence, surfaces.

### Capability language

Public copy and demo data say what the platform does, not how it is built: no programming
languages, kernel mechanisms, databases or frameworks of AgentForge itself. Names of things a
customer connects to or runs on (GitHub, Docker, Kubernetes, AWS, VS Code, Linux as a platform),
open standards and third-party notices stay. `tests/unit/platform.test.tsx` scans `src/` for the
terms and fails on a new one; its short allowlist states the reason for each remaining line.
The 20 platform modules and their one-line responsibilities are in `src/content/modules.ts`.

## Client components

Every route is prerendered as static HTML. Client-side JavaScript exists only for the components
below (NFR-WEB-006). Everything else is a server component.

| Area | Client components | Why it needs the browser |
|---|---|---|
| Layout | `layout/SiteHeader.tsx`, `layout/ThemeToggle.tsx`, `layout/InteractionLayer.tsx`, `ui/MotionToggle.tsx` | Mobile menu, theme choice stored in `localStorage`, pointer effects and scroll reveals, motion preference |
| Error boundary | `app/error.tsx` | Next.js requires error boundaries to be client components |
| Demos | `demos/AgentOrbit.tsx`, `ApprovalDemo.tsx`, `BackendSwitcher.tsx`, `CliDemo.tsx`, `DeviceShowcase.tsx`, `EvidenceTimeline.tsx`, `LifecycleDemo.tsx`, `PipelineTerminal.tsx`, `design-studio/DesignStudioDemo.tsx`, `forensics/ForensicsShowcase.tsx`, `forensics/InvestigationWorkbench.tsx`, `forensics/SensorConsole.tsx`, `forge-ide/ForgeIdeDemo.tsx`, `workspace/ProjectWorkspaceDemo.tsx`, `ToolCallDemo.tsx`, `DeployFlowDemo.tsx` | Local UI state, tabs and timed story steps |
| Product film | `film/FilmPlayer.tsx` | Muted playback when in view, pause, "Watch with sound"; the video gets its source only when playback starts |
| Docs | `docs/DocsSearch.tsx`, `docs/DocsSidebar.tsx` | Client-side search over the prerendered docs index, active-page highlighting |
| Download | `download/DownloadSelector.tsx` | Platform and architecture selection (every target shows its real, unavailable state) |
| Hooks | `hooks/useHydrated.ts`, `useInView.ts`, `useReducedMotion.ts`, `useStoryClock.ts`, `useTabs.ts` | Shared browser-only logic for the components above |

Run `grep -rl '"use client"' apps/website/src` to check this list against the code.

## Product film

The film is the homepage hero's visual (`components/sections/FilmSection.tsx`, `id="film"`). It
plays the files in `public/media/explainer/`, rendered from the Remotion source in `apps/explainer`
(see its README). `src/content/film.ts` is the only place for file names, sizes, duration and the
transcript.

`FilmPlayer` has four modes:

| Mode | When | What the visitor gets |
|---|---|---|
| idle | Before anything plays | Poster and a play button. No media file is requested. |
| ambient | At least 40% of the player is on screen, the page is visible, and the visitor has not asked for reduced motion or data saving and is not on a 2G or 3G connection | Muted playback with captions on, a "Watch with sound" button, a Pause/Play button (WCAG 2.2.2) and a status line, in a bar under the picture. No native controls. |
| engaged | The visitor pressed play, "Watch with sound" or the muted picture | Restart from the beginning with sound, native controls (keyboard, fullscreen, captions), focus on the video. |
| ended | The muted run finished | Poster and "Watch again with sound". |

- Sound never starts without a click or key press. Browsers allow only muted playback to start by
  itself; if a browser refuses even that, the poster and play button stay.
- Playback pauses when less than a quarter of the player is on screen (not in fullscreen) or the
  tab is hidden. Only the muted run resumes by itself, and only if the visitor did not pause it.
- Viewports narrower than 768 CSS px get the 720p MP4, others the 1080p MP4; browsers without
  H.264 get the WebM (`pickFilmSource`). The production master is never served.
- The player is never taller than the window minus 300 px, so the picture and its controls fit
  on screen and enough of it shows under the headline for playback to start on arrival.
- The transcript must match the captions; a unit test compares them. Re-render with
  `pnpm --filter @agentforge/explainer render`.

## Known limitations

- The product film is served from the site's own origin. A first visit with motion allowed
  starts streaming it without sound, so views count against the hosting plan's bandwidth
  (see `src/content/film.ts` for the file sizes). Visitors who ask for reduced motion or data
  saving download nothing until they press play.
- Project management and collaboration (`/product/projects`) is a concept for a later development
  phase. It has no phase number on the roadmap yet.
- The workspace, tool call and release sections are long on a phone (about 2,300 to 2,800 px
  each at 390 px); the board stacks its columns instead of scrolling sideways.
- Sign-in, early access, contact and support explain that they are not available yet. Nothing
  collects personal data.
- Downloads list planned targets with a disabled button. No artifact exists.
- Status shows no live data because no monitored service exists yet.
- Legal pages are drafts pending legal review.
- The reference sites (linear.app, cursor.com and the ForgeSensor and ForgeForensics references)
  could not be reached from the cloud session. The reference study records general principles
  only and makes no claims about pages that were not loaded. A live comparison is the first step
  of the next local session.

See `docs/evidence/phase-0a/README.md` for the verification record and `CLAUDE.md` in this
folder for contributor rules.
