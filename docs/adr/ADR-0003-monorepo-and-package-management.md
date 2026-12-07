# ADR-0003: Monorepo and package management

| Field | Value |
|---|---|
| Status | Accepted. The repository location in section 1 is superseded by [ADR-0013](ADR-0013-repository-hosting-personal-account.md) (now `officialjwise/AgentForge`, 2026-12-07); the rest stands |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); recorded by the Claude Code Phase 0A session |
| Approval basis | Direction approved by the owner in [`CLAUDE.md`](../../CLAUDE.md) Revision 2.0: section 4 ("pnpm workspaces", exact pinning in lockfiles, no floating `latest`), section 10 (private monorepo layout), section 1 Phase 0A brief ("pnpm with lockfile"). The exact tool versions below were selected by the Phase 0A session under that policy and are reviewed at the Phase 0A owner design review. |
| Related | [ADR-0001](ADR-0001-record-architecture-decisions.md); [ADR-0004](ADR-0004-public-website-stack.md); [ADR-0005](ADR-0005-shared-design-tokens.md); [ADR-0006](ADR-0006-polyglot-stack.md); [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [`DEVELOPMENT.md`](../../DEVELOPMENT.md); [SRS-AF-001](../srs/SRS-AF-001.md) NFR-WEB-009, CON-006, CON-007; OD-13 |

## Context

AgentForge is one proprietary product with many parts: a public website, shared design tokens, and later a web application, customer portal, docs site, VS Code extension, desktop IDE, TypeScript services, Python agent runtime, Go execution workers and native C++ and eBPF components (`CLAUDE.md` section 10). They share contracts, design tokens, CI and release rules. The owner develops on an 8 GiB Apple M2 Mac, so installs and builds must stay light and reproducible from the command line.

`CLAUDE.md` section 4 selects pnpm workspaces for TypeScript, requires exact versions in lockfiles and manifests once compatibility is verified, forbids floating `latest` tags, and forbids publishing proprietary packages to public registries (section 0, rule 6; section 12, CI rules).

## Decision

### 1. One private monorepo

All AgentForge source lives in the private repository `J-Wise-Tech-Solutions/AgentForge`, following the target layout in `CLAUDE.md` section 10. Directories are created only when a phase needs them; no empty service folders. Shared code goes in `packages/`, not copied between apps or services.

### 2. pnpm workspaces, pinned through `packageManager`

Values read from the repository on 2026-12-06:

| Setting | Value | Source |
|---|---|---|
| Package manager | `pnpm@10.28.0` | `packageManager` in root [`package.json`](../../package.json) |
| Engines | `node ^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`, `pnpm >=10.28.0` | `engines` in root `package.json`; the Node.js range matches `jsdom@31.0.1` in the lockfile |
| Node.js line | `22` (major version only) | [`.nvmrc`](../../.nvmrc) |
| npm configuration | `engine-strict=true`, `auto-install-peers=true` | [`.npmrc`](../../.npmrc) |
| Root package | `agentforge`, version `0.0.0`, `private: true`, `license: UNLICENSED` | root `package.json` |
| Root dev dependency | `prettier` `3.10.2` | root `package.json` and `pnpm-lock.yaml` |
| Lockfile format | `lockfileVersion: '9.0'`; settings `autoInstallPeers: true`, `excludeLinksFromLockfile: false` | [`pnpm-lock.yaml`](../../pnpm-lock.yaml) |

[`pnpm-workspace.yaml`](../../pnpm-workspace.yaml) contains:

```yaml
packages:
  - "apps/*"
  - "packages/*"

# Only allow install scripts for packages that genuinely need them.
onlyBuiltDependencies:
  - sharp
  - unrs-resolver
```

Workspace packages today:

| Path | Package name | Purpose |
|---|---|---|
| `apps/website` | `@agentforge/website` (0.1.0, private) | Public website ([ADR-0004](ADR-0004-public-website-stack.md)) |
| `packages/ui` | `@agentforge/ui` (0.1.0, private) | Shared design tokens ([ADR-0005](ADR-0005-shared-design-tokens.md)) |

Internal packages are referenced with the `workspace:*` protocol (for example `"@agentforge/ui": "workspace:*"` in `apps/website/package.json`), which the lockfile resolves to `link:../../packages/ui`.

Developers activate the pinned pnpm through Corepack, as described in [`DEVELOPMENT.md`](../../DEVELOPMENT.md) section 3. CI installs it with `pnpm/action-setup`, which reads the `packageManager` field, sets up Node.js from `.nvmrc`, and installs with `pnpm install --frozen-lockfile` ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)).

### 3. Lockfile and exact versions

- `pnpm-lock.yaml` is committed and is the source of truth for resolved versions. CI fails if the lockfile and manifests disagree (`--frozen-lockfile`).
- Every direct dependency in every `package.json` uses an exact version (no `^`, `~`, ranges or `latest`). Verified for the root, `apps/website` and `packages/ui` on 2026-12-06.
- Install scripts run only for the packages listed in `onlyBuiltDependencies`. Adding a package to that list needs a reason in the pull request.
- A new runtime dependency is justified in its pull request, with its license checked against the policy in [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md) and recorded in [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md).
- Patch and minor updates within the same major version are routine and recorded in the pull request. A new major version of a framework or toolchain needs an ADR ([ADR-0001](ADR-0001-record-architecture-decisions.md)).

### 4. Root scripts

The root `package.json` runs workspace tasks through pnpm: `dev`, `build` and `start` target `@agentforge/website`; `lint`, `typecheck` and `test` run in every package that defines them (`pnpm -r --if-present`); `format` and `format:check` run Prettier; `check` chains format check, lint, typecheck, test and build. Long-form Markdown is excluded from Prettier by [`.prettierignore`](../../.prettierignore) and reviewed as prose.

### 5. Other languages join in their phases

Each toolchain is introduced by the phase that first needs it, with versions verified and pinned at that time ([ADR-0006](ADR-0006-polyglot-stack.md)):

| Language | Tooling | Introduced in |
|---|---|---|
| C++ and C (eBPF) | CMake with Ninja, vcpkg in manifest mode with a pinned baseline, Clang or GCC | Phase 0B (foundation), Phase 1 (ForgeSensor) |
| Python | uv with a committed lockfile | Phase 6 (agent runtime) |
| Go | Go modules (`go.mod`, `go.sum`) | Phase 4 (runtime and execution workers) |
| TypeScript services | pnpm workspaces in this monorepo | Phase 3 (control plane) |

These toolchains are not installed or scaffolded in Phase 0A.

### 6. No public publication

- Every workspace package sets `"private": true` and `"license": "UNLICENSED"`, so pnpm refuses to publish them.
- Nothing is published to the public npm registry, GitHub Packages or any other public registry ([`CLAUDE.md`](../../CLAUDE.md) section 12).
- The `@agentforge` scope is used today only as a naming convention inside the workspace. Whether internal packages are ever published to a private registry, and under which scope, is **Open: owner decision** (OD-13 in [SRS-AF-001](../srs/SRS-AF-001.md)).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| npm workspaces | Works, but pnpm's content-addressed store and strict `node_modules` layout use less disk and catch undeclared dependencies; `CLAUDE.md` names pnpm. |
| Yarn (Berry) | Plug'n'Play adds compatibility work with Next.js and editor tooling; no advantage that justifies departing from the approved pnpm direction. |
| Multiple repositories (one per app or service) | Shared tokens and contracts would need publishing and version coordination across repositories; cross-cutting changes would need several pull requests. |
| Monorepo build orchestrators (for example Turborepo or Nx) now | Two packages do not need a task graph or remote cache. May be reconsidered by ADR when build times justify it; any remote cache must not send proprietary code to an unapproved third party. |
| Caret ranges with lockfile only | The lockfile pins resolution, but ranges let a fresh `pnpm add` or lockfile regeneration move versions silently. Exact specifiers make every change visible in review. |

## Consequences

### Positive

- One clone, one install, one CI workflow for all TypeScript work.
- Exact pins and a frozen lockfile make builds reproducible and dependency changes reviewable.
- Restricting install scripts reduces supply-chain exposure during `pnpm install` (threat W-07 in the [threat model](../security/threat-model.md#9-phase-0a-public-website)).

### Negative and risks

- **The Node.js floor is set by a dev dependency.** `jsdom@31.0.1` declares `engines: ^22.22.2 || ^24.15.0 || >=26.0.0` and `undici@8.14.1` declares `>=22.19.0`. With `engine-strict`, pnpm refuses to install a dependency whose `engines` field excludes the running Node.js version, so the root `engines.node` value now repeats the jsdom range, and `DEVELOPMENT.md` and `apps/website/README.md` state 22.22.2 as the floor on the 22 line. An older 22.x release was not tested; the cloud session ran Node.js v22.23.5 with pnpm 10.28.0. A dependency upgrade that raises the floor must update all three places.
- Exact pins require deliberate update work and advisory monitoring (CI runs `pnpm audit --audit-level high`).
- As more languages join, the repository grows; per-language CI jobs should run only for changed paths.

## Follow-ups

- Phase 0B: confirm the Node.js 22 line's current support status and end-of-life date against the official Node.js release schedule, and decide whether to move to the 24 line.
- Phase 0B: add native toolchain configuration (CMake presets, `vcpkg.json` with a baseline) per [ADR-0006](ADR-0006-polyglot-stack.md).
- Phase 3A: decide the Node.js LTS line for services and record it.
- When OD-13 is decided: configure the private registry and scope, still with no public publication.

## Owner decisions pending

- Private package scope and registry for internal packages (OD-13).
- Whether a monorepo build orchestrator or remote cache is ever adopted (only by ADR, with owner approval of any third-party service).

## References

- [`CLAUDE.md`](../../CLAUDE.md) sections 0, 4, 10 and 12
- pnpm workspaces: https://pnpm.io/workspaces
- pnpm settings (`engine-strict`, `onlyBuiltDependencies`): https://pnpm.io/settings
- Corepack: https://nodejs.org/api/corepack.html
