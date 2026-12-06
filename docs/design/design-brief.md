# Phase 0A design brief: AgentForge public website

Status: Phase 0A, provisional, pending owner design review. Last updated 2026-12-06.

This brief records the positioning, audience, goals, visual direction and honesty rules behind the public website in [`apps/website`](../../apps/website/). It describes what is implemented, not a future plan. The source brief is the "Phase 0A, public website first" section of the root [`CLAUDE.md`](../../CLAUDE.md); the binding requirements are FR-WEB-001 to FR-WEB-037, NFR-WEB-001 to NFR-WEB-012 and FR-BRD-001 to FR-BRD-005 in [SRS-AF-001](../srs/SRS-AF-001.md).

Related design documents: [reference study](reference-study.md), [brand guidelines](brand-guidelines.md), [wireframes](wireframes.md), [component inventory](component-inventory.md), [accessibility plan](accessibility-plan.md), [performance budget](performance-budget.md), [ForgeSensor and ForgeForensics design direction](forgesensor-forgeforensics-design-direction.md). Verification evidence: [Phase 0A evidence](../evidence/phase-0a/README.md).

## 1. Positioning

| Item | Implemented value | Source |
| --- | --- | --- |
| Tagline (provisional) | "From idea to production, engineered with AI." | `site.tagline` in [`src/lib/site.ts`](../../apps/website/src/lib/site.ts) |
| One-line description | "AgentForge is a governed AI software engineering platform in development by J-Wise Tech Solutions. Agents plan, build, test, review, deploy and monitor software inside policy gates you control, and every action is designed to leave verifiable evidence." | `site.description` |
| Core claim | A governed lifecycle (requirements, architecture, UI, code, tests, review, delivery, operations) with deterministic policy, bound approvals and real execution | Home "Why AgentForge" section |
| Differentiator | Forensic readiness by design: links between task, model call, tool action, commit, artifact, deployment and runtime event, each labeled with how it was established | Home "Forensic readiness by design" section, `/product/forensics` |
| Contrast with the category | "Not another code generator." A six-row comparison of a typical code assistant and AgentForge's planned design | `DifferenceSection` in [`HomeSections.tsx`](../../apps/website/src/components/sections/HomeSections.tsx) |

Every positioning statement is phrased as design intent ("is designed to", "planned"), because in Phase 0A the website is the only delivered piece.

## 2. Audience

| Audience | What they need from the site | Where it is answered |
| --- | --- | --- |
| Individual software engineers | What the product does, which surfaces exist, what runs locally | Home, `/product/ide`, `/product/cli`, `/download`, `/docs` |
| Engineering managers and product owners | The lifecycle, approval gates, plan tiers | Home lifecycle and governance sections, `/product`, `/pricing` |
| DevOps, SRE and platform teams | Backends, isolation, delivery, supply chain | `/product/cloud`, `/product/devsecops`, `/docs/backends` |
| Security analysts, incident responders, forensic investigators | What evidence is planned, how integrity works, what is not claimed | `/product/forensics`, `/docs/evidence`, `/docs/coverage-limits`, `/trust` |
| Organization administrators and enterprise buyers | Identity, roles, audit, deployment models, status of each | `/enterprise`, `/trust`, `/pricing#compare` |

## 3. Goals for Phase 0A

1. Explain the product accurately: every capability carries an availability status and every mock UI carries a visible preview label (FR-WEB-006, FR-WEB-007).
2. Tell the story through the product, not through adjectives: interactive concept demos that run on local UI state only (FR-WEB-008, FR-WEB-009).
3. Establish an original, provisional brand and a framework-neutral token package in [`packages/ui`](../../packages/ui/) that Forge Web, the extension and Forge IDE can reuse later (FR-BRD-001 to FR-BRD-003).
4. Give every call to action an honest destination: sign in, early access, contact and support lead to pages that explain these are not available yet (FR-WEB-012, FR-WEB-013).
5. Meet the accessibility, privacy and performance targets in the NFR-WEB group, with measured evidence.

## 4. Non-goals and what Phase 0A is not

- **Not a product launch.** The site is a private preview: `robots.txt` disallows all, every response carries `X-Robots-Tag: noindex, nofollow` unless `NEXT_PUBLIC_SITE_INDEXABLE=true` and an approved `NEXT_PUBLIC_SITE_URL` are both set after owner approval (FR-WEB-028). It is not deployed anywhere; local preview only.
- **Not Forge Web.** The authenticated engineering workspace is `apps/web`, planned for Phase 11A. The website imports nothing from it and calls no product API (FR-WEB-001).
- **Not evidence that backends exist.** No identity, billing, download, status, support or forensic collection backend exists. The concept demos do not depict real events.
- **No data collection.** No forms that submit, no cookies, no analytics, no third-party requests (FR-WEB-013, FR-WEB-029, FR-WEB-030).
- **No prices, checkout, downloads or install commands** (FR-WEB-010, FR-WEB-011, FR-WEB-016).

## 5. Visual direction

| Principle | How it is implemented |
| --- | --- |
| Dark-first, graphite surfaces | Dark is the default theme. Surfaces step from `#08090b` to `#1c1d23`; elevation is expressed by lighter surfaces, not heavy shadows. See [brand guidelines](brand-guidelines.md#5-color). |
| Restrained violet accent | `--af-color-accent` (`#8f80ff` dark, `#5a46db` light) is reserved for emphasis, links, focus and live state. |
| A second, warm note | Ember (`#f0a35e` dark, `#9a4b0b` light) marks preview labels, simulated-data badges and evidence highlights only. |
| Balanced warm-neutral light theme | Light surfaces start at `#f8f7f4`, not pure white, with darker accent and status colors to keep AA contrast. |
| Editorial typography | Inter Variable with optical sizing and tight display tracking; JetBrains Mono for identifiers, labels and code. |
| Precise structure | Hairline borders (`--af-color-border`), divided lists and tables instead of floating card grids. `FeatureGrid` is "deliberately not a grid of floating cards". |
| Product-led illustrations | Original SVG, CSS and React concept previews of the planned IDE, CLI, lifecycle, design studio, approvals, sensor console and investigation workbench. No stock imagery and no raster assets. |
| Restrained motion | CSS keyframes and small React clocks, paused off screen and disabled under `prefers-reduced-motion`. No animation library. See [performance budget](performance-budget.md#5-decision-no-animation-library). |
| Subtle interaction quality | Pointer spotlight on cards, slight magnetic pull on primary buttons, a dot field revealed around the pointer in the hero, scroll reveals. All are attribute-driven and skipped for touch and reduced motion. |

Avoided on purpose: generic AI stock art, heavy glassmorphism, repeated card grids, gradients on body text, invented logos or metrics.

## 6. Homepage narrative (implemented order)

The order below is the actual render order in [`src/app/page.tsx`](../../apps/website/src/app/page.tsx).

| # | Section (component) | Heading | Concept preview or demo | Requirement |
| --- | --- | --- | --- | --- |
| 0 | `SiteHeader` | Product, Agents, Developers, Enterprise, Pricing, Docs; Sign in; Early access | None | FR-WEB-003 |
| 1 | `Hero` | "From idea to production, engineered with AI." Actions: "Explore product" (`/product`) and "Preview experience" (`#lifecycle`) | `ForgeIdeDemo` (Illustrative demo) | FR-WEB-002 |
| 2 | `DifferenceSection` | "Not another code generator." | Comparison table | FR-WEB-002 |
| 3 | `AgentsSection` | "A team of agents with real boundaries." | `AgentOrbit` (Concept preview) | FR-WEB-002 |
| 4 | `LifecycleSection` (`#lifecycle`) | "From an idea to production, one approved stage at a time." | `LifecycleDemo` (Illustrative demo) | FR-WEB-002, FR-WEB-008 |
| 5 | `DesignSection` | "Requirements, architecture and interface, approved before anything is built." | `DesignStudioDemo` (Illustrative demo) | FR-WEB-002 |
| 6 | `GovernanceSection` | "Agents propose. Policy decides. You approve what matters." | `ApprovalDemo` (Illustrative demo) | FR-WEB-002 |
| 7 | `EvidenceSection` | "Evidence an investigator can check, not just logs." | `ForensicsShowcase` (sensor console, investigation workbench, evidence timeline) | FR-WEB-009 |
| 8 | `SurfacesSection` | "Start in the terminal. Continue in the editor. Review on the web." | `DeviceShowcase`, `CliDemo`, three surface cards | FR-WEB-002 |
| 9 | `BackendsSection` | "Switch backends without losing the project." | `BackendSwitcher` (Illustrative demo) | FR-WEB-002 |
| 10 | `SecuritySection` | "Security is part of the workflow, from the first commit." | `PipelineTerminal`, `FeatureGrid` of six planned controls | FR-WEB-002 |
| 11 | `StatusSection` | "Built in phases, with honest labels." | `PhaseList` (first seven phases) | FR-WEB-006 |
| 12 | `PricingPreviewSection` | "From a single engineer to a regulated organization." | `PricingCards` | FR-WEB-011 |
| 13 | `FaqSection` | "Straight answers." | `Faq` (native disclosure) | FR-WEB-021 |
| 14 | `CtaBand` | "Follow the build, phase by phase." | `AgentCore` (decorative) | FR-WEB-002 |
| 15 | `SiteFooter` | 16 link groups, private-preview and status notes, theme selector | None | FR-WEB-022 |

## 7. Conversion journey in Phase 0A

```text
Home ──> Product pages ──> Pricing (planned tiers, no prices, no checkout)
  │                    └─> Download (planned targets, disabled button)
  ├──> Early access ──> explanatory page: registration is not open, nothing is collected
  ├──> Sign in ──────> explanatory page: there is nothing to sign in to
  └──> Contact / Support ──> explanatory pages with no form
```

Each explanatory page uses `UnavailablePanel`, which "never collects input and never pretends a submission succeeded".

## 8. Honesty rules

These rules come from the root constitution and [`apps/website/CLAUDE.md`](../../apps/website/CLAUDE.md). They are enforced partly by tests in [`tests/unit/content.test.ts`](../../apps/website/tests/unit/content.test.ts) and the Playwright suites.

1. Every capability shows an availability from the closed set in [`src/content/types.ts`](../../apps/website/src/content/types.ts): `planned`, `in-development` or `available`. In Phase 0A nothing is `available`; Phase 0A itself is `in-development` with the label "In owner review".
2. Every mock UI shows a visible `PreviewLabel`: "Concept preview" (a design of a planned surface, not a screenshot) or "Illustrative demo" (runs only in the browser with synthetic data).
3. Views that look like telemetry or evidence also show a `SimulatedBadge`: "Simulated telemetry" on the sensor console, "Synthetic case" on the investigation workbench.
4. The evidence section and `/product/forensics` state in plain text that the website collects no telemetry or forensic evidence and that every record shown is synthetic.
5. No downloads, install commands, checkout, sign-in, sign-up, live forms, status numbers, customer logos, testimonials, benchmarks, certifications or prices.
6. Legal and trust pages are labeled drafts, not binding policies (FR-WEB-017).
7. Fixture names stay obviously fictional (`acme`, `example-parser`, `run_9c17`, `CASE-0192`).

## 9. Open owner decisions that affect the design

| Decision | Affects | SRS reference |
| --- | --- | --- |
| Final brand: wordmark, mark, palette, provisional copy | Every page, `packages/ui` | OD-02 |
| Public production origin and indexing date | Canonical URLs, sitemap, robots | OD-03 |
| Final license text and legal review of public drafts | `/legal/*`, `/trust` | OD-04 |

The final brand approval rests with Daniel. Until then every brand element in this repository is provisional.
