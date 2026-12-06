# Third-party notices

AgentForge is proprietary software owned by J-Wise Tech Solutions (see [LICENSE](LICENSE)).
It uses the third-party components listed below, each under its own license. Nothing in the
AgentForge license supersedes these terms.

This inventory was generated on 2026-12-06 from the installed dependency tree with
`pnpm licenses list --prod --json` and `pnpm licenses list --json`, then reviewed by hand.
Regenerate it whenever dependencies change; CI license scanning is planned for Phase 0B.

## Shipped in the public website (production dependencies)

| Component | Version | License | Use |
|---|---|---|---|
| next | 16.5.0 | MIT | Web framework and build |
| react, react-dom, scheduler | 19.3.1, 19.3.1, 0.28.0 | MIT | UI runtime |
| lucide-react | 1.88.0 | ISC | Icons |
| @fontsource-variable/inter | 5.3.1 | SIL OFL 1.1 | Inter typeface, self-hosted |
| @fontsource-variable/jetbrains-mono | 5.3.1 | SIL OFL 1.1 | JetBrains Mono typeface, self-hosted |
| styled-jsx, client-only, @swc/helpers | 5.1.6, 0.0.1, 0.5.24 | MIT, MIT, Apache-2.0 | Next.js runtime helpers |
| postcss, nanoid, picocolors, source-map-js | 8.5.23, 3.3.20, 1.1.1, 1.3.0 | MIT, MIT, ISC, BSD-3-Clause | Next.js build dependencies |
| caniuse-lite | 1.0.30001830 | CC-BY-4.0 | Browser support data used at build time |

Other production-tree packages are MIT, ISC or Apache-2.0 build helpers (Babel, Browserslist,
semver and similar) pulled in by Next.js.

### Optional native image dependencies (review before redistribution)

Next.js installs `sharp` 0.35.6 (Apache-2.0) as an optional dependency for image optimization,
which brings `@img/sharp-libvips-*` 1.3.5 under **LGPL-3.0-or-later**. The public website does
not use Next.js image optimization and its static output does not contain these binaries. If a
future server bundle or container ships them, LGPL obligations (notice, source availability of
libvips, relinking) must be reviewed and recorded in an ADR before distribution.

## Development and test tooling (not shipped)

| License | Packages (examples) |
|---|---|
| MIT | TypeScript tooling, ESLint plugins, Vitest, Tailwind CSS, Testing Library, jsdom and most of the tree |
| Apache-2.0 | Playwright, @playwright/test, TypeScript |
| MPL-2.0 | axe-core, @axe-core/playwright (accessibility checks); lightningcss (Tailwind CSS v4 engine) |
| BSD-2-Clause, BSD-3-Clause | espree, eslint-scope, estraverse, entities, uri-js and others |
| BlueOak-1.0.0 | minimatch, lru-cache, graceful-fs |
| CC0-1.0 | language-subtag-registry |

MPL-2.0 is file-level copyleft. These tools are used unmodified during development and testing
and are not distributed with AgentForge.

## Upstream references used for design only

linear.app and cursor.com were named as visual and storytelling references. Tetragon, Isovalent
and Grafana (Hubble) material, Autopsy, Timesketch, Velociraptor, TRACE and Magnet Forensics were
named by the owner as references for the ForgeSensor and ForgeForensics previews. No code,
assets, copy, layouts or trade dress were copied from any of them, and no third-party product
names or logos appear on the website. Reachability from the build environment during Phase 0A is
recorded in `docs/design/reference-study.md`.

## Brand assets

The AgentForge name, wordmark, mark and app icon in `packages/ui/src/brand/` are original,
provisional assets created for this project. Final brand approval rests with the owner.
