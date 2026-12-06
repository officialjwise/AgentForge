# apps/website: scoped guidance

This file adds rules for the public website. The repository constitution in the root
`CLAUDE.md` still applies in full and wins on any conflict.

## What this app is

- The public commercial website for AgentForge (Phase 0A). It is not Forge Web, the
  authenticated engineering workspace planned for Phase 11, and it must never call product APIs,
  hold customer data or embed credentials.
- Static-first Next.js App Router. Every route is prerendered. Client components exist only for
  real interaction (menus, theme, demos, docs search, platform selector).

## Framework versions

Next.js 16, React 19, TypeScript 6 strict, Tailwind CSS 4, ESLint 10 flat config. Next 16 differs
from older versions you may remember: route `params` are async, global `PageProps<"/route">`
types come from `next typegen` (run by `pnpm typecheck`), and `sitemap.ts`/`robots.ts` use
`export const dynamic = "force-static"`. The exact docs for the installed version ship in
`node_modules/next/dist/docs/`. Read them instead of guessing.

## Honesty rules (non-negotiable)

- Every capability shown carries an availability from `src/content/types.ts`: `planned`,
  `in-development` or `available`. Nothing is `available` until it is verified and approved.
- Every mock UI carries a visible `PreviewLabel` ("Concept preview" or "Illustrative demo").
- No fake downloads, install commands, checkout, sign-in, sign-up, contact forms, status
  numbers, customer logos, testimonials, benchmarks, certifications or prices. Unit tests in
  `tests/unit/content.test.ts` enforce part of this; keep them passing and extend them.
- No external requests. The CSP sets `connect-src 'self'` and the e2e suite fails on any request
  to another origin. Fonts and icons are self-hosted packages.
- Private preview is `noindex` by default. Indexing and canonical URLs need both
  `NEXT_PUBLIC_SITE_INDEXABLE=true` and an owner-approved `NEXT_PUBLIC_SITE_URL`.

## Where things live

| Concern | Location |
|---|---|
| Routes and navigation registry | `src/content/routes.ts` (every page must be registered) |
| Typed content (pricing, roadmap, downloads, docs, blog, legal) | `src/content/` |
| Interactive demos (local UI state only) | `src/components/demos/` |
| Design tokens | `packages/ui/src/tokens.css` and `tokens.ts` (shared, framework-neutral) |
| Unit and component tests | `tests/unit/` (Vitest + jsdom) |
| Navigation, interaction, accessibility, screenshot tests | `e2e/` (Playwright) |

## React rules

- No `setState` inside effects (the React Compiler lint rule `react-hooks/set-state-in-effect`
  is on). Adjust state during render with a "previous value" pattern, or use
  `useSyncExternalStore` for browser-derived values.
- Respect `prefers-reduced-motion`. Animations are decorative and must not hide content.
- Tabs follow the WAI-ARIA tabs pattern with roving `tabIndex` and arrow, Home and End keys.

## Before you commit

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm --filter @agentforge/website exec playwright test --project=desktop --project=mobile
```

Refresh the screenshot evidence with `pnpm --filter @agentforge/website screenshots` when the
visual design changes, and update `docs/evidence/phase-0a/README.md` with what you actually ran.
