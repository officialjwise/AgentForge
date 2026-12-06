# AgentForge brand guidelines

Status: Phase 0A, provisional, pending owner brand approval (open decision OD-02 in [SRS-AF-001](../srs/SRS-AF-001.md)). Last updated 2026-12-06.

These guidelines describe the brand as implemented in [`packages/ui`](../../packages/ui/) and [`apps/website`](../../apps/website/). They cover FR-BRD-001 (original mark with rationale), FR-BRD-002 to FR-BRD-004 (tokens, framework independence, motion and focus) and FR-BRD-005 (mark usage, clear space, color, typography, iconography, voice and tone, do and don't examples, asset licenses). Every element here is provisional until Daniel approves the brand.

An internal reference page renders the live mark, swatches with computed contrast, the type scale and the agent character at `/brand` (source: [`src/app/brand/page.tsx`](../../apps/website/src/app/brand/page.tsx)). It is excluded from the sitemap and set to `noindex`.

## 1. Source files

| Asset | File |
| --- | --- |
| Mark (glyph in `currentColor`, node in accent) | [`packages/ui/src/brand/mark.svg`](../../packages/ui/src/brand/mark.svg) |
| App icon and favicon (mark on a graphite tile) | [`packages/ui/src/brand/app-icon.svg`](../../packages/ui/src/brand/app-icon.svg); identical copy at [`apps/website/src/app/icon.svg`](../../apps/website/src/app/icon.svg) |
| React `Mark` and `Wordmark` | [`apps/website/src/components/brand/Logo.tsx`](../../apps/website/src/components/brand/Logo.tsx) |
| Design tokens, source of truth | [`packages/ui/src/tokens.css`](../../packages/ui/src/tokens.css) |
| Typed mirror and contrast helpers | [`packages/ui/src/tokens.ts`](../../packages/ui/src/tokens.ts) |
| Token tests | [`packages/ui/test/tokens.test.ts`](../../packages/ui/test/tokens.test.ts) |
| Social preview image (built from tokens) | [`apps/website/src/app/opengraph-image.tsx`](../../apps/website/src/app/opengraph-image.tsx) |
| Agent character | [`apps/website/src/components/agent/AgentCore.tsx`](../../apps/website/src/components/agent/AgentCore.tsx) |

## 2. Name, mark and wordmark

**Name.** "AgentForge", one word, capital A and F. Product surfaces are "Forge IDE", "Forge CLI", "Forge Web" and "Forge Extension" (the site also says "VS Code extension"). The owner is "J-Wise Tech Solutions".

**Mark.** A forge-inspired "A" drawn as two strokes that meet at the apex, with a small square "evidence node" where the crossbar would be: the point where work and proof meet. Geometry, in a 32 by 32 box:

- Glyph path `M13.4 4h5.2l9.4 24h-5.4L16 10.6 9.4 28H4z`, filled with `currentColor` so it follows the text color.
- Node: a 4.5 by 4.5 square at (13.75, 18.25) with corner radius 1.1, filled with the accent.

The React `Mark` fills the node with the accent token (`fill-accent`), so it switches between `#8f80ff` (dark) and `#5a46db` (light). The standalone `mark.svg` hard-codes the dark accent `#8f80ff`; use the React component or override the node color when the mark sits on a light background.

**App icon.** The glyph (`#ededf0`) and node (`#8f80ff`) on a `#111216` tile with radius 7 and a 12% white hairline, so the icon reads on both light and dark browser chrome. The glyph is slightly smaller than in the bare mark to leave room on the tile.

**Wordmark.** The mark at 22 px, an 8 px gap, then "AgentForge" in Inter at 17 px, semibold, tracking -0.025em, in the primary text color.

**Rationale and originality.** The mark was drawn for AgentForge. It is not derived from Linear, Cursor, Microsoft or any other mark (FR-BRD-001). The node ties the identity to the product's differentiator, evidence.

## 3. Clear space and minimum size

- **Clear space:** keep at least the node size (4.5/32, about 14% of the mark's height) clear on every side of the mark. The wordmark's 8 px gap between mark and name exceeds this at the 22 px size and should be kept.
- **Sizes in use:** 22 px in the header and footer wordmark, 14 px inline in the home comparison table header, 32 by 32 favicon, 56 px in the social image.
- **Proposed minimum (needs approval):** do not render the mark below 14 px on screen; below that, use the app icon.
- The very large footer wordmark is a decorative, `aria-hidden` background treatment, not a logo lockup. Do not reuse it as a logo.

### Do and don't

| Do | Don't |
| --- | --- |
| Use the glyph in the primary text color and the node in the accent token | Recolor the node outside the accent token |
| Place the mark on `bg` or `surface` tokens | Place it on busy imagery or low-contrast fills |
| Use the app icon when the background is unknown | Add glows, gradients, outlines or shadows to the mark |
| Keep the proportions of the 32 by 32 artwork | Stretch, rotate, skew or redraw the glyph |
| Keep clear space of at least the node size | Pair the mark with third-party logos or imply endorsement |

## 4. Themes

| Aspect | Implementation |
| --- | --- |
| Default | Dark is the brand default: `tokens.css` defines dark values on `:root` and `[data-theme="dark"]`. On a first visit the site follows the operating system (FR-WEB-023): light only when the browser reports `prefers-color-scheme: light`, otherwise dark. |
| Light | Warm neutral, `[data-theme="light"]`, with darker accent and status colors to hold contrast. |
| Selection | `data-theme` on `<html>`. [`ThemeScript`](../../apps/website/src/components/layout/ThemeScript.tsx) applies the stored choice, or the operating-system preference when nothing is stored, before first paint. The header [`ThemeToggle`](../../apps/website/src/components/layout/ThemeToggle.tsx) flips dark and light; the footer `ThemeSelect` offers Dark, Light and System. |
| Storage | `localStorage` key `af-theme` only, written only when the visitor uses a theme control. No cookie. |
| Browser chrome | `theme-color` is `#08090b` for dark and `#f8f7f4` for light schemes. |

## 5. Color

Use semantic tokens, never raw hex values, in components. Tailwind utilities in the website map one to one to these tokens (`bg-surface-1`, `text-muted`, `border-line`, `text-accent` and so on) in [`globals.css`](../../apps/website/src/app/globals.css).

### Core tokens

| Role | Token | Dark | Light | Use |
| --- | --- | --- | --- | --- |
| Page | `--af-color-bg` | `#08090b` | `#f8f7f4` | Page background |
| Raised page | `--af-color-bg-raised` | `#0d0e11` | `#fcfbf9` | Footer, product windows |
| Surface 1 to 3 | `--af-color-surface-1` / `-2` / `-3` | `#111216` / `#16171c` / `#1c1d23` | `#ffffff` / `#f2f0ec` / `#e9e6e0` | Panels, hover and selected states |
| Inverse surface | `--af-color-surface-inverse` | `#ededf0` | `#17161a` | Primary button |
| Border | `--af-color-border` | white at 7.5% | `rgb(23 20 15)` at 9% | Hairlines |
| Strong border | `--af-color-border-strong` | white at 13% | `rgb(23 20 15)` at 16% | Inputs, emphasized edges |
| Focus | `--af-color-border-focus` | `#9d90ff` | `#5a46db` | Focus ring |
| Text | `--af-color-text` | `#ededf0` | `#18171b` | Primary text |
| Muted text | `--af-color-text-muted` | `#a3a3ad` | `#55525b` | Secondary text |
| Subtle text | `--af-color-text-subtle` | `#84848f` | `#6b6872` | Tertiary text, captions |
| Inverse text | `--af-color-text-inverse` | `#0b0b0d` | `#f8f7f4` | Text on the inverse surface |
| Accent | `--af-color-accent` | `#8f80ff` | `#5a46db` | Emphasis, links, focus, live state only |
| Strong accent | `--af-color-accent-strong` | `#a99eff` | `#4532c4` | Accent hover |
| Accent soft and line | `--af-color-accent-soft` / `-line` | accent at 14% / 40% | accent at 9% / 35% | Selected fills and accent borders |
| On accent | `--af-color-on-accent` | `#0b0b0d` | `#ffffff` | Text on accent fills |
| Ember | `--af-color-ember` (+ `-soft`) | `#f0a35e` | `#9a4b0b` | Preview labels, simulated-data badges, evidence highlights only |
| Success | `--af-color-success` (+ `-soft`) | `#5fd49b` | `#176c45` | Passed, allowed, valid |
| Warning | `--af-color-warning` (+ `-soft`) | `#f2c063` | `#8f5f00` | Needs approval, gaps, inferred |
| Danger | `--af-color-danger` (+ `-soft`) | `#f47b7b` | `#b4302f` | Denied, failed, suspicious |
| Info | `--af-color-info` (+ `-soft`) | `#7fb0ff` | `#2a5fb8` | Informational state, progress |

Syntax and diff tokens (`--af-syntax-*`, `--af-diff-*`) color code in concept previews. Shadows (`--af-shadow-sm`, `-md`, `-lg`) and `--af-glow-accent` are defined per theme.

### Measured contrast

Computed on 2026-12-06 with the WCAG 2.2 relative-luminance formula implemented by `contrastRatio` in `tokens.ts`, applied to the opaque hex values above. The token tests (`pnpm --filter @agentforge/ui test`, 38 tests passed on 2026-12-06 against the working tree at the time of writing) enforce primary text of at least 7:1, muted and subtle text of at least 4.5:1, and accent and status colors of at least 4.5:1 on `bg`, `bg-raised`, `surface-1` and `surface-2` in both themes, and a focus ring of at least 3:1 against all five surfaces including `surface-3`.

Dark theme:

| Foreground | bg | bg-raised | surface-1 | surface-2 | surface-3 |
| --- | --- | --- | --- | --- | --- |
| text | 17.05 | 16.52 | 16.02 | 15.32 | 14.39 |
| text-muted | 7.97 | 7.72 | 7.49 | 7.16 | 6.72 |
| text-subtle | 5.39 | 5.22 | 5.06 | 4.84 | 4.54 |
| accent | 6.35 | 6.16 | 5.97 | 5.71 | 5.36 |
| ember | 9.59 | 9.29 | 9.01 | 8.61 | 8.09 |
| success | 10.79 | 10.46 | 10.14 | 9.70 | 9.11 |
| warning | 11.85 | 11.48 | 11.14 | 10.65 | 10.00 |
| danger | 7.56 | 7.32 | 7.10 | 6.79 | 6.38 |
| info | 9.06 | 8.78 | 8.52 | 8.14 | 7.65 |
| focus ring | 7.46 | 7.23 | 7.01 | 6.70 | 6.30 |

Light theme:

| Foreground | bg | bg-raised | surface-1 | surface-2 | surface-3 |
| --- | --- | --- | --- | --- | --- |
| text | 16.65 | 17.25 | 17.84 | 15.67 | 14.32 |
| text-muted | 7.14 | 7.40 | 7.65 | 6.72 | 6.14 |
| text-subtle | 5.09 | 5.28 | 5.46 | 4.79 | **4.38** |
| accent | 5.88 | 6.09 | 6.30 | 5.53 | 5.06 |
| ember | 5.79 | 6.00 | 6.20 | 5.45 | 4.98 |
| success | 6.00 | 6.21 | 6.43 | 5.65 | 5.16 |
| warning | 5.15 | 5.34 | 5.52 | 4.85 | **4.43** |
| danger | 5.76 | 5.96 | 6.17 | 5.42 | 4.95 |
| info | 5.72 | 5.92 | 6.13 | 5.38 | 4.92 |
| focus ring | 5.88 | 6.09 | 6.30 | 5.53 | 5.06 |

Other pairings: primary button text on the inverse surface 16.83 (dark) and 16.81 (light); on-accent text on accent 6.27 (dark) and 6.30 (light); preview-label ember text on its ember-soft fill over `bg-raised` 7.38 (dark) and 5.17 (light).

Rules that follow from the numbers:

- `surface-3` is treated as a fill (selected rows, active toggles, progress tracks), not a text surface, and text contrast on it is not tested. In the light theme, do not put `text-subtle` or `warning` text on `surface-3`; both fall below 4.5:1. Use `text-muted` or `text`, or add `surface-3` to the text pairs in the test if it becomes a text surface (NFR-BRD-001).
- The focus ring meets the 3:1 non-text target against every surface in both themes (FR-BRD-004), and the token tests assert it.
- Evidence-source colors in the forensic previews are per-theme tokens (`--af-color-source-agent`, `-sensor`, `-git`, `-ci`, `-cloud`), each tested at 3:1 or more against every surface in both themes. Light values come from the [ForgeSensor and ForgeForensics design direction](forgesensor-forgeforensics-design-direction.md#43-evidence-source-colors); they are not yet reviewed for color-vision distinguishability, and each record also names its source in text.

## 6. Typography

| Item | Value |
| --- | --- |
| Interface and editorial face | Inter Variable, from `@fontsource-variable/inter` 5.3.1, file `inter-latin-opsz-normal.woff2` (weight 100 to 900, optical size axis), 72,920 bytes |
| Monospace face | JetBrains Mono Variable, from `@fontsource-variable/jetbrains-mono` 5.3.1, file `jetbrains-mono-latin-wght-normal.woff2` (weight 100 to 800), 40,404 bytes |
| Loading | Self-hosted through `next/font/local` in [`layout.tsx`](../../apps/website/src/app/layout.tsx), `display: swap`; Inter uses a size-adjusted Arial fallback to limit layout shift. No remote font request. |
| Subset | Latin only. Localization (ASM-010) will need more subsets. |
| License | SIL Open Font License 1.1, both faces |
| Token stacks | `--af-font-sans` and `--af-font-mono` name the families with system fallbacks; consumers own font loading |

Type scale tokens (rem, at a 16 px root): `--af-text-2xs` 11 px, `xs` 12, `sm` 14, `base` 16, `lg` 18, `xl` 20, `2xl` 24, `3xl` 32, `4xl` 40, `5xl` 52, `6xl` 68.

| Style | Implementation | Use |
| --- | --- | --- |
| Display | `.text-display`: `clamp(2.5rem, 1.3rem + 5vw, 4.25rem)`, line height 1.08, tracking -0.035em, weight 590 | Page `h1` |
| Headline | `.text-headline`: `clamp(1.875rem, 1.2rem + 2.6vw, 3.25rem)`, line height 1.1, tracking -0.03em | Section `h2` |
| Title | `.text-title`: `clamp(1.5rem, 1.15rem + 1.2vw, 2rem)`, line height 1.18 | Sub-sections |
| Body | 16 px, line height 1.55, tracking -0.006em | Running text |
| Eyebrow | `.text-eyebrow`: monospace 12 px, uppercase, tracking 0.04em, muted | Section labels |
| Monospace | JetBrains Mono, contextual alternates off | Code, IDs, hashes, badges, labels |

Weights: tokens define 400, 510 and 590 (headings use 590). Components also use Tailwind `font-medium` (500) and `font-semibold` (600); consolidating on the token weights is a Phase 11A clean-up.

## 7. Spacing, radius, layout and elevation

- Spacing: 4 px base (`--af-space-1` to `--af-space-32`, 4 to 128 px).
- Radius: `xs` 4, `sm` 6, `md` 8, `lg` 12, `xl` 16, `2xl` 22 px, `full`. Buttons are pill shaped; panels use `xl`.
- Containers: 1200 px default, 1320 px wide, 720 px prose, with 20 px side padding (32 px from 640 px).
- Breakpoints: `--af-breakpoint-sm` to `--af-breakpoint-2xl` (40, 48, 64, 80 and 96 rem, which is 640, 768, 1024, 1280 and 1536 px). They are reference values because custom properties cannot be used inside media queries; they equal the Tailwind defaults the site uses, and a token test checks that. Demos also use container queries.
- Elevation: lighter surfaces first, then `--af-shadow-*`. Glow (`--af-glow-accent`) is reserved for rare emphasis.

## 8. Iconography

- Library: Lucide through `lucide-react` 1.88.0 (ISC), bundled, no icon font and no remote request.
- Style: outline icons at 14 to 20 px. Stroke width 1.6 to 1.8 for interface icons (the most common values in the code), 2 to 3 for small check marks and status glyphs.
- Color: `text-accent` for feature markers, `text-muted` or `text-subtle` for supporting icons, status colors only for status.
- Accessibility: icons are decorative (`aria-hidden="true"`) and always sit next to a text label. Where an icon stands alone (pricing comparison check and dash), it has an `aria-label`.
- Custom glyphs: the mark, the `AgentCore` character and the four-point spark inside `PreviewLabel` are original SVG.

## 9. Motion

| Token | Value |
| --- | --- |
| `--af-ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` |
| `--af-ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` |
| `--af-duration-fast` / `-base` / `-slow` / `-slower` | 120 / 200 / 360 / 640 ms |

The website adds named animations in `globals.css` (`fade-up` 0.9 s, `menu-in` 0.2 s, `pop-in` 0.45 s, `pulse-dot` 1.8 s loop, `shimmer` 2.4 s loop, `float` 7 s loop and the agent states). Rules:

- Motion explains state or draws the eye once; it never carries information alone.
- Under `prefers-reduced-motion: reduce` a global rule shortens every animation and transition to 0.001 ms and runs it once, and each demo renders a complete static state (see the [accessibility plan](accessibility-plan.md#4-reduced-motion)).
- Regions off screen pause their CSS animations through `data-offscreen`.
- Reduced-motion token values: under `prefers-reduced-motion: reduce`, `tokens.css` sets every duration token to 0 ms and both easing tokens to `linear`; `tokens.ts` exports the same values as `reducedMotionTokens`, and a token test checks that every motion token has one (FR-BRD-004). The website's own named animations in `globals.css` are not built on these tokens, so the global reduced-motion rule above still does the work there.

## 10. Focus

`:focus-visible` draws a 2 px solid outline in `--af-color-border-focus` with a 2 px offset and 4 px radius. Measured contrast is in Section 5. Components must not remove the outline without an equivalent visible indicator. Known defect: the radio cards in `DownloadSelector` reference `--af-color-focus`, which is not defined, so they fall back to the browser's default outline color (see the [accessibility plan](accessibility-plan.md#7-known-issues-found-in-this-review)).

## 11. Agent character

`AgentCore` is an original geometric robot head: a rounded cube with a dark visor and two light "eyes". Eye shape and color carry the state (idle, thinking, planning, reading, coding, testing, reviewing, awaiting approval, done); motion is secondary and stops under reduced motion. It is decorative (`aria-hidden`) unless given a `label`.

- Use it to show agent state in product previews and once as a closing visual.
- Do not use it as a mascot in body copy, give it speech bubbles, or attach claims to it.
- Its colors are hard-coded in the SVG and in `.agent-core` rules, not tokens. Tokenize before reuse outside the website.

## 12. Voice and tone

Plain, accurate English that a careful engineer would sign. Use American spelling as in the existing copy (organization, labeled, color).

1. Say what exists and what is planned, every time. Use "planned", "designed to", "in development", and the availability badge.
2. Short declarative sentences. Active voice. Concrete nouns (approval, commit, digest) over abstractions.
3. No hype, superlatives, invented numbers, testimonials, logos or certifications.
4. State limits directly, including what the product will not claim.
5. Label every mock as "Concept preview" or "Illustrative demo"; never present a mock command or output as real.
6. No em dashes in copy. The unit tests enforce this for FAQ answers.

| Do (from the site) | Don't (counter-examples, never use) |
| --- | --- |
| "Today the public site is the only delivered piece. The rest is planned, and this page will not say otherwise until it ships." | "Ship 10x faster with the world's most powerful AI engineer." |
| "Prices, quotas and trials have not been set, and nothing can be purchased yet." | "Start your free trial today." |
| "No build of any AgentForge product exists yet." | "Download for macOS" on a button with no signed build |
| "A fully compromised host can falsify or suppress events; signing cannot make a dishonest source truthful." | "Tamper-proof, court-ready evidence." |
| "There is nothing to sign in to." | A sign-in form that goes nowhere |
| "Agents propose. Policy decides. You approve what matters." | "Fully autonomous agents that never make mistakes." |

## 13. Asset sources and licenses

| Asset | Source | License | Recorded in |
| --- | --- | --- | --- |
| Wordmark, mark, app icon | Original, J-Wise Tech Solutions | Proprietary | [`LICENSING.md`](../../LICENSING.md), [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) |
| `AgentCore` character, concept previews, social image | Original SVG, CSS and React | Proprietary | [`LICENSING.md`](../../LICENSING.md) |
| Inter | `@fontsource-variable/inter` 5.3.1 | SIL OFL 1.1 | [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) |
| JetBrains Mono | `@fontsource-variable/jetbrains-mono` 5.3.1 | SIL OFL 1.1 | [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) |
| Icons | `lucide-react` 1.88.0 | ISC | [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) |

The website ships no raster images, stock art or third-party illustrations.

## 14. Provisional items awaiting Daniel's approval

- The mark, app icon and wordmark lockup, including the node concept.
- The palette: graphite surfaces, the violet accent hue and the ember secondary.
- The typefaces (Inter and JetBrains Mono) and the weight set.
- The `AgentCore` character and its state colors.
- The tagline "From idea to production, engineered with AI." and the hero copy.
- The proposed minimum size in Section 3.

Still open against this package: text contrast on `surface-3` is untested by design (see Section 5), and the forensic evidence-source colors are not tokens yet (see the [ForgeSensor and ForgeForensics design direction](forgesensor-forgeforensics-design-direction.md#4-visual-language)).
