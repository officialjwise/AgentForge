# 14D: Signed downloads, release channels, updates and distribution

## 1. Header

| Field | Value |
|---|---|
| ID | 14D |
| Title | Signed downloads, release channels, version and compatibility metadata, update manifests, rollback and revocation for Forge IDE, CLI and extension |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Declared platforms, channels, artifact hosting and CDN, download gating, signing credentials and any public release are owner decisions. |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): the release administration flow is a panel set in the 11C console on the 3C API |
| Parent phase | [Phase 14 overview and exit gate](14-commercial-saas-launch.md) (also read it) |
| Prerequisites | 12C (IDE packaging, signing, manifests, rollback, revocation); 9A (provenance, SBOM, signing pipeline); 11B (VSIX); 6F (CLI alpha and its build); Phase 3C and Phase 11C (administration API and Platform Administration Console, hardened in Phase 13 M9); Phase 13 M12 (staged release procedure); 14C if downloads are entitlement-gated; [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md); [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md) |
| Estimated session count | 2 to 4 (S1 release metadata model, service and admin; S2 CLI and extension distribution through the shared pipeline; S3 website integration contract and per-target verification; S4 remaining targets). Estimate, not a commitment. |
| Environment class | Local macOS (primary; macOS ARM64 verification). Hosted CI runners for other targets. Signing only in protected environments with owner-held credentials. No Linux lab. |

## 2. Objective and outcome

Complete the "Distribution and updates" scope of CLAUDE.md section 1 for every downloadable product (Forge IDE, Forge CLI, Forge Extension): publish only approved, reproducible, signed release artifacts for supported macOS (ARM64 and x64 where validated), Windows and Linux architectures; include OS and architecture selection, release channels, version and compatibility information, release notes, checksums, SBOM and license notices, installation instructions, code signing and notarization where applicable, extension and CLI distribution, secure update manifests, rollback and revocation procedures. Clearly label unsupported targets. Store binaries in approved artifact storage or CDN, never expose repository credentials, and verify signatures, checksums and clean install, update and uninstall on each claimed target. Keep signing keys out of source and client apps. No public release without explicit owner approval.

Outcome when done:

1. A release metadata model and service covering all three products, fed only by the signed pipeline (artifacts referenced by digest), exposing a public, read-only, signed metadata view of published releases.
2. An audited release administration flow (panels in the Platform Administration Console, `apps/admin`, for the Release Manager role) to create release records, view verification results, request and record owner approval, publish to a channel, roll back and revoke.
3. CLI and extension distribution using the same signing, SBOM, checksum and manifest rules as the IDE (12C).
4. The website `/download` contract (consumed by 14A) and installation and verification instructions for each supported target.
5. A per-product, per-target verification matrix with actual results; unsupported or blocked targets labeled.
6. Only internal and pilot channels in use; a public channel exists only as a tested configuration awaiting owner approval.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    C12["12C: IDE signing, manifests, rollback, revocation"] --> S1["S1: release metadata model, service, admin"]
    A9["9A: provenance and SBOM"] --> S1
    ADM["3C API and 11C console (hardened in 13 M9)"] --> S1
    S1 --> S2["S2: CLI and extension distribution"]
    CLI["6F: CLI build"] --> S2
    EXT["11B: VSIX"] --> S2
    S2 --> S3["S3: website contract and per-target verification"]
    ENT["14C: entitlements, if downloads are gated"] --> S3
    S3 --> S4["S4: remaining targets"]
    S3 --> A14["14A wiring"]
    S4 --> E14["14E"]
```

Verify before starting:

- 12C handoff: target matrix, signing status per target (PASS or BLOCKED), manifest schema and key IDs, release record schema and states, runbook.
- ADR-0011 decisions and open questions; [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md).
- CLI: how 6F builds it (language, packaging), supported targets, whether it has a self-update mechanism; extension: VSIX packaging, registry decision.
- Artifact storage available under owner approval (private storage from Phase 9 or another approved location); CDN decision; budget.
- Owner decisions in [docs/planning/decisions.md](../docs/planning/decisions.md): declared targets per product, channel names, gating (public versus signed-in downloads), hosting, package-manager channels (for example a private Homebrew tap or APT/RPM repositories), download analytics (aggregate only or none).

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely, especially section 1 (distribution and updates; customer documentation release notes), section 4 (signing and private registries), section 9 (build once, signed digests), section 12 (release rules: SemVer, changelog, provenance, checksums, migrations, rollback notes; no public package release unless owner changes policy).
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 14 overview](14-commercial-saas-launch.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md) and [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md) (primary references for this subphase); [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [ADR-0010](../docs/adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) if downloads are gated.
5. Prompts [12c-signed-builds-updates.md](12c-signed-builds-updates.md), [09a-build-provenance-registry.md](09a-build-provenance-registry.md), [06f-cli-alpha-end-to-end.md](06f-cli-alpha-end-to-end.md), [11b-vscode-extension.md](11b-vscode-extension.md), [13](13-enterprise-hardening-release.md) (M9, M12), [14a](14a-public-website-design.md).
6. SRS sections `REL`, `CLI`, `EXT`, `IDE`, `SEC` in [SRS-AF-001](../docs/srs/SRS-AF-001.md); [LICENSING.md](../LICENSING.md); [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason |
|---|---|---|
| All 14D sessions | `opus`, effort `high` | Supply-chain integrity, revocation propagation, cross-platform verification |

Lower-cost alternative: `sonnet` at `high` for installation documentation and release-notes tooling after S1 is merged. Escalation triggers: metadata signing or verification design changes, revocation propagation gaps, any artifact served without verification: `opus` at `xhigh` or `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits).

Start: `claude --model opus --effort high` or `/model opus`, `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Product and target | Build and sign | Verify lifecycle | Notes |
|---|---|---|---|
| Forge IDE, all targets | 12C pipeline | 12C verification scripts | Reuse; do not duplicate |
| Forge CLI, macOS ARM64 | CI or local build; signing and notarization in protected CI | Local M2 | Notarization of CLI binaries per Apple's documented packaging options (verify) |
| Forge CLI, macOS x64 | Hosted macOS Intel runner (verify availability) | Hosted runner | "Where validated" |
| Forge CLI, Windows x64 | Hosted Windows runner; Authenticode | Hosted Windows runner | Blocked until credentials exist |
| Forge CLI, Linux x64 and ARM64 | Hosted runners; detached signatures, signed checksums; packages if approved | Clean containers or VMs on hosted runners | ARM64 where runners exist |
| Forge Extension (VSIX) | 11B packaging; checksum and signature through 9A | Install into VS Code and Forge IDE builds | Registry per owner decision |
| Release metadata service | Local stack; staging only with approved budget | Local and CI | Public read-only view |

Not used: the Linux lab (reserved for native Linux validation) and the Coolify VPS (excluded). Pin every tool version; no `latest`.

**Hard boundaries:** no Coolify VPS access; no paid resources (storage, CDN, certificates, extra CI minutes) without owner approval; no public release, public channel, public package-manager listing or public registry publication without explicit owner approval; repository credentials never exposed in download URLs or client code; signing keys never in source, logs or clients; no real secrets in the repository, CI logs or evidence (signing credentials only in owner-controlled protected environments, test keys generated per run); no production deployment; no fabricated versions, compatibility claims or results.

## 7. Scope and explicit exclusions

In scope: release metadata model and service, signed public metadata view, admin flow with approvals, CLI and extension distribution through the shared pipeline, update paths per product, rollback and revocation across products, website download contract, installation and verification docs (as approved public docs in `docs/public`), per-target verification matrix.

Excluded: IDE signing internals (12C); website UI implementation (14A consumes the contract); public package-manager listings and app stores unless the owner approves; download analytics beyond owner-approved aggregate counts; marketing release announcements.

## 8. Architecture and module boundaries

```mermaid
flowchart LR
    PIPE["Signed build pipeline: 9A and 12C"] -->|"artifact digests, signatures, SBOM, provenance"| REC["Release records"]
    ADMIN["Operator release console"] -->|"approve, publish, revoke, rollback"| REC
    REC --> META["Signed public metadata view"]
    REC --> MAN["Update manifests per product and channel"]
    META --> SITE["Website download page"]
    META --> DOCS["Docs install pages"]
    MAN --> CLIENTS["IDE, CLI, extension update paths"]
    STORE["Approved artifact storage or CDN"] --> SITE
    STORE --> CLIENTS
    ENT["Entitlement check if gated"] --> URLS["Short-lived signed download URLs"]
    URLS --> SITE
```

- **Release records** (owned by a release module in the control plane or the 9A release tooling, per ADR-0011) are the single source of truth. Artifacts enter only from the pipeline by digest; the console cannot upload arbitrary binaries.
- **Public metadata view** contains only `published`, non-revoked releases and is itself signed with the manifest key infrastructure from 12C so the website and clients can verify it.
- **Artifact storage** is private by default; public or signed-URL access is a publication step requiring approval. Download URLs never embed repository or storage credentials; gated downloads use short-lived signed URLs issued after an entitlement check.
- **Update paths:** IDE through 12C manifests; CLI through a verified self-update (same manifest rules) or package-manager updates, per ADR; extension through the approved registry or IDE bundling.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-REL-*`, `NFR-REL-*`, `FR-CLI-*`, `FR-EXT-*`, `NFR-SEC-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Functional requirement |
|---|---|
| 14D-F01 | Release record per product and version: source commit, build IDs, artifacts per target (digest, size, signature references, SBOM, provenance, notices), compatibility, release notes reference, approvals, channel publications, revocation status; append-only revisions |
| 14D-F02 | Release states shared with 12C: `draft`, `built`, `signed` or `blocked_signing`, `verified`, `approved`, `published`, `superseded`, `revoked`; publication requires a recorded owner approval; a public channel requires an explicit owner approval specific to that channel |
| 14D-F03 | Target status per product: `supported` (verified on that target), `unsupported` (labeled, no artifact offered), `blocked` (artifact exists but signing or verification is blocked; not offered publicly) |
| 14D-F04 | Public metadata endpoint (read-only, rate-limited, cacheable with short TTL): products, channels, latest and previous supported versions per target, URLs, sizes, SHA-256, signature and SBOM references, notices, release notes, minimum OS versions verified by tests; signed |
| 14D-F05 | OS and architecture selection contract for the website: suggestion from client hints or user agent, manual override always available, never auto-download |
| 14D-F06 | Installation and verification instructions per target in approved public docs: download, checksum verification, signature verification, install, first run, update, uninstall, residual user data |
| 14D-F07 | CLI distribution: signed binaries or packages per target; self-update (if built) verifies signed manifests exactly like the IDE; otherwise package-manager updates from owner-approved private repositories |
| 14D-F08 | Extension distribution: VSIX with checksum and signature; private registry or Open VSX per owner decision; compatibility range with VS Code and Forge IDE versions |
| 14D-F09 | Release notes from the changelog and curated notes, approved before publication |
| 14D-F10 | Rollback: per product and channel, publish a higher-sequence manifest pointing to a previous good version; metadata updated atomically |
| 14D-F11 | Revocation: revoked versions removed from public metadata and listed in manifests; clients refuse them; website never shows them; revocation reason recorded |
| 14D-F12 | Optional download gating (owner decision): signed-in, entitled users receive short-lived signed URLs; anonymous users see sign-in guidance |
| 14D-F13 | Release panels in the Platform Administration Console for the Release Manager role: create release from pipeline digests, view verification matrix, request approval, publish, rollback, revoke; least privilege and audited. Promotion to a stable channel is class B and is approved by someone other than the proposer (under governed single-operator mode only with the cooling-off period); revocation is a class A protective action; signing keys are never readable (platform matrix, 3C) |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 14D-N01 | Every offered artifact has a passing checksum, signature and lifecycle verification for its target | Matrix and automated gate |
| 14D-N02 | Revocation propagates to metadata and manifests within the owner-approved window (propose 15 minutes, measure actual) | Measured |
| 14D-N03 | Public metadata signature verifies with the published key; tampered metadata is rejected by clients and the website build | Tests |
| 14D-N04 | No credentials in download URLs, metadata, website bundles or logs | Scans |
| 14D-N05 | Signed download URLs expire within the configured TTL (propose 10 minutes) and are bound to the artifact | Tests |
| 14D-N06 | Metadata endpoint availability and latency recorded on the local stack and staging if used | Measured |

## 10. Contracts, domain models, serialization and versioning

Public metadata view (canonical JSON, signed like 12C manifests; values are placeholders):

```json
{
  "schema_version": 1,
  "generated_at": "<ISO 8601 UTC>",
  "sequence": 1,
  "products": [
    {
      "product": "cli",
      "channel": "<channel name>",
      "releases": [
        {
          "version": "<semver>",
          "released_at": "<ISO 8601 UTC>",
          "release_notes_ref": "<reference>",
          "targets": [
            {
              "os": "darwin",
              "arch": "arm64",
              "status": "supported",
              "min_os_version_verified": "<from install tests>",
              "artifact_url": "<approved storage URL or gated>",
              "size": 0,
              "sha256": "<64 hex>",
              "signature_ref": "<reference>",
              "sbom_ref": "<reference>",
              "notices_ref": "<reference>"
            }
          ]
        }
      ]
    }
  ]
}
```

Rules: the view never includes `draft`, `blocked_signing`, unapproved or revoked releases; `unsupported` targets appear with status and no URL so the website can label them; schema changes are additive within a major version; clients reject unknown major versions. Release record schema and states come from 12C and are versioned in `packages/contracts` so the console, website and clients share them.

## 11. Security, privacy and trust boundaries

Trust boundaries: build and signing pipeline (high trust), release console (privileged, audited), artifact storage and CDN (untrusted for integrity), website and docs (public renderers of signed metadata), clients (verify everything).

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Fake download page or metadata | Signed metadata; HTTPS; checksums and signature instructions in docs | Tampered metadata test |
| T | Artifact replaced in storage or CDN | Digest and signature verification by clients and documented manual checks | Replacement test |
| T | Operator publishes an unverified or arbitrary binary | Console accepts only pipeline digests in `verified` state; approval required | Console RBAC and state tests |
| R | Disputed publication or revocation | Audit with actor, approval record, reason | Audit tests |
| I | Repository or storage credentials exposed | No credentials in URLs; private storage; signed short-lived URLs | Scans |
| I | Download tracking of individuals | Aggregate counts only if approved; no identifiers in URLs beyond signed URL parameters | Request review |
| D | Metadata endpoint abuse | Caching, rate limits | Load test |
| E | Revoked version keeps being installed | Revocation in metadata and manifests; client refusal | Revocation tests |

## 12. Evidence, audit and forensic impacts

Release records, approvals, publications, rollbacks, revocations and signed URL issuance (aggregate or per request as policy decides) are audited. Combined with 12C provenance, investigators can determine which artifact a customer installed, who approved it and whether it was later revoked.

## 13. Ordered implementation steps and file layout

1. **S1:** update ADR-0011 for multi-product release records, public metadata signing, gating and storage; implement release record contracts, release module, public metadata view and signer, operator console pages, audit.
2. **S2:** route CLI and extension builds through the shared signing, SBOM, checksum and manifest pipeline; CLI update path per ADR; extension registry configuration per owner decision.
3. **S3:** website download contract fixtures for 14A; installation and verification docs in `docs/public` (approval required); per-target verification scripts for CLI and extension; revocation and rollback across products.
4. **S4:** remaining targets as runners and credentials allow; complete the matrix; evidence and handoff.

```text
<control-plane>/src/releases/              # or release tooling location chosen in ADR-0011
  records/  publication/  metadata/  signer/  revocation/  admin/  tests/
packages/contracts/release/                # release record and public metadata schemas
apps/cli/release/                          # CLI packaging and verification scripts (paths per 6F layout)
apps/vscode-extension/release/             # VSIX checksum and signature, registry publish script (private only)
docs/public/install/                       # approved install and verification pages
docs/operations/runbooks/release-rollback-revocation.md
tests/release/{metadata,revocation,rollback,lifecycle}/
```

## 14. Error handling, retry, idempotency, concurrency and recovery

- Publication is atomic per channel: write new metadata and manifests to temporary keys, verify signatures and links, then switch; keep the previous version for rollback.
- Console actions carry idempotency keys; double publish or revoke is a no-op with the same result.
- One publication per product channel at a time (lock or workflow concurrency group).
- Storage or CDN failures: the website shows downloads as temporarily unavailable; metadata stays consistent; no partial publication.
- Revocation is prioritized over publication when both are pending.
- Recovery from a bad publication follows the runbook (revoke, roll back, record incident).

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit | Release state transitions, metadata view filtering, canonicalization and signing with test keys, signed URL generation and expiry, target status logic | Mock |
| Integration | Pipeline digest import, console approval and publish, metadata signature verification, rollback and revocation across IDE, CLI and extension | Local stack |
| Per-target lifecycle | CLI and extension: clean install, run smoke, update, rollback, revoked refusal, tampered artifact refusal, uninstall; IDE results imported from 12C | Per target: PASS/FAIL/BLOCKED/NOT RUN |
| Security | Tampered metadata, replaced artifact, console RBAC, unverified digest publish attempt, credential scans, gated download entitlement checks | Local stack |
| Website contract | Fixture set for supported, unsupported, blocked, revoked and unavailable cases shared with 14A | CI |
| Propagation | Revocation propagation time measured | Local and staging if approved |

## 16. Reproducible commands

```bash
pnpm test:release                                  # (new) release module and metadata suites
pnpm test:release -- --suite revocation            # (new)
node tools/release/verify-metadata.mjs <metadata.json> <signature> <public-key>   # placeholder
shasum -a 256 -c SHA256SUMS                        # macOS
sha256sum -c SHA256SUMS                            # Linux
apps/cli/release/verify-install.sh --target darwin-arm64   # placeholder
code --install-extension <artifact>.vsix           # placeholder artifact name
```

## 17. CI, documentation and traceability updates (same change)

- CI: release module tests, metadata signing tests with ephemeral keys, website contract fixtures, CLI and VSIX packaging with checksum and SBOM checks; signing only in the protected workflow.
- Docs: ADR-0011 update; [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md) (product and target matrix with statuses); runbook; approved install pages in `docs/public`; [CHANGELOG.md](../CHANGELOG.md); [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) for CLI bundled dependencies.
- Evidence: `docs/evidence/phase-14/14d/` with the matrix, verification outputs and propagation measurements.
- Traceability: `REL`, `CLI`, `EXT`, `IDE`, `SEC` IDs.

## 18. Acceptance criteria and definition of done

- [ ] Release records and public metadata view implemented and signed; tampering tests PASS.
- [ ] Console publish, rollback and revoke flows audited and RBAC-tested.
- [ ] CLI and extension distributed through the shared pipeline with checksums, signatures (or BLOCKED), SBOM and notices.
- [ ] Per-product, per-target matrix complete with actual results; unsupported and blocked targets labeled.
- [ ] Revocation and rollback verified across products with measured propagation.
- [ ] Website contract fixtures delivered to 14A; install docs approved or pending approval.
- [ ] No credentials exposed; only internal and pilot channels used; no public release.
- [ ] Docs, traceability, evidence and handoff updated.

## 19. Review, rollback and known limitations

Review: owner review of channels, gating, hosting and the target matrix; security review of metadata signing and console. Rollback: per the runbook; code changes revert independently. Known limitations: targets blocked on credentials or runners, package-manager channels pending decisions, CDN pending approval.

## 20. Git delivery

Branch: `feat/release-distribution`. Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Merging code does not publish releases: publication to any channel beyond internal and owner-named pilot testers, public listings and paid hosting need explicit owner approval; no Coolify VPS access. Stop at the end of 14D.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-14d-release-distribution.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md) and [decisions.md](../docs/planning/decisions.md): product and target matrix with PASS/FAIL/BLOCKED/NOT RUN, signing status, channels configured, gating decision, revocation propagation measurements, owner decisions pending, PR URLs and merge SHAs, recommended model and exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/14-commercial-saas-launch.md and prompts/14d-download-release-distribution.md completely. Execute only 14D (next incomplete session step recorded in docs/planning/current.md): implement release records, the signed public metadata view, audited publish, rollback and revoke, CLI and extension distribution through the shared signed pipeline, and per-target verification with real results, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. No public release.
