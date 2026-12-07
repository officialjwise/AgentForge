# Changelog

All notable changes to AgentForge are recorded here. Entries describe what was actually
delivered and verified, never what is planned. Dates are ISO 8601. Versions follow SemVer once
releasable artifacts exist; until then entries are grouped by phase.

## [Unreleased]

### Phase 0A: public website and repository initialization (2026-12-06)

Added

- Monorepo foundation: pnpm workspaces, Node 22, strict TypeScript, Prettier, EditorConfig,
  ignore rules and a GitHub Actions workflow for the website and design tokens.
- `packages/ui`: framework-neutral design tokens (CSS custom properties plus a typed mirror),
  WCAG contrast tests, and the provisional AgentForge mark and app icon.
- `apps/website`: the public multipage website (Next.js App Router, React, Tailwind CSS) with
  home, platform, agents, IDE, CLI, cloud, DevSecOps, forensic readiness, enterprise, pricing,
  download, docs, changelog, blog, contact, support, trust, status, legal and account entry
  pages. Every capability carries an availability label; every mock UI is labeled as a concept
  preview or illustrative demo. No downloads, accounts, checkout, forms or analytics.
- Visual enhancement pass (owner brief): a homepage story in a fixed order (what it is, why it is
  different, the Forge IDE story, agent roles, lifecycle, design studio, governance, evidence,
  surfaces, backends, security), a multi-device showcase, an animated Forge IDE demo, an agent
  roles orbit around the agent core, a design studio demo (spec, architecture, data model,
  wireframes, refined interface with a comparison slider), a pipeline terminal with Terminal,
  Tests, Logs and Evidence tabs, ForgeSensor and ForgeForensics concept previews with simulated
  data badges, micro-interactions (spotlight cards, magnetic primary actions, scroll reveals,
  animated menus) and a 16-group footer. All previews use synthetic data and local state, pause
  offscreen, have pause controls and render a complete static state under reduced motion.
- `/company` and `/docs/api` pages so that every footer link points to a real page, plus a
  branded error boundary.
- Unit tests (Vitest), end-to-end, demo, accessibility (axe, WCAG 2.2 AA tags) and screenshot
  suites (Playwright). Evidence in `docs/evidence/phase-0a/`.
- CI dependency audit (`pnpm audit --audit-level high`) in the website job.
- Engineering documentation: SRS, architecture, ADRs, threat model, traceability, planning,
  operations (including the local Linux validation lab), commerce boundaries and design brief.
- Independently executable prompts for every phase and subphase in `prompts/`, including
  `prompts/00a-public-website-first.md`.
- Planning records (`docs/planning/`), the session handoff template and the first handoff.

Changed

- `docs/api/conventions.md`: 64-bit values (sequences, epochs, nanosecond clocks, cgroup IDs) are
  decimal strings, matching the 0B and 2A prompts.
- SRS FR-WEB-026: canonical links only when an owner-approved origin is configured.

Fixed (design and accessibility review, before merge)

- Four horizontally scrolling tables are now keyboard-focusable named regions, and the axe suite
  also runs at 390 px (8 serious `scrollable-region-focusable` findings at 390 px, now 0).
- First visit follows the operating system color scheme instead of always dark.
- Escape returns focus to the control that opened a menu; the open mobile menu makes the rest of
  the page inert and locks scrolling, and closes itself at the desktop breakpoint.
- Every concept preview is a named group described by its visible label, checked on every route.
- A demo's Pause control pauses every animation inside it; decorative loops outside demos stop
  within five seconds.
- Tokens: `tokens.ts` mirrors every CSS custom property, adds breakpoints, evidence-source colors
  and reduced-motion values; tests compare whole blocks and check focus-ring and source-color
  contrast in both themes (40 token tests).
- CSP uses `form-action 'none'`; indexing needs both the indexing flag and an approved origin;
  hero actions use the required labels; footer links skip prefetch; the docs sidebar collapses
  into a disclosure below 1024 px; link-status colors corrected; unused code removed.

Not included

- No native code, services, infrastructure, model calls, billing or deployments. Those begin in
  Phase 0B and later phases after owner review.
