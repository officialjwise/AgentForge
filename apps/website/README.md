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

Home, `/product` with agents, ide, cli, cloud, devsecops and forensics sub-pages, `/enterprise`,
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
| Forge IDE story (task, plan, edits, terminal, tests, approval) | `demos/forge-ide/` | Illustrative demo |
| Multi-device story (monitor, laptop, phone) | `demos/DeviceShowcase.tsx` | Concept preview |
| Agent roles orbit | `demos/AgentOrbit.tsx` | Concept preview |
| Design studio (spec, architecture, data model, wireframes, refined UI) | `demos/design-studio/` | Illustrative demo |
| Pipeline terminal (terminal, tests, logs, evidence tabs) | `demos/PipelineTerminal.tsx` | Illustrative demo |
| ForgeSensor console and ForgeForensics workbench | `demos/forensics/` | Concept preview plus "Simulated telemetry" or "Synthetic case" |

Every auto-playing preview has a pause control, pauses offscreen and shows a complete static state
under `prefers-reduced-motion` or without JavaScript. The component inventory is in
`docs/design/component-inventory.md`.

## Client components

Every route is prerendered as static HTML. Client-side JavaScript exists only for the components
below (NFR-WEB-006). Everything else is a server component.

| Area | Client components | Why it needs the browser |
|---|---|---|
| Layout | `layout/SiteHeader.tsx`, `layout/ThemeToggle.tsx`, `layout/InteractionLayer.tsx`, `ui/MotionToggle.tsx` | Mobile menu, theme choice stored in `localStorage`, pointer effects and scroll reveals, motion preference |
| Error boundary | `app/error.tsx` | Next.js requires error boundaries to be client components |
| Demos | `demos/AgentOrbit.tsx`, `ApprovalDemo.tsx`, `BackendSwitcher.tsx`, `CliDemo.tsx`, `DeviceShowcase.tsx`, `EvidenceTimeline.tsx`, `LifecycleDemo.tsx`, `PipelineTerminal.tsx`, `design-studio/DesignStudioDemo.tsx`, `forensics/ForensicsShowcase.tsx`, `forensics/InvestigationWorkbench.tsx`, `forensics/SensorConsole.tsx`, `forge-ide/ForgeIdeDemo.tsx` | Local UI state, tabs and timed story steps |
| Docs | `docs/DocsSearch.tsx`, `docs/DocsSidebar.tsx` | Client-side search over the prerendered docs index, active-page highlighting |
| Download | `download/DownloadSelector.tsx` | Platform and architecture selection (every target shows its real, unavailable state) |
| Hooks | `hooks/useHydrated.ts`, `useInView.ts`, `useReducedMotion.ts`, `useStoryClock.ts`, `useTabs.ts` | Shared browser-only logic for the components above |

Run `grep -rl '"use client"' apps/website/src` to check this list against the code.

## Known limitations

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
