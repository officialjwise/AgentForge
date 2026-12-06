# @agentforge/ui

Framework-neutral design tokens and brand assets for AgentForge. **Status:** Implemented (Phase 0A), provisional until owner brand approval.

| File | Purpose |
|---|---|
| `src/tokens.css` | Source of truth: CSS custom properties for color (dark default, warm light), type scale, spacing, radius, motion and layering. Theme via `data-theme="dark" \| "light"` on the root element. |
| `src/tokens.ts` | Typed mirror of every custom property (both themes, global values, reduced-motion values), structured views (typography, spacing, radius, layout, breakpoints, motion, shadows, layering, color roles) and WCAG contrast helpers, for contexts that cannot read CSS variables (for example build-time social images). |
| `src/brand/mark.svg` | Primary mark (glyph uses `currentColor`, node uses the accent). |
| `src/brand/app-icon.svg` | Favicon and app icon variant on a graphite tile (exported as `@agentforge/ui/brand/app-icon.svg`). |
| `test/tokens.test.ts` | Fails if any name or value differs between CSS and TS, if the themes stop defining the same roles, if a motion token lacks a reduced-motion value, or if a contrast target is missed (primary text 7:1, secondary and status text 4.5:1, focus ring 3:1). |

Rules:

- Consumers own font loading and component styling. This package holds values only, so the public website, Forge Web (Phase 11A), the VS Code extension webviews (Phase 11B) and Forge IDE (Phase 12) can share it without coupling to the marketing site.
- Change a value in both files and run `pnpm --filter @agentforge/ui test`.
- Brand rationale, usage rules and measured contrast ratios: [docs/design/brand-guidelines.md](../../docs/design/brand-guidelines.md).
- Decision record: [ADR-0005](../../docs/adr/ADR-0005-shared-design-tokens.md).

Commands:

```bash
pnpm --filter @agentforge/ui test
pnpm --filter @agentforge/ui typecheck
```
