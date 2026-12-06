# 12C: Signed builds, SBOM, secure updates, rollback and revocation

## 1. Header

| Field | Value |
|---|---|
| ID | 12C |
| Title | Signed installers and update, rollback and revocation pipeline for Forge IDE |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Signing accounts, certificates, hosting and any release are owner decisions. |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | [Phase 12 overview and exit gate](12-forgeide.md) (also read it) |
| Prerequisites | 12A (branded build, upstream lock, patch series); Phase 9A (provenance, SBOM tooling, signing pipeline); [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md); owner decisions on declared platforms, signing credentials and artifact hosting (recorded or explicitly pending). 12B is not required to start but must be merged before the Phase 12 gate. |
| Estimated session count | 2 to 4 (S1 packaging and manifest design; S2 signing integration and update client; S3 rollback, revocation and per-target install verification; S4 remaining targets). Estimate, not a commitment. |
| Environment class | Local macOS (macOS ARM64 packaging and verification). Hosted CI runners for macOS x64, Windows and Linux packaging and verification. Signing only in protected CI environments with owner-held credentials. No Linux lab. |

## 2. Objective and outcome

Implement the distribution half of CLAUDE.md's Phase 12 scope and the "Distribution and updates" requirements of section 1: publish only approved, reproducible, signed release artifacts for supported macOS (ARM64 and x64 where validated), Windows and Linux architectures, with OS and architecture targets, release channels, version and compatibility information, release notes, checksums, SBOM and license notices, installation instructions, code signing and notarization where applicable, extension distribution, secure update manifests, rollback and revocation procedures. Unsupported targets are clearly labeled. Binaries go only to approved artifact storage, repository credentials are never exposed, and signatures, checksums and clean install, update and uninstall are verified on each claimed target. Signing keys stay out of source and client apps. No public release happens without explicit owner approval.

Outcome when done:

1. Packaging scripts produce installers per declared target from one build-once pipeline, with SBOM, provenance, checksums and license notices.
2. Signing and notarization are integrated for each target whose credentials the owner has provided through a protected path; targets without credentials are recorded as **Blocked**, not passed, and their builds are labeled "unsigned internal test build".
3. A signed, versioned update manifest format with sequence numbers, expiry, rollout controls and a revocation list exists; the Forge IDE update client verifies it before handing off to the platform updater.
4. Rollback and revocation procedures are written, scripted and tested.
5. A per-target verification matrix records clean install, launch, update, rollback, revoked-version refusal, tampered-artifact refusal, tampered-manifest refusal, expired-manifest handling and uninstall as PASS, FAIL, BLOCKED or NOT RUN.
6. Only an internal channel exists in private storage; no public channel, public download or public registry listing.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    A12["12A: branded build and upstream lock"] --> PKG["Packaging per target"]
    P9A["9A: provenance, SBOM, signing pipeline"] --> SIGN["Signing and notarization"]
    PKG --> SBOM["SBOM, notices, checksums"]
    SBOM --> SIGN
    OWN["Owner: platforms, credentials, hosting"] --> SIGN
    SIGN --> MAN["Signed update manifests"]
    MAN --> CLIENT["Update client verification in Forge IDE"]
    CLIENT --> VER["Per-target install, update, rollback, revocation, uninstall verification"]
    VER --> GATE["Phase 12 exit gate"]
    VER --> D14["14D: public distribution after approval"]
```

Verify before starting:

- 12A handoff: upstream tag, build scripts, product identifiers, whether `updateUrl` and `quality` keys exist in the pinned `product.json`, and how the upstream update service behaves at that tag (read the source; do not assume its request format).
- Phase 9A: provenance format (in-toto/SLSA), SBOM tool and format, how blob signing works (KMS-backed key or other), artifact storage, protected CI environments.
- ADR-0011 decisions and open questions; [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md).
- Owner decisions in [docs/planning/decisions.md](../docs/planning/decisions.md): declared platforms; Apple Developer Program enrollment and Developer ID certificate holder; Windows code-signing certificate type and provider; Linux repository signing key custody; artifact hosting; channel names; rollout policy; whether public transparency logs may be used for signatures (a public log reveals artifact digests and signer identities).
- CI runner availability for each target (macOS Intel, Windows x64, Linux x64 and ARM64 on hosted runners for a private repository) and minute costs; macOS and larger runners may consume paid allowance, which needs owner approval.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely; focus on section 1 (Forge IDE signed installers, SBOM, release tests; distribution and updates), section 4 (identity and signing: Sigstore/Cosign, in-toto/SLSA; private registries), section 9 (ForgeDeploy build-once, signed digests), section 12 (CI and release rules: SemVer, changelog, provenance, checksums, rollback notes; no public package release).
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 12 overview](12-forgeide.md), [12A](12a-code-oss-fork-branding.md).
3. [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0011](../docs/adr/ADR-0011-release-distribution-and-signing.md), [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md), Phase 9A ADRs; [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md); [docs/security/threat-model.md](../docs/security/threat-model.md).
5. Prior prompts: [09a-build-provenance-registry.md](09a-build-provenance-registry.md), [11b-vscode-extension.md](11b-vscode-extension.md) (VSIX distribution).
6. SRS sections `REL`, `IDE`, `SEC` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).
7. Official platform documentation read at implementation time with access dates: Apple code signing, hardened runtime and notarization (`notarytool`, `stapler`); Microsoft Authenticode and `signtool`; Debian and RPM package signing; Sigstore cosign; The Update Framework specification (as a design reference); Electron auto-update documentation.

## 5. Recommended Claude Code model and effort

| Session | Model and effort | Reason |
|---|---|---|
| All 12C sessions | `opus`, effort `high` | Supply-chain and update security, platform signing details, failure modes |

Lower-cost alternative: `sonnet` at `high` for documentation, release-notes templating and verification script polishing after the design is merged. Escalation triggers: update-manifest threat model and key-rotation design, any signature verification failure you cannot explain, any proposal that would put key material on a developer machine or in CI logs. Escalate the manifest and key design review to `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits) or `opus` at `xhigh`.

Start: `claude --model opus --effort high` or `/model opus`, `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Target | Build and package | Sign | Verify install lifecycle | Initial status |
|---|---|---|---|---|
| macOS ARM64 | Local macOS and CI | Developer ID and notarization in protected CI or an owner-operated signing step | Local M2 | Declared once owner confirms; signing BLOCKED until credentials exist |
| macOS x64 | Hosted macOS Intel runner (verify availability) | Same as above | Hosted runner or owner-provided Intel Mac | "Where validated" only; otherwise unsupported |
| Windows x64 | Hosted Windows runner | Authenticode via owner-approved certificate or signing service | Hosted Windows runner (silent install and launch smoke) | Signing BLOCKED until credentials exist |
| Windows ARM64 | Not in initial scope | n/a | n/a | Unsupported (labeled) unless owner adds it |
| Linux x64 (deb, rpm, tar.gz) | Hosted Linux runner | Detached signatures and package signing with owner-held key | Hosted Linux runner with a virtual display; clean containers or VMs for package install | Declared once owner confirms |
| Linux ARM64 | Hosted ARM64 runner if available for private repos (verify) | Same as Linux x64 | Hosted ARM64 runner | "Where validated" only |

Not used: the Linux lab (`agentforge-lab`, headless, reserved for native Linux validation) and the Coolify VPS (excluded). Tools: platform signing tools, an SBOM generator chosen in 9A (for example Syft; verify), cosign (verify version), a canonical JSON implementation (RFC 8785) for manifests, Node or Go for the manifest tooling consistent with 9A. Pin every version; no `latest`.

**Hard boundaries:** no Coolify VPS access; no paid resources (developer programs, certificates, signing services, storage, CDN, extra CI minutes) without explicit owner approval; no public release, public channel or public listing; signing keys and certificate passwords never in source, chat, logs, fixtures or client apps; tests use ephemeral test keys generated at test time; no fabricated results.

## 7. Scope and explicit exclusions

In scope: packaging per declared target; SBOM, license notice bundle, checksums, provenance; signing and notarization integration; manifest format, signing and client verification; channels (internal first); rollout percentages; rollback and revocation; key rotation procedure; per-target install lifecycle verification; private extension distribution for the IDE's bundled and updatable AgentForge extensions; release record.

Excluded:

- Public website download page and public channels (14D after owner approval).
- CLI distribution (14D, using the same pipeline).
- Purchasing certificates or enrolling in developer programs (owner action).
- Auto-installing updates on Linux; Linux receives update notices and verified downloads or package-repository updates.
- Snap, Flatpak, AppImage, app-store distribution unless the owner adds them.
- Telemetry beyond an optional, owner-approved, anonymous update check.

## 8. Architecture and module boundaries

```mermaid
sequenceDiagram
    participant C as Forge IDE update client
    participant S as Approved update host
    participant P as Platform updater
    C->>S: GET channel manifest and signature
    S-->>C: Manifest JSON and detached signature
    C->>C: Verify signature with pinned public keys
    C->>C: Check sequence, expiry, revocation, platform, rollout cohort
    C->>S: Download artifact over HTTPS
    C->>C: Verify size and SHA-256 from manifest
    C->>P: Hand off verified artifact
    P->>P: OS signature checks, install on restart
    C->>C: Record last accepted sequence
```

- **Release tooling** (`apps/desktop-ide/release/` or the shared release tooling location chosen by 9A): packaging wrappers, SBOM and notices assembly, checksum generation, manifest generation and signing requests, verification scripts, release record writer.
- **Update client:** a minimal, justified 12A-style patch to the upstream update service (or, if the ADR shows it is cleaner, an integration-extension flow with the built-in updater disabled) that adds manifest verification before the platform updater runs. macOS uses the upstream platform updater path, which also checks the new app's code signature; Windows uses the upstream installer path with Authenticode; Linux shows a verified update notice. Verify each behavior at the pinned upstream tag.
- **Signing service boundary:** keys live in KMS, HSM-backed services or owner-controlled keychains on a signing machine; CI requests signatures through a protected environment with owner approval; developer machines never hold release keys.
- **Release record:** one JSON record per version tying source commit, upstream lock, patch series hash, build IDs, artifact digests, signatures, SBOM, provenance, approvals, channel publications and revocation status.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-REL-*`, `NFR-REL-*`, `FR-IDE-*`, `NFR-SEC-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Functional requirement |
|---|---|
| 12C-F01 | Build once per version and target; promote by digest; never rebuild to sign |
| 12C-F02 | Packages: macOS `.zip` (update payload) and `.dmg`; Windows installer(s) as produced by the upstream tooling at the pinned tag (verify) and `.zip`; Linux `.deb`, `.rpm`, `.tar.gz` |
| 12C-F03 | macOS: hardened runtime with minimal entitlements required by Electron at the pinned version (verify each entitlement and record why), Developer ID signing, notarization, stapling |
| 12C-F04 | Windows: Authenticode signatures on executables, libraries where required and installers, with RFC 3161 timestamps |
| 12C-F05 | Linux: signed package metadata or detached signatures; signed `SHA256SUMS` |
| 12C-F06 | SBOM per artifact (format chosen in 9A, CycloneDX or SPDX) covering Electron, Chromium components as reported, npm dependencies, built-in extensions and AgentForge extensions; license notice bundle shipped inside the app and next to the artifact |
| 12C-F07 | Provenance attestation per artifact (in-toto/SLSA from 9A) linking source commit, upstream lock, patch series hash and builder identity |
| 12C-F08 | Update manifest per channel and target (schema in section 10), canonicalized, signed by a dedicated manifest key, with sequence, expiry, rollout and revocation data |
| 12C-F09 | Client verification: signature with pinned public keys, sequence strictly greater than the last accepted, unexpired, version not revoked, platform and architecture match, artifact hash and size match; failures leave the current version untouched and are visible in the UI |
| 12C-F10 | Channels: `internal` only in this subphase; channel names and any additional channels are owner decisions; switching channels is explicit and audited server-side when signed in |
| 12C-F11 | Rollout: percentage rollout using a random, local, non-identifying installation cohort value; pause and resume of a rollout by publishing a new manifest |
| 12C-F12 | Rollback: publish a higher-sequence manifest that points to a previous good version with an explicit `allow_downgrade` flag scoped to the channel and a minimum compatible user-data version |
| 12C-F13 | Revocation: revoked versions listed with reason; the client refuses to install them and shows a blocking notice when running one, offering the recommended version |
| 12C-F14 | Key rotation and compromise procedure: a separate offline root key (owner-held) signs key-rotation statements; manifest keys rotate without breaking existing clients; documented and tested with test keys |
| 12C-F15 | Private extension distribution: bundled AgentForge extensions update only with the IDE, or through the owner-approved private registry with the same checksum and signature rules |
| 12C-F16 | Release record and release notes per version; SemVer; changelog entry; rollback notes |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 12C-N01 | Zero key material in the repository, CI logs, artifacts or client apps | Secret scans, log review, artifact content scan |
| 12C-N02 | Manifest freshness: expiry window set by ADR (propose 7 days for the internal channel); expired manifests rejected for installs while the current version keeps running | Expiry tests |
| 12C-N03 | Every claimed target has a verification matrix row with actual results; unsigned or unverified targets are labeled unsupported or BLOCKED in docs and metadata | Matrix review |
| 12C-N04 | Update download verifies integrity before any installer handoff; partial downloads are discarded | Fault-injection test |
| 12C-N05 | Release pipeline durations and artifact sizes recorded as observed values | Pipeline logs |

## 10. Contracts, domain models, serialization and versioning

Update manifest (canonical JSON, RFC 8785; signature over the canonical bytes with a domain-separation prefix such as `agentforge-update-manifest-v1`; final details in the ADR):

```json
{
  "schema_version": 1,
  "product": "forge-ide",
  "channel": "internal",
  "sequence": 1,
  "issued_at": "<ISO 8601 UTC>",
  "expires_at": "<ISO 8601 UTC>",
  "key_id": "<manifest key ID>",
  "releases": [
    {
      "version": "<semver>",
      "upstream_version": "<from upstream lock>",
      "platform": "darwin",
      "arch": "arm64",
      "artifact_url": "<approved private storage URL>",
      "size": 0,
      "sha256": "<64 hex>",
      "platform_signature": "developer-id-notarized",
      "provenance_ref": "<reference>",
      "sbom_ref": "<reference>",
      "min_compatible_user_data_version": 1,
      "rollout_percent": 100,
      "allow_downgrade": false,
      "release_notes_ref": "<reference>"
    }
  ],
  "revoked": [
    { "version": "<semver>", "reason": "security", "revoked_at": "<ISO 8601 UTC>" }
  ]
}
```

The values above illustrate the schema only; they are not real releases, dates, sizes or URLs.

Release record states (shared with 14D):

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> built: build succeeded
    built --> signed: all target signatures applied
    built --> blocked_signing: credentials missing
    signed --> verified: install lifecycle matrix passed
    verified --> approved: owner approval recorded
    approved --> published: manifest published to channel
    published --> superseded: newer version published
    published --> revoked: revocation published
    superseded --> revoked: revocation published
```

Versioning rules: manifest `schema_version` changes are additive for clients in the field; the client rejects unknown major versions and keeps the current install. Public keys are pinned in product configuration with key IDs; rotation follows 12C-F14. Release records are append-only; corrections create a new record revision.

## 11. Security, privacy and trust boundaries

Trust boundaries: CI build environment, signing environment (highest trust, owner-controlled), artifact storage and update host (untrusted for integrity: clients verify), client device, platform updaters.

| Threat (TUF-style) | Control | Test |
|---|---|---|
| Arbitrary software installation | Signature with pinned keys, hash and size match, OS signature checks | Tampered artifact and manifest tests |
| Rollback attack (serve old vulnerable version) | Monotonic sequence; downgrade only with explicit signed flag | Replayed older manifest rejected |
| Freeze attack (serve stale manifest forever) | Expiry; UI shows "update information is stale" | Expired manifest test |
| Mix-and-match | Manifest binds version, platform, arch, hash, size | Cross-target substitution test |
| Endless data | Size limit from manifest; download aborts beyond it | Oversized download test |
| Key compromise | Root-signed rotation, revocation list, documented incident runbook | Rotation test with test keys |
| Malicious mirror or CDN | Integrity independent of transport; HTTPS still required | Mirror substitution test |
| Leaked signing credentials in CI | Protected environment with required owner approval, OIDC to KMS where possible, masked secrets, no signing on PRs | CI configuration review |
| Privacy of release metadata | Prefer KMS-backed key signing over public transparency logs unless the owner approves public logging | ADR decision record |
| Update check fingerprinting | Cohort value random and local; no account or device identifiers in update requests | Request inspection |

## 12. Evidence, audit and forensic impacts

Each release has a release record linking source commit, upstream lock, patch series hash, builder, artifact digests, signatures, SBOM, provenance, approvals and publication events. Signing operations, approvals, publications, rollbacks, revocations and key rotations are audited release-management events. These records let an investigator establish which exact build a user ran and whether it was revoked. Client-side update outcomes are not evidence; server-side release events are.

## 13. Ordered implementation steps and file layout

1. Write or update the release ADR (extending ADR-0011): targets, formats, signing paths, manifest schema and keys, channel model, rollout, rollback, revocation, rotation, transparency-log decision.
2. Packaging wrappers per target using the upstream tooling at the pinned tag; build-once outputs with digests.
3. SBOM, notices bundle, checksums and provenance via 9A tooling.
4. Signing integration: protected CI workflow `release-signing` (manual dispatch, owner approval, tag-only); macOS sign, notarize, staple; Windows Authenticode; Linux signatures. Where credentials are absent, produce unsigned internal test builds, label them, and record BLOCKED.
5. Manifest tooling: generate, canonicalize, request signature, verify; test keys generated per test run.
6. Update client verification (patch or extension flow per ADR), with UI states for available, downloading, verified, ready to restart, failed verification, stale, revoked.
7. Rollback, revocation and rotation scripts and runbook (`docs/operations/runbooks/forge-ide-release.md`, new).
8. Local test update host (static file server on localhost) and per-target verification scripts.
9. Verification matrix runs per target; evidence; docs; handoff.

```text
apps/desktop-ide/release/
  package/{darwin.sh,win32.ps1,linux.sh}
  sbom/assemble.sh
  notices/assemble.mjs
  checksums/generate.sh
  manifest/{schema.json,generate.mjs,canonicalize.mjs,verify.mjs}
  keys/README.md                  # describes custody; contains no keys
  verify/{verify-install-darwin.sh,verify-install-win32.ps1,verify-install-linux.sh,verify-update.mjs}
  test-host/serve.mjs             # localhost-only test update host
  records/                        # release record schema; actual records stored with artifacts, not secrets
apps/desktop-ide/patches/0010-update-manifest-verification.patch   # if the ADR chooses the patch approach
.github/workflows/release-signing.yml   # protected environment, manual, tag-only
docs/operations/runbooks/forge-ide-release.md
```

## 14. Error handling, retry, idempotency, concurrency and recovery

- Packaging and signing steps are idempotent per artifact digest; re-running a step for the same digest produces the same or an equivalent signature record and never re-signs a different binary under the same version.
- Notarization polling has a bounded wait and records the submission ID; failures keep the artifact in `built` or `blocked_signing`.
- Manifest publication is atomic: write the new manifest and signature to temporary names, verify them, then switch; keep the previous manifest for rollback.
- Client: downloads resume only with range requests whose final hash matches; any mismatch discards the file; network errors retry with backoff (cap 1 hour between checks); verification failures do not retry until a new manifest sequence appears.
- Concurrency: one release pipeline per channel at a time (workflow concurrency group); the manifest sequence comes from the release record store, not from timestamps.
- Recovery: if a bad release ships to the internal channel, publish a revocation and a rollback manifest per the runbook and record the incident.

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit | Canonicalization (RFC 8785 vectors), manifest schema validation, signature verification with test keys, sequence and expiry logic, cohort selection, revocation logic, downgrade rules | Local and CI |
| Property/fuzz | Manifest parser with mutated inputs; canonicalization stability under key reordering | Local and CI |
| Integration | Local test update host: update N-1 to N; refusal cases (bad signature, older sequence, expired, revoked, wrong platform, hash mismatch, oversized); key rotation with root-signed statement; rollback with `allow_downgrade` | Local macOS ARM64 |
| Per-target lifecycle | Clean install, launch smoke (upstream smoke subset plus extension activation), update, rollback, uninstall (documented residual user data) | Per target: PASS/FAIL/BLOCKED/NOT RUN |
| Signing verification | macOS `codesign` strict verify, `spctl` assess, stapler validate; Windows `signtool verify /pa`; Linux package signature and `SHA256SUMS` verification; cosign blob verification | Per target |
| Supply chain | SBOM completeness check against lockfiles and built-in extension list; notices bundle present; provenance verification | CI |
| Secrets | Repository and log scans; artifact scan for key material | CI |

## 16. Reproducible commands

Script names are placeholders until created; platform commands are standard tools whose availability must be verified on each runner.

```bash
apps/desktop-ide/release/package/darwin.sh --arch arm64          # placeholder
apps/desktop-ide/release/sbom/assemble.sh <artifact>             # placeholder
apps/desktop-ide/release/checksums/generate.sh <dir>             # placeholder
node apps/desktop-ide/release/manifest/verify.mjs <manifest> <signature> <pubkey>   # placeholder
codesign --verify --deep --strict --verbose=2 "<App>.app"
spctl --assess --type execute --verbose=4 "<App>.app"
xcrun stapler validate "<App>.app"
shasum -a 256 -c SHA256SUMS            # macOS
sha256sum -c SHA256SUMS                # Linux
# Windows (PowerShell): signtool verify /pa /v <installer>.exe
# cosign verify-blob with the key reference chosen in 9A (placeholder)
node apps/desktop-ide/release/test-host/serve.mjs --port 8765    # placeholder, localhost only
```

## 17. CI, documentation and traceability updates (same change)

- CI: packaging jobs per target (unsigned on PRs), SBOM and notices checks, manifest unit tests; `release-signing.yml` as a protected, manual, tag-only workflow requiring owner approval; workflow concurrency groups; pinned actions by SHA; least-privilege permissions; no secrets available to PR workflows.
- Docs: release ADR; [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md) (IDE section, target table with statuses); runbook; `apps/desktop-ide/README.md` install and verification instructions for internal testers; [SECURITY.md](../SECURITY.md) (update-signing and revocation statement for internal use); [CHANGELOG.md](../CHANGELOG.md); [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
- Evidence: `docs/evidence/phase-12/12c/` with the verification matrix, sanitized logs, checksums, SBOM references and signature verification outputs.
- Traceability: `REL`, `IDE`, `SEC` IDs.

## 18. Acceptance criteria and definition of done

- [ ] Build-once packaging for each declared target with digests recorded.
- [ ] SBOM, notices, checksums and provenance per artifact; completeness checks PASS.
- [ ] Signing and notarization PASS for each target with owner-provided credentials; every other target recorded BLOCKED with reason and labeled unsigned internal build.
- [ ] Manifest format, signing and client verification implemented; all refusal tests PASS.
- [ ] Rollback, revocation and key rotation tested with test keys; runbook written.
- [ ] Per-target lifecycle matrix complete with actual results.
- [ ] Zero key material found in repository, logs or artifacts.
- [ ] Internal channel only; no public release; owner approval records for any release to testers.
- [ ] Docs, traceability, evidence and handoff updated.

## 19. Review, rollback and known limitations

Review: owner review of the signing custody model and release ADR; security review of the manifest design and update client patch. Rollback: revert pipeline changes; rollback of shipped builds uses the documented manifest procedure. Known limitations to record: targets blocked on credentials, Linux without in-app auto-install, macOS x64 and Linux ARM64 dependent on runner availability, rollback limited by user-data compatibility.

## 20. Git delivery

Branch: `feat/forge-ide-signed-builds`. Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. This authorization does not include running the signing workflow for a release, publishing to any channel beyond internal testers named by the owner, buying certificates, or any public distribution. Stop at the end of 12C.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-12c-signed-builds.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md), [decisions.md](../docs/planning/decisions.md) and [implementation-status.md](../docs/planning/implementation-status.md): target matrix with PASS/FAIL/BLOCKED/NOT RUN, signing status and missing credentials, manifest key IDs (never key material), test-host results, runbook location, owner decisions pending, PR URLs and merge SHAs, next step (Phase 12 gate), recommended model and exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/12-forgeide.md and prompts/12c-signed-builds-updates.md completely. Execute only 12C: verify prerequisites and owner signing decisions, implement packaging, SBOM, signing integration, signed update manifests, client verification, rollback and revocation, run per-target verification with real results (BLOCKED where credentials are missing), update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. No public release.
