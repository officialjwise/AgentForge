# Phase 12: Forge IDE (phase overview and exit gate)

## 1. Header

| Field | Value |
|---|---|
| ID | 12 |
| Title | Forge IDE: branded Code - OSS desktop editor (phase overview and exit gate) |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions (final authority, including licensing, branding and signing decisions). Implementation by Claude Code sessions under owner review. |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | None (this is the phase overview) |
| Subphases | [12A: Pinned Code - OSS, branding, licensing, registry](12a-code-oss-fork-branding.md), [12B: Integrated agent surfaces and optional ForgeComputer](12b-integrated-agent-surfaces.md), [12C: Signed builds, updates and rollback](12c-signed-builds-updates.md) |
| Prerequisites | Phase 11 gate passed (Forge Extension validated first, as CLAUDE.md requires); Phase 9A signing and provenance pipeline; [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) accepted after owner and legal review before any upstream vendoring |
| Estimated session count | 12A: 2 to 4. 12B: 3 to 5 (plus 1 to 2 for the optional ForgeComputer slice if authorized). 12C: 2 to 4. Gate: 1. Estimates, not commitments. |
| Environment class | Local macOS (primary; macOS ARM64 builds and tests). Hosted CI runners for Windows, Linux and macOS x64 packaging. No Linux lab use (the lab is reserved for native Linux validation). |

This file owns the Phase 12 exit gate and shared context. Implementation happens in 12A, 12B and 12C.

## 2. Objective and outcome

Deliver Forge IDE, the "professionally branded desktop editor based on Code - OSS" from CLAUDE.md section 1, keeping normal editor affordances (Explorer, search, Git, debug, terminal, command palette, extensions, settings, themes, accessibility and keyboard shortcuts) and adding integrated AgentForge surfaces. CLAUDE.md section 11 lists the Phase 12 build scope: fork pinned Code - OSS; branding, welcome quick actions, secure webviews, agent/chat, artifact previews, terminal, browser panel, optional capability-gated ForgeComputer graphical interaction, Git, deployment, evidence/incident UI, extension distribution and update pipeline.

When Phase 12 is complete:

1. Forge IDE builds reproducibly from a pinned Code - OSS release (tag and commit SHA recorded) plus an ordered, documented patch queue, with a written security-update process.
2. Branding is original (no Microsoft or Cursor names, logos or assets); MIT and third-party notices are preserved; no unauthorized Visual Studio Marketplace access; the extension registry is Open VSX (subject to its terms) or an approved private registry, as the owner decides.
3. The welcome page offers the quick actions from Master Prompt section 5 and the CLAUDE.md section 2 cards as real prefilled workflows with realistic states, cancellation, errors, budgets and approvals; agent/chat, artifact previews, terminal stream, browser panel, Git, deployment and evidence/incident views work against real services.
4. Signed installable builds exist for each declared platform, with SBOM, checksums, provenance, secure update manifests, rollback and revocation, verified by clean install, update and uninstall tests on each claimed target.
5. Undeclared or unvalidated targets are labeled unsupported; missing signing credentials are recorded as **Blocked**, never as passed.
6. No public release happens. Distribution stays private until the owner explicitly approves (Phase 13 pilot, Phase 14 launch).

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    G11["Phase 11 gate: extension validated"] --> A12["12A: pinned Code - OSS, patches, branding, registry"]
    ADR9["ADR-0009 accepted by owner and legal review"] --> A12
    A12 --> B12["12B: welcome actions and agent surfaces"]
    A12 --> C12["12C: signing, SBOM, updates, rollback"]
    P9A["9A: provenance and signing pipeline"] --> C12
    B12 --> F12["12B optional: ForgeComputer bounded slice"]
    B12 --> GATE["Phase 12 exit gate"]
    C12 --> GATE
    GATE --> P13["13: enterprise hardening"]
    GATE --> P14D["14D: download distribution"]
```

12B and 12C may proceed in parallel after 12A produces an unsigned, branded development build. The optional ForgeComputer slice is not required for the gate; if it is not authorized, it stays **Planned**.

Verify before any Phase 12 session:

| Prerequisite | How to verify | If missing |
|---|---|---|
| Phase 11 gate | `docs/planning/current.md` and the Phase 11 gate handoff show PASS | Stop; Phase 12 cannot start |
| ADR-0009 status | Read the ADR; status must be Accepted with the owner's licensing review recorded | 12A may only prepare non-vendoring work (scripts design, branding assets, review package); vendoring is **Blocked** |
| Extension package | `apps/vscode-extension` builds a VSIX and passes its tests | 12B blocked |
| Signing pipeline | Phase 9A handoff documents blob signing, provenance and SBOM generation | 12C signing **Blocked**; unsigned internal builds only |
| Owner decisions | Product name, bundle IDs, URL protocol, registry, declared platforms, signing accounts (see section 7) recorded in [docs/planning/decisions.md](../docs/planning/decisions.md) | Use visibly non-final placeholders and record the decision as pending |
| Disk and memory headroom | `df -h`, Activity Monitor memory pressure; Code - OSS builds need many GiB of disk and substantial RAM | Build in CI, or stage the build; never run it alongside the lab VM or the full local stack |

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (Forge IDE, distribution and updates), section 2 (welcome and navigation UX, artifact preview rules), section 5 (ForgeComputer, browser and web), sections 10 (Code - OSS vendoring only after ADR and licensing review), 11 and 12.
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md), [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md), [ADR-0005](../docs/adr/ADR-0005-shared-design-tokens.md), Phase 9A and 11 ADRs.
5. [LICENSING.md](../LICENSING.md), [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md), [docs/design/brand-guidelines.md](../docs/design/brand-guidelines.md), [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md).
6. SRS sections `IDE`, `EXT`, `REL`, `BRD`, `SEC` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
7. Phase 11 prompts ([11](11-web-vscode-extension.md), [11a](11a-design-system-forge-web.md), [11b](11b-vscode-extension.md)) and [09a](09a-build-provenance-registry.md).
8. Upstream: https://github.com/microsoft/vscode and https://code.visualstudio.com/docs/supporting/faq (license distinctions between Code - OSS and the Microsoft product). Read current versions at implementation time and record the access date.

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason | Lower-cost alternative | Escalation |
|---|---|---|---|---|
| Gate verification | `opus`, effort `high` | Licensing, signing, update security and regression evidence review across platforms | `sonnet` at `high` for documentation reconciliation | Any branding or license compliance doubt, update-security flaw or signature failure: `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits) or `opus` at `xhigh` |

Start: `claude --model opus --effort high`, or `/model opus` and `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later (`claude update`). Confirm availability in your own `/model` picker. This choice is about the session that builds AgentForge, not AgentForge's runtime providers. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md).

## 6. Environment and language/tooling matrix

| Work | Environment | Notes |
|---|---|---|
| Upstream fetch, patch application, branded dev builds, macOS ARM64 packaging and tests | Local macOS (M2, 8 GiB) | Toolchain required by the pinned upstream (its own Node.js version, package manager, Python, Xcode command line tools); verify from the upstream tag, do not assume. Close other heavy workloads. |
| macOS x64, Windows, Linux packaging | Hosted CI runners | Non-privileged; signing only through protected CI environments with owner-held credentials |
| Install/update/uninstall verification | Local macOS ARM64; CI runners or owner-provided machines for other targets | A target without an available verification environment stays unsupported |
| Linux lab `agentforge-lab` | Not used | Headless guest reserved for native Linux validation; no IDE builds there |
| Coolify VPS | Never | Excluded |

**Hard boundaries:** no Coolify VPS access; no paid resources (Apple Developer Program, Windows code-signing certificates, CDN or storage) without explicit owner approval; no public release, public channel or public registry publication; signing keys never in source, CI logs or client apps; no Microsoft or Cursor branding or assets; no fabricated results.

## 7. Scope and explicit exclusions

In scope for Phase 12: section 2, split across 12A, 12B and 12C.

Owner decisions this phase must request or record (never invent values): final product name and wordmark use; application and bundle identifiers (need an owner-controlled reverse-DNS namespace; no invented domain); URL protocol name; extension registry (Open VSX under its terms, or private registry); declared platform list; Apple Developer Program enrollment; Windows signing certificate type and provider; update and artifact hosting; security-update response targets; crash reporting (default off).

Excluded:

- Browser-hosted IDE or remote workbench server.
- Public release, public update channel, public registry listing, website download links (14D wires them after approval).
- Deep workbench rewrites when the extension API suffices.
- Access to the user's macOS desktop for agent control (ForgeComputer is an isolated execution-plane environment only).
- Microsoft proprietary extensions whose licenses restrict use to Microsoft products.

## 8. Phase-wide architecture and module boundaries

```mermaid
flowchart TD
    UP["Pinned Code - OSS tag and commit"] --> FETCH["fetch script with checksum"]
    FETCH --> SRC["gitignored upstream checkout"]
    PQ["apps/desktop-ide/patches: ordered series"] --> APPLY["apply-patches script"]
    SRC --> APPLY
    PROD["product overrides and branding assets"] --> APPLY
    APPLY --> BUILD["branded build"]
    EXT["bundled AgentForge extension from 11B"] --> BUILD
    INT["IDE integration extension: welcome, panels"] --> BUILD
    BUILD --> PKG["platform packages"]
    PKG --> SIGN["signing, notarization, SBOM, provenance"]
    SIGN --> MAN["signed update manifests per channel"]
```

Principles:

- **Extension-first:** implement AgentForge features as built-in extensions using public extension APIs (reusing 11B). Patch the workbench only for what the API cannot do: product configuration, branding, default welcome experience, update service wiring, gallery configuration, telemetry removal. Every patch has a written justification and is tracked in a patch inventory with line counts.
- **Upstream isolation:** the upstream checkout is not committed (unless ADR-0009 decides otherwise); the repository holds the lock file, patches, overrides, assets, scripts and tests under `apps/desktop-ide/`.
- **Shared design:** IDE themes and webviews use `@agentforge/ui` tokens; the IDE follows the user's selected theme and accessibility settings.
- **Shared contracts and identity:** the IDE uses the same API, OIDC flow (system browser with PKCE) and permissions as the extension, CLI and Forge Web.

## 9. Functional and nonfunctional requirements (phase level)

Detailed tables live in the subphases (areas `FR-IDE-*`, `NFR-IDE-*`, `FR-REL-*`, `NFR-REL-*`, `NFR-SEC-*`, `FR-BRD-*`).

| Ref | Requirement | Verification |
|---|---|---|
| 12-P1 | Reproducible build from the recorded upstream tag, commit and patch series | Two clean builds produce the same patch application result; build inputs recorded |
| 12-P2 | Branding compliance: no Microsoft or Cursor trademarks or assets in user-facing branding | Automated asset and string scan with a reviewed allowlist for license texts, plus owner review |
| 12-P3 | License compliance: upstream MIT license and third-party notices shipped and reachable from the app | Package content check |
| 12-P4 | Regression: upstream smoke suite (or documented subset) and AgentForge integration tests pass on each declared platform | Test reports per platform |
| 12-P5 | Signed install, update, rollback, revocation and uninstall verified per declared platform | 12C verification matrix |
| 12-P6 | Secure integration: webviews with CSP, no tokens in webviews, validated protocol handler, sign-in through the system browser, no secrets in the app bundle | Security test suite |

## 10. Contracts and versioning (phase level)

- Upstream lock record: `{ upstream_repo, tag, commit_sha, archive_sha256, fetched_at, node_version, package_manager_version }`.
- Patch header fields: purpose, upstream files touched, reason the extension API is insufficient, owner, upstream contribution possibility, last rebased tag.
- Product version scheme: SemVer for Forge IDE with the upstream version recorded as build metadata (for example `<forge-version>+code-oss.<upstream-version>`); final scheme in ADR-0011 or a Phase 12 ADR.
- Update manifest schema and channel model are owned by 12C and shared with 14D.
- Quick-action catalog contract is shared with Forge Web and the extension (Phase 11).

## 11. Security, privacy and trust boundaries (phase level)

| STRIDE | Threat | Control |
|---|---|---|
| S | Malicious update server or manifest | Signed manifests with pinned public keys, sequence numbers and expiry; OS-level code signature checks |
| T | Tampered upstream source or patches | Pinned commit and archive checksum; patches reviewed in PRs; CI dry-run apply |
| R | Unclear origin of a shipped build | SLSA/in-toto provenance, SBOM and release records from 9A |
| I | Telemetry or crash data sent to unapproved endpoints | Telemetry removed or disabled; crash reporting off unless approved; network allowlist test |
| D | Revoked or broken release keeps running | Revocation list in manifests; rollback manifests |
| E | Webview or protocol-handler abuse | Strict CSP, no Node integration in webviews, validated `forge-ide://` (proposed) URIs, untrusted workspace restrictions |

Privacy: no data to Microsoft endpoints; extension gallery calls only to the approved registry; AgentForge context sharing follows 11B consent rules.

## 12. Evidence, audit and forensic impacts

Every distributed build has provenance (source commit, upstream lock, patch series hash, builder identity), SBOM, checksums and signature records stored with the release record (9A). IDE-originated actions are audited server-side like extension actions, labeled with the IDE client and version. Release approvals, revocations and rollbacks are audited release-management events.

## 13. Ordered implementation (subphase order)

1. 12A: ADR-0009 check, upstream pinning, fetch and patch scripts, branding, product configuration, registry configuration, telemetry removal, regression baseline, unsigned macOS ARM64 dev build.
2. 12B: bundle the 11B extension as built-in, IDE integration extension (welcome quick actions, panels, status bar), artifact previews, browser panel, terminal, Git, deployment and evidence/incident UI; optional ForgeComputer slice only if Daniel authorizes it at session start.
3. 12C: platform packaging, signing and notarization (or recorded BLOCKED), SBOM, update manifests, rollback and revocation, install/update/uninstall verification.
4. Gate session: verify the exit gate on each declared platform and record evidence.

## 14. Error handling and recovery (phase level)

Patch application fails closed (no partial builds). Build scripts are idempotent and stage outputs in build directories. Update failures leave the installed version runnable; failed downloads are discarded on hash mismatch. Agent surfaces handle API outages with clear states and never fake progress.

## 15. Test plan for the exit gate

| Suite | Content | Label per platform |
|---|---|---|
| Build reproducibility | Clean fetch, patch, build from recorded inputs | PASS/FAIL |
| Branding and license | Asset and string scan, notices present, About dialog attribution, registry configuration | PASS/FAIL |
| Regression | Upstream smoke subset, built-in extension activation, AgentForge integration tests | PASS/FAIL/BLOCKED |
| Install lifecycle | Clean install, launch, update N-1 to N, rollback, revoked version refused, tampered artifact refused, uninstall | PASS/FAIL/BLOCKED |
| Signing | `codesign`/`spctl`/notarization (macOS), Authenticode verification (Windows), signature checks (Linux) | PASS/BLOCKED (missing credentials) |
| Secure integration | Webview CSP, token canaries, protocol handler fuzzing, sign-in via system browser | PASS/FAIL |

## 16. Reproducible commands

Placeholders until the scripts exist (12A and 12C create them):

```bash
apps/desktop-ide/scripts/fetch-upstream.sh        # placeholder
apps/desktop-ide/scripts/apply-patches.sh         # placeholder
apps/desktop-ide/scripts/build.sh --platform darwin-arm64   # placeholder
apps/desktop-ide/scripts/verify-branding.sh       # placeholder
apps/desktop-ide/scripts/verify-install.sh --target darwin-arm64   # placeholder, 12C
```

## 17. CI, documentation and traceability updates

CI: patch dry-run apply on every PR touching `apps/desktop-ide/`; branding and license scan; platform packaging jobs on hosted runners; signing jobs only in protected environments requiring owner approval. Docs: ADRs, `apps/desktop-ide/README.md`, upstream and security-update process document, [LICENSING.md](../LICENSING.md), [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md), [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md), [docs/traceability/matrix.md](../docs/traceability/matrix.md) (`IDE`, `REL` IDs), [CHANGELOG.md](../CHANGELOG.md).

## 18. Phase 12 exit gate and acceptance criteria

**Exit gate (CLAUDE.md section 11, verbatim in substance):** Signed installable builds for declared platforms, upstream license and branding compliance, regression/extension tests, update/rollback and secure integration.

- [ ] Declared platform list approved by the owner and recorded; every other target labeled unsupported.
- [ ] For each declared platform: signed (and notarized on macOS) installable build; install, update, rollback, revocation and uninstall verification PASS; or the platform is removed from the declared list, or recorded as BLOCKED (for example missing signing certificate) and the gate stays open for it.
- [ ] Upstream license and notices shipped; branding scan PASS; owner branding review recorded.
- [ ] Regression and extension tests PASS on each declared platform.
- [ ] Secure integration suite PASS.
- [ ] Upstream pin, patch inventory and security-update process documented and exercised at least once (a dry-run rebase onto a newer upstream tag in a branch).
- [ ] Docs, traceability, ADRs, evidence and handoff updated; owner review recorded. No public release.

## 19. Review, rollback and known limitations

Review: licensing and branding (owner, with legal review per ADR-0009), patch inventory, signing and update security. Rollback: signed rollback manifests (12C); source rollback by reverting patch PRs and re-pinning the previous upstream lock. Known limitations to record: platforms not validated, Windows ARM64 and Linux ARM64 status, marketplace limitations versus Microsoft VS Code, ForgeComputer not included unless authorized.

## 20. Git delivery

Branches: `feat/forge-ide-upstream` (12A), `feat/forge-ide-agent-surfaces` (12B), `feat/forge-ide-forgecomputer` (optional), `feat/forge-ide-signed-builds` (12C), `chore/phase-12-gate`; upstream rebases use `chore/ide-upstream-<tag>`. Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within the session scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker; never report a pending PR as merged. No public distribution, paid resources, credential access, production deployment or Coolify VPS access. Stop at the phase boundary; do not start Phase 13.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-phase-12-gate.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md), plus updates to [docs/planning/current.md](../docs/planning/current.md): per-platform verification matrix with PASS/FAIL/BLOCKED/NOT RUN, upstream tag and commit, patch inventory, signing status per platform, SBOM and provenance locations, branding and license review status, owner decisions still pending, PR URLs and merge SHAs, recommended model for Phase 13 and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/12-forgeide.md completely. Execute only the Phase 12 exit-gate verification (12A, 12B and 12C must already be merged): verify signed builds, license and branding compliance, regression and extension tests, update and rollback, and secure integration for each declared platform, record real evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
