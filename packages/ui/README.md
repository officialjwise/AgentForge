# @agentforge/ui

Framework-neutral design tokens and brand assets for AgentForge. **Status:** Implemented (Phase 0A), provisional until owner brand approval.

| File | Purpose |
|---|---|
| `src/tokens.css` | Source of truth: CSS custom properties for color (dark default, warm light), type scale, spacing, radius, motion and layering. Theme via `data-theme="dark" \| "light"` on the root element. |
| `src/tokens.ts` | Typed mirror of color tokens plus WCAG contrast helpers, for contexts that cannot read CSS variables (for example build-time social images). |
| `src/brand/mark.svg` | Primary mark (glyph uses `currentColor`, node uses the accent). |
| `src/brand/app-icon.svg` | Favicon and app icon variant on a graphite tile. |
| `test/tokens.test.ts` | Fails if CSS and TS drift apart or if any text pairing misses its contrast target (primary 7:1, secondary and status 4.5:1). |

Rules:

- Consumers own font loading and component styling. This package holds values only, so the public website, Forge Web (Phase 11A), the VS Code extension webviews (Phase 11B) and Forge IDE (Phase 12) can share it without coupling to the marketing site.
- Change a color in both files and run `pnpm --filter @agentforge/ui test`.
- Brand rationale, usage rules and measured contrast ratios: [docs/design/brand-guidelines.md](../../docs/design/brand-guidelines.md).
- Decision record: [ADR-0005](../../docs/adr/ADR-0005-shared-design-tokens.md).

Commands:

```bash
pnpm --filter @agentforge/ui test
pnpm --filter @agentforge/ui typecheck
```
