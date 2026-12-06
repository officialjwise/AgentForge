# Component inventory: AgentForge public website

Status: Phase 0A, provisional, pending owner design review. Last updated 2026-12-06.

This inventory lists every React component and hook in [`apps/website/src/components`](../../apps/website/src/components/) and [`apps/website/src/hooks`](../../apps/website/src/hooks/) as implemented on 2026-12-06: 47 component files and 5 hooks. For each it records the purpose, whether it renders on the server or the client, interaction and accessibility notes, and whether it is a candidate for the shared component library planned for Phase 11A (FR-BRD-006). Design tokens themselves live in [`packages/ui`](../../packages/ui/) and are described in the [brand guidelines](brand-guidelines.md).

## 1. Conventions

### Rendering

| Term used below | Meaning |
| --- | --- |
| Server | No `"use client"` directive and imported only by server components. Renders to static HTML at build time and ships no JavaScript of its own (NFR-WEB-006). |
| Client | Starts with `"use client"`. Hydrates in the browser because it holds state, timers or event handlers. |
| Shared | No directive, but imported by at least one client component, so its code also ships inside that client bundle. |

All content routes are prerendered. Client components exist only for real interaction: theme, navigation menus, demos, docs search and the download selector.

### Honesty components (FR-WEB-006, FR-WEB-007)

| Component | Rule |
| --- | --- |
| `PreviewLabel` | Every mock UI shows one, as visible text. Two kinds from [`src/content/types.ts`](../../apps/website/src/content/types.ts): `concept-preview` renders "Concept preview" (a design of a planned surface, not a screenshot) and `illustrative-demo` renders "Illustrative demo" (runs only in the browser with synthetic data). `withDisclaimer` adds the one-line explanation. |
| `SimulatedBadge` | Added on top of `PreviewLabel` wherever a view looks like telemetry or evidence. Current texts: "Simulated telemetry" (sensor console) and "Synthetic case" (investigation workbench). Dashed ember border so it reads differently from the solid preview label. |
| `StatusBadge` | Every capability carries one. Closed set `planned` ("Planned"), `in-development` ("In development", with a pulsing dot) and `available` ("Available"). Nothing on the site is `available` in Phase 0A. An optional `label` overrides the text, used for "In owner review" on Phase 0A itself. |

### Motion

- Scripted demos use the shared clock `useStoryClock` or a small local timer. Every clock ticks only while the demo is on screen (`useInView`), motion is allowed (`useReducedMotion`) and the visitor has not paused it.
- Every animation that starts on its own and runs longer than five seconds has a `MotionToggle` (Pause, Play or Replay; WCAG 2.2.2, FR-WEB-024).
- Under reduced motion, and before hydration, demos render a complete static state; chapter and step buttons still seek.
- Demos that also use CSS keyframe loops set `data-offscreen` on their root while off screen; a global rule then pauses every CSS animation inside.

### Interaction attributes (handled by `InteractionLayer`)

Server components opt into pointer effects with a class or attribute, so they do not need to become client components:

| Attribute | Effect | Used by |
| --- | --- | --- |
| `.spotlight` | A soft accent border and wash follow the pointer (`--mx`, `--my`) | `FeatureGrid`, `PricingCards`, cards in `HomeSections` |
| `data-magnetic` | The element drifts up to 5 px horizontally and 4 px vertically toward the pointer | Hero buttons, `CtaBand` primary button |
| `data-pointer-glow` | Sets `--gx`, `--gy` for a dot field revealed around the pointer | `Hero`, `CtaBand` |
| `data-reveal` | Fades and lifts into place once on first scroll into view | `SectionHeading` (h2 only), selected blocks in `HomeSections` |

Pointer effects run only for a fine mouse pointer with motion allowed, at most once per animation frame. Reveals hide content only after the inline theme script has set `data-js` and only when motion is allowed, so content is never hidden without JavaScript.

### Tabs

`useTabs` implements WAI-ARIA tabs with automatic activation and a roving tabindex (arrow keys, Home, End). `PipelineTerminal` and `ForensicsShowcase` use it. `BackendSwitcher` and `LifecycleDemo` carry their own copies of the same keyboard logic; see Section 11.

### Fixtures

Synthetic data lives in website-local content modules ([`src/content/`](../../apps/website/src/content/), for example `forensics-demo.ts`) and in [`forge-ide/script.ts`](../../apps/website/src/components/demos/forge-ide/script.ts). Nothing imports `packages/contracts` (FR-WEB-035).

## 2. Layout

| Component | Rendering | Purpose | Interaction and accessibility |
| --- | --- | --- | --- |
| `SiteHeader` | Client | Sticky header: wordmark home link, primary navigation, theme toggle, Sign in, Early access, mobile menu | Desktop (1024 px and up): Product and Developers open disclosure panels (`aria-expanded`, `aria-controls`), not ARIA menus. Escape and an outside click close them. Below 1024 px a menu button (`aria-expanded`) opens a full-height panel with its own `nav aria-label="Mobile"`; page scroll is locked while it is open. Current page links carry `aria-current="page"`. Gaps: Section 12. |
| `SiteFooter` | Server | Link groups from `footerNav`, private-preview note, ownership notice, `ThemeSelect` | Labelled `nav`; no social links unless `site.social` lists an approved account (none today) |
| `ThemeScript` | Server | Inline script that applies the theme before first paint and sets `data-js` | Storage key `af-theme`. A saved dark or light choice wins; otherwise it follows `prefers-color-scheme` (FR-WEB-023) and stores nothing |
| `ThemeToggle`, `ThemeSelect` | Client | Header icon button that switches dark and light; footer three-way selector (dark, light, system) | Header button is named by visually hidden text "Switch between dark and light theme". Footer options are `aria-pressed` buttons in a group labelled "Color theme"; icons are decorative. The footer also highlights the active option with CSS from `data-theme-pref`, so it is correct before hydration |
| `InteractionLayer` | Client | Event-delegated pointer and reveal effects (Section 1) | Renders nothing; skipped for touch and reduced motion |

## 3. UI primitives

| Component | Rendering | Purpose | Notes |
| --- | --- | --- | --- |
| `ButtonLink`, `buttonClasses` | Shared | Pill links styled as buttons. Variants `primary` (inverse surface), `secondary`, `ghost`, `accent`; sizes `sm` 32 px, `md` 40 px, `lg` 48 px high | Always a `Link`; the site has no submit buttons. Visible `:focus-visible` outline |
| `Callout` | Server | Bordered note with optional title. Tones `neutral`, `accent`, `warning` | Used for draft notices, limits and "stated plainly" boxes in 10 page files |
| `Container` | Server | Centered width wrapper: `default` 1200 px, `wide` 1320 px, `prose` 720 px | 20 px side padding, 32 px from 640 px |
| `Section`, `SectionHeading` | Server | Vertical rhythm (80 px, 112 px from 640 px), optional hairline divider, eyebrow, heading and lead | `aria-labelledby` ties the section to its heading. `SectionHeading` renders `h2` by default (`as="h1"` for page heroes) and only `h2` headings reveal |
| `StatusBadge` | Shared | Availability label (Section 1) | Dot is decorative; the text carries the meaning |
| `PreviewLabel` | Shared | Preview label (Section 1) | Rendered as a `p`; not yet referenced by the region's accessible name (Section 12) |
| `MotionToggle` | Client | Pause, Play or Replay control | Accessible name "Pause the lifecycle demo" and so on; the visible verb starts the name (WCAG 2.5.3) |
| `ScrollRegion` | Server | Focusable, named wrapper for tables that scroll horizontally on narrow screens | `role="region"`, `aria-label`, `tabIndex={0}`; used by the sensor, investigation, agent roles and plan comparison tables |

## 4. Page building blocks

| Component | Rendering | Purpose | Used on |
| --- | --- | --- | --- |
| `PageHero` | Server | Page `h1`, eyebrow, lead, optional `StatusBadge` and actions | 20 page files |
| `SplitSection` | Server | Sticky heading column beside content | `/company` |
| `DefinitionList` | Server | Capability list with `StatusBadge` per item | `/product` |
| `UnavailablePanel` | Server | Explains that sign-in, registration, contact or support is not available yet; "never collects input and never pretends a submission succeeded" (FR-WEB-012, FR-WEB-013) | `/signin`, `/early-access`, `/contact`, `/support` |

## 5. Home and shared sections

| Component | Rendering | Purpose | Notes |
| --- | --- | --- | --- |
| `Hero` | Server | Private-preview pill, `h1`, lead, "Explore product" and "Preview experience" actions, `ForgeIdeDemo` | `data-pointer-glow` dot field; buttons are `data-magnetic` |
| `HomeSections` | Server | Twelve exported home sections: `DifferenceSection`, `AgentsSection`, `LifecycleSection`, `DesignSection`, `GovernanceSection`, `EvidenceSection`, `SurfacesSection`, `BackendsSection`, `SecuritySection`, `StatusSection`, `PricingPreviewSection`, `FaqSection` | Each pairs a heading and copy with a demo, table or list. Render order is in the [design brief](design-brief.md#6-homepage-narrative-implemented-order) |
| `CtaBand` | Server | Closing call to action with a decorative `AgentCore` | Used on 10 routes |
| `Faq` | Server | Native `details` and `summary` disclosure | Keyboard and screen reader support come from the browser (FR-WEB-021) |
| `FeatureGrid` | Server | Divided list of capabilities with status, "deliberately not a grid of floating cards" | `.spotlight`; home, `/enterprise`, `/product/devsecops` |
| `PhaseList` | Server | Roadmap phases with status from `content/roadmap.ts` | Home (first seven phases), `/changelog` |
| `PricingCards` | Server | Free, Pro, Teams, Enterprise as planned tiers, no prices, no checkout (FR-WEB-011) | `headingLevel` prop keeps the outline correct on home (`h3`) and `/pricing` |

## 6. Brand and character

| Component | Rendering | Purpose | Notes |
| --- | --- | --- | --- |
| `Mark`, `Wordmark` (`Logo.tsx`) | Shared | The mark (glyph in `currentColor`, node in accent) and the "AgentForge" wordmark | Decorative unless `title` is passed; the header link carries the name "AgentForge home" |
| `AgentCore` | Shared | Original SVG agent head. Nine states: idle, thinking, planning, reading, coding, testing, reviewing, awaiting, done | Eye color carries the state; motion is secondary. With a `label` it is `role="img"`, without one it is `aria-hidden`. Used in `CtaBand`, `ForgeIdeDemo`, `AgentOrbit` and `/brand` |

## 7. Concept demos

All demos run on local state with bundled fixtures. None makes a network request (FR-WEB-008, FR-WEB-029).

| Component | Label | Motion | Interaction | Accessibility notes | Used on |
| --- | --- | --- | --- | --- | --- |
| `ForgeIdeDemo` | Illustrative demo | 46 s script in 7 chapters, 50 ms tick, plays once; `MotionToggle` | Chapter buttons seek; a local Approve or Deny step | Chapter list with `aria-current="step"`; approval request in `role="group"` named "Approval request (illustrative)"; the decision is announced by a `role="status"` message; a visually hidden paragraph summarizes the demo; `data-offscreen` | Home hero, `/product/ide` |
| `AgentOrbit` | Concept preview | Tours roles every 3.4 s, loops; `MotionToggle` | Role buttons select a role | `aria-pressed` buttons control a detail pane (`aria-controls`, `aria-live`) | Home, `/product/agents` |
| `LifecycleDemo` | Illustrative demo | Advances a stage every 6 s, loops; `MotionToggle` | Seven stage tabs | Vertical tablist (`aria-orientation`), arrows, Home, End; diagram is `role="img"` with a name | Home (`#lifecycle`), `/product` |
| `DesignStudioDemo` | Illustrative demo | 5 chapters of 7 s (35 s), plays once; `MotionToggle` | Chapter rail seeks; a range input compares wireframe and interface | `figure` with `figcaption`; slider has a real `label`; `data-offscreen` | Home |
| `views.tsx`, `Stockroom.tsx` | (inside `DesignStudioDemo`) | Driven by the parent clock | None | Decorative drawing marked `aria-hidden` or `role="presentation"` | Home |
| `ApprovalDemo` | Illustrative demo | None until the visitor acts | Approve, Deny, Reset | Result announced through `aria-live="polite"`; text says "Approved in this demo" | Home, `/product/agents` |
| `PipelineTerminal` | Illustrative demo | 20 s script, plays once; `MotionToggle` | Output tabs | `useTabs`; decorative glyphs hidden from assistive technology; test results also as a table with an `sr-only` caption; `data-offscreen` | Home, `/product/devsecops` |
| `CliDemo` | Illustrative demo | Typed lines; `MotionToggle` | None besides pause | A visually hidden paragraph summarizes the session for screen readers | Home, `/product/cli` |
| `BackendSwitcher` | Illustrative demo | None | Backend tabs | Own tablist implementation (arrows, Home, End) | Home, `/product/cloud` |
| `DeviceShowcase` | Concept preview | Four steps of 3.8 s (15.2 s), loops; `MotionToggle` | Step buttons seek | Step list with `aria-current="step"`; device art decorative; `data-offscreen` | Home |
| `DashboardDevices`, `WebScreen`, `PhoneScreen` | Concept preview | Static | None | Decorative device art beside a visible label | `/product/cloud` (and inside `DeviceShowcase`) |
| `highlight.tsx` | (helper) | None | None | Tokenizes code lines into syntax-colored spans for `ForgeIdeDemo` | Home, `/product/ide` |

## 8. Forensic previews

These are described in more depth in the [ForgeSensor and ForgeForensics design direction](forgesensor-forgeforensics-design-direction.md).

| Component | Labels | Motion | Interaction | Accessibility notes |
| --- | --- | --- | --- | --- |
| `ForensicsShowcase` | (wraps the three views) | None | Three tabs: Runtime sensor, Investigation, Provenance | `useTabs`, `aria-label="Forensic readiness views"` |
| `SensorConsole` | Concept preview, Simulated telemetry | Looping synthetic event stream, 900 ms per event; `MotionToggle` | Select a process in the ancestry tree | Process and destination lists are labelled; detail in `aria-live`; event table has an `sr-only` caption; `data-offscreen` |
| `InvestigationWorkbench` | Concept preview, Synthetic case | None | Source filters, star records, select a record | Filters and stars are `aria-pressed` buttons; record table has an `sr-only` caption; detail pane in `aria-live`; histogram is `aria-hidden` and summarized in text |
| `EvidenceTimeline` | Illustrative demo | None | Select an event | `aria-pressed` items, `aria-live` detail; each link shows `observed`, `corroborated`, `inferred` or `unknown` as text |
| `SimulatedBadge` | (badge) | None | None | Text carries the meaning; the dot is decorative |

## 9. Docs and download

| Component | Rendering | Purpose | Interaction and accessibility |
| --- | --- | --- | --- |
| `DocsSearch` | Client | Filters a build-time index of the docs pages in the browser | Labelled `type="search"` input (visually hidden label), result count announced through `aria-live`, results list labelled. Nothing is sent anywhere |
| `DocsSidebar` | Client | Docs section navigation | `aria-current="page"` on the open page; visible from 1024 px only (Section 12) |
| `DownloadSelector` | Client | Product, platform and channel choice with an honest unavailable state; the download button is permanently `disabled` (FR-WEB-010) | Three `fieldset` groups of native radio inputs with legends; summary in `aria-live`. Platform is pre-selected from the user agent in the browser only. Gaps: Section 12 |

## 10. Hooks

| Hook | Purpose | Notes |
| --- | --- | --- |
| `useStoryClock({ end, tick, loop, staticAt })` | Shared clock for scripted demos. Returns `t`, `setT` (seek), `mode` (`init`, `motion`, `static`), `motionState` and `toggle` for `MotionToggle`, plus a `ref` for visibility | Ticks only when hydrated, on screen, playing and motion is allowed. Static moment defaults to the end. `progress(t, from, to)` helper clamps to 0..1 |
| `useTabs(count, initial)` | WAI-ARIA tabs with automatic activation and roving tabindex | Returns `tabProps(i)` and `panelProps`; the single panel is focusable |
| `useInView(rootMargin)` | IntersectionObserver visibility flag | Used to pause timers and set `data-offscreen` |
| `useReducedMotion()` | Live `prefers-reduced-motion` value | Server snapshot is `true`, so the first render is the static state and nothing animates before hydration |
| `useHydrated()` | `false` during server render and hydration, `true` after | Avoids hydration mismatches in time-based demos |

## 11. Phase 11A promotion candidates

FR-BRD-006 asks for an accessible shared component library for Forge Web, the customer portal, the docs site, extension webviews and Forge IDE contributions. `packages/ui` stays framework-neutral (FR-BRD-003), so React components would go into a separate React package that consumes its tokens. Recommendation, in priority order:

| Promote | Why | Change on the way |
| --- | --- | --- |
| `useTabs` | Proven keyboard pattern needed by every product surface | Replace the duplicate handlers in `BackendSwitcher` and `LifecycleDemo` with it first; add vertical orientation as an option |
| `StatusBadge`, `PreviewLabel`, `SimulatedBadge` | The honesty vocabulary should look the same everywhere; Forge Web will need "Simulated" and coverage badges for real evidence views too | Take the label text as props or a typed dictionary instead of importing website content types; add a way to reference the label from the region's accessible name |
| `MotionToggle`, `useReducedMotion`, `useInView`, `useHydrated`, `useStoryClock` | Small, dependency-free and tested in demos | Keep `useStoryClock` only if product surfaces need scripted walkthroughs (onboarding); the other three are general |
| `ButtonLink` and `buttonClasses`, `Callout`, `Container` | Basic primitives | Add a real `<button>` variant, a disabled state and a loading state; product surfaces submit forms |
| `ThemeScript`, `ThemeToggle`, `ThemeSelect` | Same theme model across surfaces | Keep the first-visit `prefers-color-scheme` behavior and the no-storage-until-chosen rule |
| `Mark`, `Wordmark`, `AgentCore` | Brand assets used in product chrome and empty states | Wait for owner brand approval (OD-02) |
| Evidence link-status chip and gap marker from `EvidenceTimeline` and `InvestigationWorkbench` | Real investigation views in Phase 8B and 11A need them | Unify the color mapping first (Section 12) |

Keep website-only: `Hero`, `HomeSections`, `CtaBand`, `PricingCards`, `PageHero`, `UnavailablePanel`, `InteractionLayer` (marketing effects), every demo and every fixture. Product surfaces must show real state, not scripted stories.

## 12. Issues found in this review

These are recorded with severity and the requirement they touch in the [accessibility plan](accessibility-plan.md#7-known-issues-found-in-this-review). In short:

1. Four horizontally scrolling tables are not keyboard focusable at 390 px (axe `scrollable-region-focusable`, serious): the `SensorConsole` event table (home and `/product/forensics`), the agent roles table on `/product/agents` and the plan comparison on `/pricing`.
2. `DownloadSelector` draws its focus outline with `var(--af-color-focus)`, which is not defined; the token is `--af-color-border-focus`.
3. `ThemeScript` applies dark on a first visit instead of following `prefers-color-scheme` (FR-WEB-023).
4. `SiteHeader` does not return focus to the menu button when Escape closes a menu (FR-WEB-003 acceptance), and the mobile panel is not modal (focus can move behind it).
5. `PreviewLabel` is visible text but is not part of the preview region's accessible name or description, except in `DesignStudioDemo` (FR-WEB-007).
6. Link-status colors differ between `EvidenceTimeline` (observed green, corroborated blue) and `InvestigationWorkbench` (observed blue, corroborated green).
7. `DocsSidebar` is hidden below 1024 px; smaller screens rely on the docs index and footer to move between docs pages.
8. `Kbd` and the `.border-sweep` CSS animation are unused.
9. `DownloadSelector` maps every Mac user agent to Apple silicon; Intel Macs are pre-selected wrongly (user agents do not expose the CPU), which is harmless while nothing is downloadable but should be revisited in Phase 14D.

Resolution (main session, 2026-12-06): items 1 to 8 are fixed as recorded in [accessibility plan section 7.1](accessibility-plan.md#71-resolution-in-the-main-session-2026-12-06). `ScrollRegion` (server component, `ui/ScrollRegion.tsx`) and `previewRegionProps` (in `ui/PreviewLabel.tsx`) are new; `Kbd` and `.border-sweep` were removed. For item 9 the Mac and Windows pre-selection stays a guess, but the platform legend now tells the visitor to confirm the processor type, which browsers do not report reliably; Phase 14D revisits detection.
