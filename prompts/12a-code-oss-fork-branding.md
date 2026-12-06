# 12A: Pinned Code - OSS, patch queue, branding, licensing and extension registry

## 1. Header

| Field | Value |
|---|---|
| ID | 12A |
| Title | Pinned Code - OSS upstream, patch queue, security-update process, original branding, licensing and registry |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Licensing and branding acceptance is an owner decision with legal review. |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | [Phase 12 overview and exit gate](12-forgeide.md) (also read it) |
| Prerequisites | Phase 11 gate passed; [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) accepted after owner and legal review (hard gate for vendoring); owner decisions on name, identifiers and registry recorded or explicitly pending |
| Estimated session count | 2 to 4 (S1 licensing review package and scripts design if ADR-0009 is not yet accepted; S2 pin, fetch, patch tooling, product configuration; S3 branding, registry, network and branding tests, regression baseline; S4 security-update dry run). Estimate, not a commitment. |
| Environment class | Local macOS (primary). Hosted CI for patch dry-run checks. No Linux lab. |

## 2. Objective and outcome

Establish the controlled foundation for Forge IDE: a pinned Code - OSS upstream, an ordered and documented patch queue, a written security-update process, original AgentForge branding with no Microsoft or Cursor assets, preserved MIT and third-party notices, and an extension registry configuration that respects marketplace terms (Open VSX subject to its terms, or an approved private registry). CLAUDE.md section 10 requires that the upstream checkout, submodule or vendor strategy happens "only after an ADR and licensing review"; this subphase enforces that gate.

Outcome when done:

1. ADR-0009 is Accepted by the owner with a recorded licensing review, or this subphase stops after preparing the review package and the gate is recorded as **Blocked**.
2. `apps/desktop-ide/` contains an upstream lock record, fetch and patch scripts, an ordered patch series with headers, product configuration overrides, original branding assets and tests. The upstream checkout itself is gitignored unless the ADR decides otherwise.
3. An unsigned, branded development build for macOS ARM64 launches on Daniel's Mac, shows Forge IDE branding with an About dialog that credits Code - OSS and exposes licenses, sends no network traffic to unapproved hosts, and passes the documented regression baseline.
4. A security-update process exists and has been exercised once as a dry-run rebase onto a newer upstream tag in a branch.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    REV["Licensing review package"] --> ADR9["ADR-0009 accepted by owner"]
    ADR9 --> PIN["Pin upstream tag and commit"]
    PIN --> FETCH["Fetch script with integrity check"]
    FETCH --> PATCH["Patch queue tooling and series"]
    PATCH --> PROD["Product configuration overrides"]
    PROD --> BRAND["Original branding assets"]
    BRAND --> REG["Registry configuration per owner decision"]
    REG --> TESTS["Branding, license, network and regression tests"]
    TESTS --> DEV["Unsigned macOS ARM64 dev build"]
    DEV --> SEC["Security-update dry-run rebase"]
    DEV --> B12["12B"]
    DEV --> C12["12C"]
```

Verify before starting:

- ADR-0009 status and text; [LICENSING.md](../LICENSING.md) and [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) current contents.
- Owner decisions in [docs/planning/decisions.md](../docs/planning/decisions.md): product name, application name, data folder name, bundle identifier namespace, URL protocol, registry choice, crash reporting, declared platforms.
- Brand assets and guidelines from [docs/design/brand-guidelines.md](../docs/design/brand-guidelines.md) and `packages/ui` (wordmark, mark, color tokens). Icons for the app must be original; check whether 0A produced a vector mark suitable for app icons.
- `pnpm-workspace.yaml` currently includes `apps/*`. An upstream checkout under `apps/desktop-ide` has its own `package.json` and lockfile and must be excluded from the pnpm workspace, Prettier, lint, typecheck and root CI checks.
- Disk space (`df -h`), memory pressure and that the lab VM and local service stack are stopped before building.
- The toolchain the pinned upstream tag requires (its Node.js version file, package manager, Python, Xcode command line tools). Do not install software without Daniel's approval; record missing tools as blockers.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (Forge IDE: branding, MIT notices, registry, pinned upstream, patch queue, security updates), section 4 (licensing and dependency approvals), section 10 (vendoring only after ADR and licensing review) and section 14 (Code - OSS references).
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 12 overview](12-forgeide.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md), [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md), [ADR-0005](../docs/adr/ADR-0005-shared-design-tokens.md).
5. [LICENSING.md](../LICENSING.md), [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md), [docs/design/brand-guidelines.md](../docs/design/brand-guidelines.md).
6. SRS sections `IDE`, `BRD`, `REL`, `SEC` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
7. Upstream sources, read at implementation time with access dates recorded: https://github.com/microsoft/vscode (license, README build instructions, `product.json`, `ThirdPartyNotices.txt`, release tags), https://code.visualstudio.com/docs/supporting/faq (Code - OSS versus the Microsoft product), the Visual Studio Marketplace terms, the Open VSX terms of use and publisher agreement, and the license of each built-in or bundled extension and icon set.

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason |
|---|---|---|
| All 12A sessions | `opus`, effort `high` | Large unfamiliar build system, licensing-sensitive decisions, patch maintenance |

Lower-cost alternative: `sonnet` at `high` for branding asset integration and documentation once tooling is merged. Escalation triggers: upstream build failures not explained by documented prerequisites, patch conflicts touching security-relevant workbench code, any licensing ambiguity (escalate to the owner for legal review; a model cannot provide legal clearance), Electron security configuration questions. For deep review use `opus` at `xhigh` or `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits).

Start: `claude --model opus --effort high` or `/model opus`, `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Step | Environment | Tooling (verify at the pinned tag; pin; no `latest`) |
|---|---|---|
| Licensing review package, ADR, scripts | Local macOS or cloud | Markdown, POSIX shell, Node scripts |
| Upstream fetch, patch apply, dev build, regression baseline | Local macOS (M2, 8 GiB) | Upstream-required Node.js version (may differ from the monorepo's Node 22 line; use a per-directory version only if an approved version manager exists), upstream package manager, Python 3, Xcode command line tools, Git |
| Patch dry-run apply | Hosted Linux CI | Fetch at pinned commit, apply series, no build (keeps CI cost low) |
| Linux lab | Not used | Reserved for native Linux validation |
| Coolify VPS | Never | Excluded |

Resource rules for the 8 GiB Mac: stop the lab VM and local service stack before building; build one target at a time; record peak memory and build duration actually observed; if the build cannot complete locally, record BLOCKED with the observed failure and propose a CI build (hosted macOS minutes for private repositories may consume paid allowance; ask the owner first).

**Hard boundaries:** no Coolify VPS access; no paid resources; no publication of builds or extensions; no Microsoft or Cursor names, logos, icons or assets in Forge IDE branding; no Visual Studio Marketplace configuration; no real secrets; no fabricated results.

## 7. Scope and explicit exclusions

In scope: licensing review package, ADR-0009 gate check, upstream pin and fetch, patch tooling and initial patch series, product configuration, original branding, registry configuration, telemetry and network hardening, notices, regression baseline, security-update process and dry run, unsigned macOS ARM64 dev build.

Excluded:

- AgentForge feature surfaces (12B), signing, notarization, installers and updates (12C).
- Bundling Microsoft extensions whose licenses restrict use to Microsoft products; verify each extension's license instead of assuming.
- Configuring the Visual Studio Marketplace or proxying it.
- Copying VSCodium or other forks' scripts without a license review; they may be studied as references, and reuse requires preserving their notices and recording the decision in ADR-0009.
- Committing the full upstream tree unless ADR-0009 explicitly chooses vendoring.
- Windows and Linux packaging (12C).

## 8. Architecture and module boundaries

```text
apps/desktop-ide/
  README.md                       # what this is, build prerequisites, limitations
  UPSTREAM.md                     # pinned tag log, rebase history, security-update process
  upstream.lock.json              # pinned upstream record (schema in section 10)
  patches/
    series                        # ordered list of patch files
    0001-product-branding-strings.patch
    0002-default-settings-telemetry-off.patch
    0003-welcome-startup-editor-hook.patch      # minimal hook for 12B
    ...                           # each with the header in section 10
  product/
    product.overrides.json        # merged into upstream product.json by script
    builtin-extensions.json       # curated list with license per entry
  branding/
    icons/{darwin,win32,linux}/   # original assets generated from approved vector sources
    source/                       # vector sources and generation script
    ATTRIBUTION.md                # asset ownership and generation record
  scripts/
    fetch-upstream.sh             # fetch exact commit into .upstream/vscode, verify
    apply-patches.sh              # apply series with 3-way, fail closed
    refresh-patches.sh            # export patches from a local patch branch
    check-patches.sh              # CI dry run
    merge-product-json.mjs        # deterministic JSON merge with schema validation
    build-dev.sh                  # local dev build wrapper (placeholder task names until verified)
    verify-branding.sh            # string and asset scan
    verify-network.sh             # outbound request allowlist test
  tests/
    branding/  network/  product/  patches/
  .upstream/                      # gitignored upstream checkout and build output
```

Boundaries:

- The monorepo excludes `apps/desktop-ide/.upstream/**` from the pnpm workspace (negated pattern in `pnpm-workspace.yaml`), Prettier, ESLint, TypeScript and root CI checks. Verify that `pnpm install` at the root does not try to install upstream dependencies.
- Changes to upstream behavior happen only through `patches/` or `product/` overrides, never by editing the gitignored checkout and forgetting to export.
- AgentForge features live in built-in extensions added by 12B, not in core patches, unless the patch header justifies why the extension API is insufficient.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-IDE-*`, `NFR-IDE-*`, `FR-BRD-*`, `NFR-SEC-*`, `NFR-REL-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Requirement |
|---|---|
| 12A-F01 | Licensing review package covering: Code - OSS source license (MIT) versus the Microsoft-branded product license; trademarks (Visual Studio Code and related marks); Visual Studio Marketplace terms; Open VSX terms; licenses of built-in extensions, bundled extensions, icon and font sets (for example codicons, whose license terms must be checked at the pinned version); Electron and Chromium notices; obligations for distributing modified MIT code within a proprietary product; proposed About and notices presentation. Outcome recorded in ADR-0009 by the owner. |
| 12A-F02 | Upstream pinned to an exact stable release tag and commit SHA chosen at implementation time (latest stable whose bundled Electron has no known unpatched critical advisory at selection time); selection rationale recorded |
| 12A-F03 | Fetch script retrieves exactly the pinned commit, verifies the commit SHA (and archive SHA-256 if an archive is used), refuses on mismatch, writes only under `.upstream/` |
| 12A-F04 | Patch series applied in order with three-way merge; any conflict fails the build with the failing patch named; no partial output kept |
| 12A-F05 | Product overrides: `nameShort`, `nameLong`, `applicationName`, `dataFolderName`, `darwinBundleIdentifier`, Windows identity fields (mutex, directory, registry value, AppUserModelId, app IDs as newly generated GUIDs recorded once and never reused from upstream), `linuxIconName`, `urlProtocol`, issue, license, privacy and documentation URLs (owner-approved values or omitted), `extensionsGallery` per owner decision, telemetry-related keys absent; verify exact field names at the pinned tag |
| 12A-F06 | Default settings: telemetry level off; crash reporter disabled unless approved; update mode controlled by 12C; startup editor hook for the 12B welcome page |
| 12A-F07 | User-facing strings and assets free of Microsoft and Cursor branding; About dialog shows Forge IDE name, version, the upstream version and attribution "based on Code - OSS", and links to bundled license texts |
| 12A-F08 | Original icons for macOS, Windows and Linux generated reproducibly from approved vector sources, with attribution records |
| 12A-F09 | Registry configuration: none (sideload only) until the owner decides; then Open VSX endpoints under its terms or an approved private registry; never the Visual Studio Marketplace |
| 12A-F10 | Curated built-in extension list with license per entry; restricted-license extensions excluded |
| 12A-F11 | Security-update process document: sources monitored (upstream releases and advisories, Electron security releases), triage steps, rebase branch naming, regression requirements, release through 12C, response targets as owner-approved values |
| 12A-F12 | Regression baseline: upstream unit and smoke suites (or a documented subset) run on the unpatched pinned upstream and on the branded build; differences explained |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 12A-N01 | Two clean fetch-and-apply runs from the same lock produce identical patched trees (hash of the tree excluding build output) | Script comparison |
| 12A-N02 | Branding scan: zero unallowlisted matches for Microsoft and Cursor product names, logos or asset hashes in user-facing resources; allowlist limited to license and notice texts and reviewed upstream internals | `verify-branding.sh` |
| 12A-N03 | Network: launching the dev build, opening a folder, running the command palette and opening settings produces zero requests to hosts outside the approved allowlist (empty by default) | `verify-network.sh` with a logging proxy |
| 12A-N04 | Patch budget recorded: number of patches and changed lines per patch; any patch over 300 changed lines needs an explicit justification in its header | Patch inventory |
| 12A-N05 | CI patch dry run completes on hosted Linux within the job time budget recorded at first run | CI |
| 12A-N06 | Peak memory and duration of the local macOS ARM64 dev build recorded as observed values | Build log |

## 10. Contracts, domain models, serialization and versioning

`upstream.lock.json`:

```json
{
  "schema_version": 1,
  "upstream_repository": "https://github.com/microsoft/vscode",
  "tag": "<pinned tag, recorded at implementation>",
  "commit_sha": "<40-hex SHA, recorded at implementation>",
  "archive_sha256": null,
  "selected_at": "<ISO 8601 date>",
  "selection_rationale": "<short text>",
  "toolchain": { "node": "<from upstream>", "package_manager": "<from upstream>", "python": "<observed>" },
  "patch_series_sha256": "<hash of series file plus patch contents>"
}
```

Placeholders in angle brackets are filled only with observed values; never invent a tag or SHA.

Patch header (top of each patch file, above the diff):

```text
Forge-Patch: 0003-welcome-startup-editor-hook
Purpose: open the AgentForge welcome view as the startup editor
Upstream-Files: src/vs/workbench/...
Why-Not-Extension-API: <reason>
Owner: <role>
Upstreamable: no | possible | proposed
Last-Rebased-On: <tag>
```

Versioning: Forge IDE versions follow the scheme decided in ADR-0011 or a Phase 12 ADR, carrying the upstream version as metadata. A change of upstream tag is a new lock revision with a rebase log entry in `UPSTREAM.md`. Product override keys are validated against a schema so a renamed upstream key fails the build instead of being silently ignored. User data folder names must remain stable across versions once released; changing them requires a migration plan.

## 11. Security, privacy and trust boundaries

Trust boundaries: upstream repository (external, pinned), upstream build-time dependencies fetched by its package manager (external supply chain), our patches and overrides (reviewed), the build machine (Daniel's Mac or CI), the built app (distributed later), extension registries (external).

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Fetch from a spoofed source | HTTPS fetch from the pinned repository URL; commit SHA verification | Mismatched SHA test |
| T | Upstream dependency compromise during install | Use the upstream lockfile exactly; build as a non-root user; no AgentForge secrets present in the build environment; record dependency inventory for SBOM in 12C | Environment check in build script |
| T | Unreviewed edits in the gitignored checkout | Build only from fetch plus series; `check-patches.sh` verifies the tree hash | N01 |
| R | Unknown origin of a patch | Patch headers, PR review, `UPSTREAM.md` log | Header lint |
| I | Telemetry, crash reports or gallery calls leak data | Telemetry off, crash reporter off, gallery unset by default, network allowlist test | N03 |
| D | Upstream rebase blocked for a long time leaves known vulnerabilities | Security-update process with owner-approved response targets; patch budget to keep rebases small | Dry-run rebase |
| E | Built-in extension with excessive capabilities | Curated list with license and capability review | Product test |

Privacy: the dev build must not contact Microsoft services; settings sync remains unavailable unless a separately approved service exists.

## 12. Evidence, audit and forensic impacts

12A builds are unsigned development builds and are not distributed. Record for each dev build: lock record, patch series hash, toolchain versions, build command, exit status, observed duration and memory. These records feed the 12C provenance and SBOM. Licensing review outcome and branding approval are recorded as owner decisions with dates in [docs/planning/decisions.md](../docs/planning/decisions.md).

## 13. Ordered implementation steps

1. Read ADR-0009. If it is not Accepted: write the licensing review package (requirement 12A-F01) as a linked document, for example `docs/architecture/forge-ide-upstream.md`, list the owner questions, update ADR-0009's open questions, and stop. Record 12A as **Blocked** on owner review.
2. With ADR-0009 Accepted: create `apps/desktop-ide/` skeleton, exclusions in `pnpm-workspace.yaml`, `.gitignore`, Prettier and lint ignore files.
3. Select the upstream tag (read upstream release notes and Electron advisories at that time), write `upstream.lock.json`, implement `fetch-upstream.sh` with verification.
4. Run the upstream's documented build on the unmodified checkout once to establish the toolchain and regression baseline; record observed results.
5. Implement `apply-patches.sh`, `refresh-patches.sh` and `check-patches.sh`; create the initial patches (strings, default settings, startup editor hook) with headers.
6. Implement `merge-product-json.mjs` with a schema for the keys we set; add `product.overrides.json` using owner decisions or visibly non-final placeholders (never an invented domain in identifiers).
7. Produce original icons from approved vector sources with a generation script; replace upstream icons through the build step; write `branding/ATTRIBUTION.md`.
8. Configure the registry per owner decision (default: none); write `builtin-extensions.json` with license per entry.
9. Implement `verify-branding.sh` and `verify-network.sh`; run them on the dev build.
10. Build the branded macOS ARM64 dev build; launch; check About dialog, licenses, settings, command palette, Explorer, search, Git, debug and terminal affordances.
11. Write `UPSTREAM.md` with the security-update process; do a dry-run rebase onto a newer upstream tag in a `chore/ide-upstream-<tag>` branch (do not merge if it is not needed yet); record conflicts and effort.
12. Update docs, notices, traceability and handoff.

## 14. Error handling, retry, idempotency, concurrency and recovery

- Scripts use `set -euo pipefail`, validate inputs, print the failing step and exit non-zero; temporary directories are cleaned on exit.
- Fetch is idempotent: an existing checkout at the correct SHA is reused after verification; any mismatch triggers a clean re-fetch into a fresh directory, never an in-place fix.
- Patch application is atomic from the caller's view: apply into a fresh copy or reset the checkout to the pinned commit before applying.
- Network fetch retries with bounded backoff (3 attempts) only for transport errors, never for verification failures.
- Builds do not run concurrently in the same checkout; the build script takes a lock file.
- Recovery from a failed rebase: abandon the branch, keep the previous lock; nothing on `main` changes.

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit | `merge-product-json.mjs` schema validation, unknown and renamed keys, deterministic output; patch header lint | Local and CI |
| Script tests | Fetch with wrong SHA refused; apply with a deliberately conflicting fixture patch fails closed; refresh round trip reproduces identical patches | Local and CI |
| Reproducibility | N01 two clean runs | Local |
| Branding | N02 scan over resources, product configuration, About dialog strings; manual screenshot review | Local |
| Network | N03 with a logging proxy and an empty allowlist | Local |
| Regression | Upstream unit and smoke subset on unpatched and branded builds; documented differences | Local (record PASS/FAIL per suite) |
| Licensing | Presence of upstream license and notices in the built app; built-in extension license table complete | Local |

Every result is recorded as PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE with command and exit status. Upstream test failures that also fail on the unpatched baseline are recorded as baseline failures, not hidden.

## 16. Reproducible commands

All are placeholders until created in this subphase; upstream build task names must be read from the pinned tag, not assumed.

```bash
apps/desktop-ide/scripts/fetch-upstream.sh            # reads upstream.lock.json
apps/desktop-ide/scripts/apply-patches.sh
apps/desktop-ide/scripts/check-patches.sh             # CI dry run
apps/desktop-ide/scripts/build-dev.sh darwin-arm64    # wraps the upstream build commands for the pinned tag
apps/desktop-ide/scripts/verify-branding.sh
apps/desktop-ide/scripts/verify-network.sh
pnpm install                                          # confirm upstream is excluded from the workspace
pnpm check                                            # confirm root checks ignore .upstream
```

## 17. CI, documentation and traceability updates (same change)

- CI: `check-patches.sh` on PRs touching `apps/desktop-ide/`; product JSON schema test; branding scan over committed assets; pinned actions; no secrets.
- Docs: ADR-0009 status and decision record; `apps/desktop-ide/README.md`; `UPSTREAM.md`; [LICENSING.md](../LICENSING.md) (Code - OSS obligations); [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md); [docs/design/brand-guidelines.md](../docs/design/brand-guidelines.md) (app icon section); [docs/architecture/module-map.md](../docs/architecture/module-map.md); [CHANGELOG.md](../CHANGELOG.md).
- Evidence: `docs/evidence/phase-12/12a/` with build logs (sanitized), scan outputs, screenshots of About dialog and welcome default, regression reports.
- Traceability: `IDE`, `BRD`, `REL`, `SEC` IDs.

## 18. Acceptance criteria and definition of done

- [ ] ADR-0009 Accepted by the owner with licensing review recorded (otherwise 12A is Blocked after the review package).
- [ ] Upstream pinned with recorded tag and SHA; fetch verification tests PASS.
- [ ] Patch series applies cleanly; conflict fixture fails closed; CI dry run PASS.
- [ ] Product overrides validated; identifiers use owner-approved values or visibly non-final placeholders recorded as pending decisions.
- [ ] Branding scan PASS; About dialog credits Code - OSS and exposes licenses; original icons with attribution.
- [ ] Network allowlist test PASS; telemetry and crash reporting off.
- [ ] Registry configured per owner decision; no Visual Studio Marketplace configuration.
- [ ] Unsigned macOS ARM64 dev build launches with standard editor affordances working; regression baseline recorded.
- [ ] Security-update process written and dry-run rebase recorded.
- [ ] Docs, notices, traceability, evidence and handoff updated.

## 19. Review, rollback and known limitations

Review: owner licensing and branding review; patch inventory review; network test review. Rollback: revert the PR; the previous lock and series stay valid. Known limitations to record: unsigned dev builds only; macOS ARM64 only in this subphase; registry may be sideload-only; upstream test subset rather than full suite if resource-limited; any toolchain blocker on the 8 GiB Mac.

## 20. Git delivery

Branch: `feat/forge-ide-upstream`; rebases on `chore/ide-upstream-<tag>`. Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked (including on ADR-0009), leave the PR open or limit it to the review package, and report the blocker and next action; never report a pending PR as merged. No distribution, paid resources or Coolify VPS access. Stop at the end of 12A.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-12a-code-oss-upstream.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md) and [implementation-status.md](../docs/planning/implementation-status.md): ADR-0009 status, pinned tag and SHA, patch inventory, product identifiers and pending owner decisions, scans and regression results with PASS/FAIL/BLOCKED, observed build memory and duration, dry-run rebase notes, PR URLs and merge SHAs, next subphase (12B or 12C), recommended model and exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/12-forgeide.md and prompts/12a-code-oss-fork-branding.md completely. Execute only 12A: confirm ADR-0009 is accepted (otherwise prepare the licensing review package and stop), pin Code - OSS, build the patch queue, branding, registry configuration and tests, produce an unsigned macOS ARM64 dev build, record evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
