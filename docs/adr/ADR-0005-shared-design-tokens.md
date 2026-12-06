# ADR-0005: Shared design tokens

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); recorded by the Claude Code Phase 0A session |
| Approval basis | Direction approved by the owner in [`CLAUDE.md`](../../CLAUDE.md) Revision 2.0, section 1 Phase 0A brief: "Use a cohesive tokenized system for color, typography, spacing, radius, shadows and motion" and "Keep design tokens reusable by later Forge Web/IDE surfaces without coupling them to the marketing site". The token values and brand assets themselves are provisional until the owner's brand approval (OD-02). |
| Related | [ADR-0003](ADR-0003-monorepo-and-package-management.md); [ADR-0004](ADR-0004-public-website-stack.md); [`packages/ui/README.md`](../../packages/ui/README.md); [`docs/design/brand-guidelines.md`](../design/brand-guidelines.md); [`docs/design/accessibility-plan.md`](../design/accessibility-plan.md); [prompt 11a](../../prompts/11a-design-system-forge-web.md); [SRS-AF-001](../srs/SRS-AF-001.md) FR-BRD-001 to FR-BRD-006, NFR-BRD-001, NFR-BRD-002, FR-WEB-023 |

## Context

The public website is the first product surface ([ADR-0002](ADR-0002-website-first-sequencing.md)), but it will not be the last. Forge Web (`apps/web`, Phase 11A), the customer portal (Phase 14C), the docs site (Phase 14B), the VS Code extension webviews (Phase 11B) and Forge IDE (Phase 12) should look like one product. Those surfaces use different rendering environments: Next.js and React for the web apps, sandboxed webviews for the extension, and the Code - OSS workbench (Electron) for the IDE, which has its own theming model. A token set tied to the marketing site, to Tailwind or to React would not travel to all of them.

Accessibility is a requirement from the start: text contrast targets of 7:1 for primary text and 4.5:1 for secondary and status text, both in a dark default theme and a warm light theme.

## Decision

### 1. A framework-neutral token package

`packages/ui` (package `@agentforge/ui`, version 0.1.0, `private: true`, `license: UNLICENSED`) holds design values and brand assets only. Its public surface is defined by the `exports` field of [`packages/ui/package.json`](../../packages/ui/package.json):

| Export | File | Content |
|---|---|---|
| `@agentforge/ui/tokens.css` | `src/tokens.css` | Source of truth. CSS custom properties prefixed `--af-`, token revision 0.1 (provisional). |
| `@agentforge/ui/tokens` | `src/tokens.ts` | Typed TypeScript mirror of every custom property in `tokens.css`, structured views (typography, spacing, radius, layout, breakpoints, motion, shadows, layering, color roles) and contrast helpers, for contexts that cannot read CSS variables (for example build-time social images). |
| `@agentforge/ui/brand/mark.svg` | `src/brand/mark.svg` | Primary mark: glyph in `currentColor`, node in the dark-theme accent `#8f80ff`. Provisional. |
| `@agentforge/ui/brand/app-icon.svg` | `src/brand/app-icon.svg` | The mark on a graphite tile, for favicons and app icons. Next.js needs `icon.svg` inside `src/app/`, so the website keeps a byte-identical copy at `apps/website/src/app/icon.svg`. |

### 2. What the tokens cover

`src/tokens.css`:

- **Themes.** `:root, [data-theme="dark"]` (dark is the default, graphite surfaces) and `[data-theme="light"]` (warm neutral). The consumer sets `data-theme` on the root element.
- **Per-theme color roles.** Surfaces (`bg`, `bg-raised`, `surface-1` to `surface-3`, `surface-inverse`), lines (`border`, `border-strong`, `border-focus`), text (`text`, `text-muted`, `text-subtle`, `text-inverse`), accent (`accent`, `accent-strong`, `accent-soft`, `accent-line`, `on-accent`), ember (`ember`, `ember-soft`, reserved for evidence and provenance highlights), status (`success`, `warning`, `danger`, `info`, each with a `-soft` variant), syntax colors for code previews, diff colors, shadows and an accent glow.
- **Theme-independent values.** Font family stacks (`--af-font-sans` naming Inter Variable, `--af-font-mono` naming JetBrains Mono Variable), a type scale from 11 px to 68 px, line heights, letter spacing, three font weights, a 4 px spacing scale, radii, container widths, breakpoints (reference values equal to the Tailwind CSS 4 defaults the website uses, since custom properties cannot be used inside media queries), easing curves, durations and layering (`z`) values.
- **Reduced-motion equivalents.** A `@media (prefers-reduced-motion: reduce)` block sets every duration token to `0ms` and every easing token to `linear` (FR-BRD-004).

`src/tokens.ts` exports `themeTokens` (every theme-scoped property for both themes), `globalTokens`, `reducedMotionTokens`, structured views (`typography`, `spacing`, `radius`, `layout`, `breakpoints`, `zIndex`, `motion` with its `reduced` values, `shadows`), `themes`, the `ColorTokens` interface with 16 opaque color roles including `borderFocus`, `colors` for both themes (derived from `themeTokens`), `cssVarNames` (mapping each role to its CSS custom property), and `relativeLuminance` and `contrastRatio` (WCAG 2.2 formulas).

### 3. Tests

[`packages/ui/test/tokens.test.ts`](../../packages/ui/test/tokens.test.ts) (Vitest) fails if:

- any custom property name or value differs between `tokens.css` and `tokens.ts` (dark theme, light theme, global block and reduced-motion block are compared whole), or `tokens.css` declares a property outside those blocks;
- the two themes stop defining the same names, or a required token family (font, type scale, spacing, radius, breakpoint, easing, duration, color, shadow) is missing;
- a motion token has no reduced-motion value, or a reduced value is anything other than `0ms` or `linear`;
- the focus ring (`border-focus`) falls below 3:1 against `bg`, `bg-raised` or any surface in either theme;
- primary text falls below 7:1, or muted and subtle text below 4.5:1, on `bg`, `bg-raised`, `surface-1` or `surface-2` in either theme;
- accent, ember, success, warning, danger or info falls below 4.5:1 on those surfaces;
- the contrast helper disagrees with reference values or accepts a malformed color.

Commands: `pnpm --filter @agentforge/ui test` and `pnpm --filter @agentforge/ui typecheck`.

### 4. Independence rules

- The package declares no `dependencies` and no `peerDependencies`. Its dev dependencies are `typescript` 6.0.3, `vitest` 5.1.2 and `@types/node` 22.20.7.
- It must not import Next.js, React, Tailwind CSS or anything from `apps/*` (FR-BRD-003).
- Consumers own font loading and component styling, and still pause or remove decorative animation under reduced motion; the token block only neutralizes values built on the motion tokens. The website, for example, loads the fonts itself, imports `tokens.css` in `src/app/globals.css`, maps the variables into Tailwind CSS v4 utilities with `@theme inline`, and handles `prefers-reduced-motion` in its own CSS.
- Marketing-only values (gradients, page-specific effects) stay in the consuming app, not in this package.
- A value change is made in `tokens.css` and `tokens.ts` in the same change, followed by the package tests. Measured contrast ratios are recorded in [`docs/design/brand-guidelines.md`](../design/brand-guidelines.md).

### 5. Component library deferred to Phase 11A

No UI components live in `packages/ui` today. Phase 11A ([prompt 11a](../../prompts/11a-design-system-forge-web.md)) promotes the tokens into an accessible shared component library. That work:

- takes the next free ADR number from the [ADR index](README.md) rather than editing this accepted ADR, and links both ways with ADR-0005;
- keeps the token exports framework-neutral and unchanged in name, and places React components behind a separate subpath export (the prompt proposes `@agentforge/ui/react`) so token-only consumers such as the website, extension webviews and IDE themes do not pull React;
- decides how React is declared (for example as a peer dependency of the components subpath only), which partly supersedes rule 4 above for that subpath.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Tokens defined inside the website's Tailwind configuration | Couples every future surface to Tailwind and to the marketing site; the extension webviews and IDE could not reuse them directly. |
| A React component library from day one | Premature: only one consumer exists, Forge Web's needs are unknown until Phases 3 to 10 exist, and the IDE workbench is not React-based. |
| A token build pipeline (for example Style Dictionary) generating CSS, TS and platform formats | Useful once there are several output formats (for example a VS Code color theme in Phase 12); for two outputs a hand-maintained mirror checked by a test is simpler. May be revisited by ADR. |
| Adopting a third-party design system | Brings its own visual identity and license terms; `CLAUDE.md` asks for an original brand. |
| Duplicating values in each app | Guaranteed drift between surfaces; contrast guarantees would need to be re-verified everywhere. |

## Consequences

### Positive

- One set of values for every AgentForge surface, with contrast targets enforced by tests.
- Zero runtime dependencies keep the package safe to use in any environment, including sandboxed webviews.
- The marketing site can evolve its layout without touching shared values.

### Negative and risks

- Every value is written twice (CSS and TypeScript). The whole-block comparison test makes drift fail fast, but a change costs two edits.
- Breakpoint tokens are reference values: a consumer must mirror them in its own build configuration, because CSS custom properties cannot be used in media queries.
- The mark's accent node is a fixed hex value (the dark-theme accent), so it does not follow the light theme's accent.
- Values are provisional until the owner approves the brand (OD-02); a change after approval touches every surface.

## Follow-ups

- Phase 11A: component library ADR and subpath export, as described in decision 5.
- Phase 12: derive the Forge IDE color theme from these tokens (format to be decided in Phase 12A).

## Owner decisions pending

- Final brand approval: mark, wordmark, palette and type choices (OD-02).

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 1 ("Phase 0A, public website first": visual direction and implementation), section 2 ("Welcome and navigation UX": shared design system, dark and light themes), section 11 (Phases 11 and 12)
- WCAG 2.2 contrast minimum and enhanced contrast: https://www.w3.org/TR/WCAG22/
