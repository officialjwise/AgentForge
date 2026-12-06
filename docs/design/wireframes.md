# Wireframes

Status: Phase 0A, provisional, pending owner design review. Last updated 2026-12-06.

These text wireframes describe the **implemented** layout of the public website in [`apps/website/src/app/`](../../apps/website/src/app/) and [`src/components/`](../../apps/website/src/components/). They were written from the code after implementation, so they document what exists rather than a plan. The rendered result is in the screenshot evidence under [`docs/evidence/phase-0a/screenshots/`](../evidence/phase-0a/screenshots/) (viewport captures at 1440, 1024, 768 and 390 px in both themes; full-page captures are kept out of Git). The verification record is the [Phase 0A evidence README](../evidence/phase-0a/README.md).

Requirements: FR-WEB-002 (home sections), FR-WEB-003 (navigation and mobile menu), FR-WEB-033 (layout at about 1440, 1024, 768 and 390 px without horizontal overflow).

## 1. Breakpoints and shared frame

The site uses Tailwind's default breakpoints, which equal the `--af-breakpoint-*` reference tokens (see [brand guidelines](brand-guidelines.md#7-spacing-radius-layout-and-elevation)), and container queries for demos.

| Width | Tailwind | What changes |
| --- | --- | --- |
| below 640 px | base | Single column. Header shows wordmark, theme toggle, "Early access" and the menu button. Hero actions stack. |
| 640 px and up | `sm` | "Sign in" link appears in the header. Hero actions sit in a row. Two-column feature grids and docs results. |
| 768 px and up | `md` | Pricing cards in two columns. Footer legal row becomes a row. |
| 1024 px and up | `lg` | Desktop navigation with dropdowns replaces the menu button. Split sections become two columns with a sticky heading. Docs sidebar appears. Footer links in eight columns. |
| 1280 px and up | `xl` | Pricing cards in four columns. Docs "On this page" rail appears. |

Containers: 1200 px (`default`), 1320 px (`wide`, used by most sections), 720 px (`prose`, legal pages), with 20 px side padding below 640 px and 32 px above.

Every page shares the same frame:

```text
┌──────────────────────────────────────────────────────────────────────┐
│ [Skip to content]  (hidden until focused)                            │
│ HEADER (sticky, transparent until scrolled, then blurred bg + line)  │
├──────────────────────────────────────────────────────────────────────┤
│ <main id="main">  page content                                       │
├──────────────────────────────────────────────────────────────────────┤
│ FOOTER: wordmark + summary · preview and status pills · 16 link      │
│ groups · ownership and honesty notes · Dark/Light/System selector ·  │
│ oversized faded wordmark (decorative)                                │
└──────────────────────────────────────────────────────────────────────┘
```

## 2. Home page

### Desktop, 1440 px

Evidence: `home-1440-dark.png`, `home-1440-light.png`, `section-*-1440-*.png`, `lifecycle-1440-*.png`, `product-menu-1440-*.png`, `footer-1440-*.png`.

```text
HEADER  [A AgentForge]  Product▾ Agents Developers▾ Enterprise Pricing Docs     (☼) Sign in (Early access)
        Product▾ opens a 2-column panel of 7 links with one-line descriptions

HERO (centered, dotted backdrop, pointer-revealed accent dots, soft top glow)
        ( PRIVATE PREVIEW  Phase 0A: the public site is live locally... → )   links /changelog
        H1  From idea to production,
            engineered with AI.
        Lead paragraph (max ~2xl)
        ( Explore product → )   ( Preview experience )   → /product, #lifecycle
        ┌ Forge IDE window (wide container) ───────────────────────────────┐
        │ ● ● ●  [ILLUSTRATIVE DEMO]   inventory-service · Forge IDE  chips │
        │ activity bar │ source control │ editor tabs + code │ agent panel  │
        │                    approval card overlay at the end              │
        └───────────────────────────────────────────────────────────────────┘
        [Pause] chapter strip: Task Plan Read Edit Test Review Approve

WHY AGENTFORGE (2 columns 0.8 / 1.2)
        sticky heading + lead + note  │  table: label | typical assistant | AgentForge ✓

SPECIALIZED AGENTS   heading ............................ Meet the agents →
        AgentOrbit: 9 role buttons on a ring around the coordinator | role detail panel

ONE GOVERNED LIFECYCLE (#lifecycle) heading ............. How the lifecycle works →
        LifecycleDemo: [ILLUSTRATIVE DEMO] "Advances every 6 seconds" [Pause]
        tabs: Requirements Architecture Implementation Test Review Deploy Monitor
        stage panel (diagram, code, results) with approval-gate footer

DESIGN BEFORE CODE   heading ............................ Who does the design work →
        DesignStudioDemo: step list (5) | canvas window with chapter view
        footer: status line or "Compare wireframe and interface" slider

GOVERNED AUTONOMY (2 columns 0.8 / 1.2)
        sticky heading + 3 ruled points + link │ ApprovalDemo: request card,
                                               │ Approve / Deny, policy log

FORENSIC READINESS   heading ............................ Forensic readiness →
        tabs: [Runtime sensor | Investigation | Provenance]
        window: SensorConsole (default) / InvestigationWorkbench / EvidenceTimeline
        disclaimer paragraph: no collection, synthetic data, compromised-host limit

EVERY SURFACE, ONE CONTRACT
        heading + lead
        DeviceShowcase: monitor + laptop + phone composition, 4-step story list
        ┌ Forge CLI panel (1.1fr) ────────┐ ┌ Forge IDE card      ┐
        │ text + PLANNED + CliDemo        │ ├ VS Code ext. card   ┤ (0.9fr)
        └─────────────────────────────────┘ └ Forge Web card      ┘

RUN ANYWHERE (2 columns 1.15 / 0.85)   BackendSwitcher tabs │ heading + link

SECURITY   heading ...................................... (Enterprise overview)
        PipelineTerminal window: output tabs + scripted verify run
        FeatureGrid 3 x 2 hairline cells, each with icon, PLANNED badge, text

WHERE THINGS STAND (2 columns)   heading + Changelog/Status links │ PhaseList (0A to 6)

PLANS   heading ............................................. (Compare plans)
        PricingCards: Free | Pro (emphasized) | Teams | Enterprise, all PLANNED

QUESTIONS (2 columns 0.7 / 1.3)   heading + links │ FAQ disclosures

CTA BAND (centered)   AgentCore · "Follow the build, phase by phase." ·
        (Request early access →) ( Read the changelog )
FOOTER
```

### Tablet, 768 to 1024 px

Evidence: `home-768-*.png`, `home-1024-*.png`.

- **At 1024 px** the `lg` rules apply: desktop navigation, two-column split sections with sticky headings, footer in eight columns. Pricing cards are two columns (four only from 1280 px). Demo windows use their container-query layouts and may show the compact agent strip instead of the side panel.
- **At 768 px** the page is single column with the mobile menu. Split sections stack heading above content. The comparison table keeps three columns (from 640 px). Feature grid and surface cards are two columns or stacked. Pricing cards are two columns. The Backends section shows the heading before the demo (the demo is `order-2` below `lg`).

```text
768 px
HEADER  [A AgentForge]                         (☼) Sign in (Early access) [≡]
HERO    pill · H1 (wraps to 3 lines) · lead · actions in a row · IDE window
WHY     heading / lead / note
        table (3 columns: label | typical | AgentForge)
AGENTS  heading / link / AgentOrbit
...     each section: heading block, then full-width demo
PLANS   2 x 2 pricing cards
FAQ     heading, then disclosures
FOOTER  4 columns of link groups
```

### Mobile, 390 px

Evidence: `home-390-*.png`, `mobile-menu-390-*.png`, `section-*-390-*.png`, `footer-390-*.png`.

```text
HEADER  [A AgentForge]                 (☼) (Early access) [≡]
        [≡] opens a full-height panel under the header:
          PRODUCT   7 links
          DEVELOPERS 4 links
          Enterprise · Pricing · Trust · Contact
          ( Sign in )  ( Early access )
        Escape or the X button closes it; page scroll is locked while open
HERO    ( PRIVATE PREVIEW | The platform is in development → )
        H1 on 4 lines · lead
        ( Explore product → )   full-width pill
        ( Preview experience )
        IDE window, compact agent strip on top, labels wrap
WHY     heading · lead · note
        rows stacked: label / typical (struck through) / AgentForge ✓
DEMOS   each demo full width; tab lists become 3-column grids or scroll;
        tables keep a minimum width and scroll inside their panel
PLANS   1 column of cards
FOOTER  2 columns of link groups · notes · theme selector
```

## 3. Product page template

Used by `/product`, `/product/agents`, `/product/ide`, `/product/cli`, `/product/cloud`, `/product/devsecops`, `/product/forensics`, `/enterprise` and `/trust`. Example: `/product/forensics`. Evidence: `forensics-1440-*.png`, `forensics-1024-*.png`, `forensics-768-*.png`, `forensics-390-*.png`, `forensics-investigation-1440-*.png`.

```text
1440 px
PAGE HERO (left aligned, dotted backdrop, glow at left)
        EYEBROW  [● PLANNED]
        H1 display (max 4xl)
        lead (max 2xl)
DEMO SECTION (wide container)
        concept preview window(s) · disclaimer line under the demo
SPLIT SECTION × n (2 columns 0.8 / 1.2, top hairline)
        sticky: eyebrow, H2, lead  │  DefinitionList
                                   │  term (+ meta, + status) | detail
                                   │  ─────────────────────────────────
        optional Callout (neutral, accent or warning tone)
CTA BAND
```

- **1024 px:** same two-column split sections; the forensic workbench drops to stacked panels when its container is narrower than 896 px.
- **768 px:** split sections stack (heading, then list). `DefinitionList` keeps two columns (term 0.42, detail 1) from 640 px.
- **390 px:** everything stacks; `DefinitionList` becomes term above detail. Demo tables scroll horizontally inside the window.

## 4. Pricing

Evidence: `pricing-1440-*.png`, `pricing-1024-*.png`, `pricing-768-*.png`, `pricing-390-*.png`.

```text
1440 px
PAGE HERO (centered)   PRICING [● PLANNED]   H1 "Plans for every stage of adoption."   lead
PLANS (wide)
   ┌ Free ─────┐ ┌ Pro ──────┐ ┌ Teams ────┐ ┌ Enterprise ┐
   │ PLANNED   │ │ PLANNED   │ │ PLANNED   │ │ PLANNED    │   Pro emphasized
   │ audience  │ │ audience  │ │ audience  │ │ audience   │
   │ Pricing   │ │ Pricing   │ │ Pricing   │ │ Pricing    │   "Pricing not yet set"
   │ not yet   │ │ not yet   │ │ not yet   │ │ not yet    │
   │ ✓ items   │ │ ✓ items   │ │ ✓ items   │ │ ✓ items    │
   └───────────┘ └───────────┘ └───────────┘ └────────────┘
   Callout: "No checkout, no trials, no charges"
COMPARE (#compare)   heading · table (sticky header row, grouped rows; cells show a check, a minus sign or text)
QUESTIONS (2 columns)   heading │ FAQ
CTA BAND
```

- **1024 and 768 px:** cards in a 2 by 2 grid; the comparison table keeps a 720 px minimum width and scrolls horizontally inside its rounded frame at 768 px.
- **390 px:** one card per row; table scrolls; FAQ below its heading.

No price, currency, quota, trial length or checkout control appears at any width (FR-WEB-011).

## 5. Download

Evidence: `download-1440-*.png`, `download-1024-*.png`, `download-768-*.png`, `download-390-*.png`.

```text
1440 px
PAGE HERO   DOWNLOAD [● NO BUILDS YET]   H1 "Signed builds, when they are real."   lead
SELECTOR PANEL (2 columns 1.2 / 0.8 from 1024 px)
   Product      ( Forge IDE ) ( Forge CLI ) ( VS Code extension )      radio cards
   Platform     macOS Apple silicon · macOS Intel · Windows x64 · Windows ARM64 ·
                Linux x64 · Linux ARM64 (2 columns)   "(preselected from your browser)"
   Release channel  [ Stable | Preview ] segmented radios
                                       │ YOUR SELECTION
                                       │ product · platform · channel
                                       │ [● NOT YET AVAILABLE]  note
                                       │ ( ⊘ Download unavailable )  disabled
                                       │ explanation
SPLIT SECTION "Verify before you install."   DefinitionList (5 items)
CTA BAND
```

- **Below 1024 px:** the summary moves below the choices. Product cards are three across from 640 px and stacked below. The disabled button stays full width.

## 6. Documentation

Evidence: `docs-1440-*.png`, `docs-1024-*.png`, `docs-768-*.png`, `docs-390-*.png`.

```text
1440 px, docs home
┌ sidebar 220 px (sticky) ┐ ┌ content (max 4xl) ────────────────────────────┐
│ Documentation home      │ │ DOCUMENTATION [● CONCEPTS ONLY]                │
│ GROUP                   │ │ H1 "Learn how AgentForge works."  lead         │
│ │ page                  │ │ [ Search the documentation ...  ]              │
│ │ page (active: accent  │ │ "8 pages" (live status)                        │
│ │   left border)        │ │ ┌ result card ┐ ┌ result card ┐  2 columns     │
│ GROUP ...               │ │ Callout "No install commands yet"              │
└─────────────────────────┘ └────────────────────────────────────────────────┘

1440 px, docs article (/docs/[slug])
sidebar │ Breadcrumb: Docs / Group                         │ (rail from 1280 px)
        │ H1 · summary                                     │ ON THIS PAGE
        │ prose (h2, h3, lists, tables, code)              │ heading links
        │ "Describes planned behavior as of 2026-12-06."   │
        │ [← Previous]                       [Next →]      │
```

- **1024 px:** sidebar visible; the "On this page" rail is hidden (it starts at 1280 px).
- **768 and 390 px:** no sidebar. Navigation is the docs home search and the previous and next links at the end of each article. There is no in-page table of contents below 1280 px; consider a collapsible docs menu in Phase 14B.

## 7. Legal and other simple pages

### Legal (`/legal/privacy`, `/legal/terms`, `/legal/notices`)

```text
All widths (prose container, 720 px max)
LEGAL (eyebrow)
H1 title · summary
[!] Callout (warning): "Draft, not in effect" · not reviewed by counsel
prose body
"Last updated 2026-12-06."
```

### Account and contact placeholders (`/signin`, `/early-access`, `/contact`, `/support`)

```text
PAGE HERO   EYEBROW [● status label, for example "Accounts not available"]   H1   lead
UNAVAILABLE PANEL
   [⊘]  H2 "There is nothing to sign in to"
        explanation paragraphs (no input fields)
        ( primary link )  ( secondary link )
optional DefinitionList with what will exist later
```

### Status (`/status`) and not found

- `/status`: page hero, a "Components" list panel with no uptime or health values, and a callout explaining why the website is not shown as operational (FR-WEB-014).
- 404: centered eyebrow "404", H1 "This page does not exist.", one sentence, "Back to home" and "Documentation" actions (FR-WEB-031).

## 8. Screenshot index

| Template | 1440 | 1024 | 768 | 390 | Extra captures |
| --- | --- | --- | --- | --- | --- |
| Home | `home-1440-{dark,light}` | `home-1024-*` | `home-768-*` | `home-390-*` | `section-{difference,agents,design,evidence,surfaces,security}-{1440,390}-*`, `lifecycle-1440-*`, `product-menu-1440-*`, `mobile-menu-390-*`, `footer-{1440,390}-*` |
| Product (forensics) | `forensics-1440-*` | `forensics-1024-*` | `forensics-768-*` | `forensics-390-*` | `forensics-investigation-1440-*` |
| Pricing | `pricing-1440-*` | `pricing-1024-*` | `pricing-768-*` | `pricing-390-*` | |
| Download | `download-1440-*` | `download-1024-*` | `download-768-*` | `download-390-*` | |
| Docs | `docs-1440-*` | `docs-1024-*` | `docs-768-*` | `docs-390-*` | |
| Company (simple page) | `company-1440-*` | | | `company-390-*` | |

All files are PNG under [`docs/evidence/phase-0a/screenshots/`](../evidence/phase-0a/screenshots/) and were captured by [`e2e/screenshots.spec.ts`](../../apps/website/e2e/screenshots.spec.ts) with reduced motion on, so each demo shows its complete static state. Legal, sign-in and status pages have no committed capture yet.
