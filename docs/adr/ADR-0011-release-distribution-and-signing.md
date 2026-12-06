# ADR-0011: Release distribution and signing

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner); proposed by the Claude Code initialization session |
| Finalize in | Phase 9A (build provenance), Phase 12C (IDE signing and updates), Phase 14D (public download distribution) |
| Related | [`docs/commerce/release-distribution.md`](../commerce/release-distribution.md); [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [threat model section 6.12](../security/threat-model.md#612-release-distribution-and-clients); [SRS-AF-001](../srs/SRS-AF-001.md) FR-REL-*, FR-IDE-006, FR-DEP-001, FR-WEB-010, NFR-REL-* |

## Context

AgentForge will ship desktop and command-line software to customer machines: Forge IDE (Code - OSS based, Electron), Forge CLI, the VS Code extension and, for enterprise customers, ForgeSensor collectors for Linux hosts. `CLAUDE.md` requires approved, reproducible, signed release artifacts for supported macOS (ARM64, and x64 where validated), Windows and Linux architectures; OS and architecture selection; release channels; version and compatibility information; release notes; checksums; SBOM and license notices; installation instructions; code signing and notarization where applicable; secure update manifests; rollback and revocation; approved artifact storage or CDN; clean install, update and uninstall verification on each claimed target; signing keys kept out of source and clients; and no public release without explicit owner approval.

Nothing is released today. The Phase 0A website shows planned targets as unavailable (FR-WEB-010).

## Decision

### 1. Build and provenance

- Release artifacts are built in CI from a reviewed, tagged commit, once per target; the same digest is promoted through channels (FR-DEP-001).
- Each artifact has a SHA-256 checksum, an SBOM (format chosen in Phase 9A among SPDX and CycloneDX) and SLSA provenance expressed as in-toto attestations, signed with Sigstore/Cosign or an equivalent KMS-backed signer.
- Builds aim to be reproducible where the toolchain allows; differences between rebuilds are documented (NFR-REL-001).

### 2. Platform signing

| Platform | Mechanism | Prerequisite |
|---|---|---|
| macOS (ARM64; x64 where validated) | Developer ID code signing with hardened runtime, notarization through Apple's notary service, stapled tickets | Apple Developer Program membership (paid; owner approval) |
| Windows (x64; ARM64 to be decided) | Authenticode signing with a code-signing certificate whose private key is held in an HSM or cloud signing service, as current certificate authority rules require | Certificate from a certificate authority or a cloud signing service (paid; owner approval) |
| Linux (x64 and ARM64 as declared) | Signed packages or archives with detached signatures, Sigstore signatures and published checksums; signed repository metadata if package repositories are offered | Key ceremony and key storage decision |
| VS Code extension | Signed `.vsix` where the chosen registry supports it; checksums | Registry decision (ADR-0009) |
| Container images (collectors, services) | Cosign signatures and provenance attestations in a private registry | Registry decision (Phase 9A) |

Signing keys and certificates live in KMS or HSM-backed services and are used only by the release pipeline through short-lived credentials. They never appear in source code, CI logs, client applications or developer machines.

### 3. Update channels and manifests

- Proposed channels: `internal` (J-Wise only), `preview` (authorized pilot customers) and `stable` (general availability after owner approval). Names are an owner decision.
- Clients update from signed update manifests. The design follows the principles of The Update Framework: separate signing roles for root and targets metadata, manifest expiry, version monotonicity (protection against rollback and freeze attacks), and key rotation through root metadata. Whether to adopt a TUF implementation or a simpler signed manifest is decided in Phase 12C.
- A client verifies the manifest signature, expiry and version before downloading, then verifies the artifact checksum and platform signature before installing (FR-REL-004, NFR-REL-002).
- Rollback is a signed manifest that explicitly authorizes a previous version; clients reject unauthorized downgrades.
- Revocation: a revoked version is listed in the manifest; clients refuse to install it and warn if it is installed. Certificate revocation follows the platform's mechanism.

### 4. Storage and download

- Artifacts are stored in approved private artifact storage and served through an approved CDN; the choice (for example S3 with CloudFront under the AWS direction) is an owner decision with budget approval.
- Download URLs never embed repository credentials. Gated downloads, if any, use short-lived signed URLs issued after entitlement checks.
- The website download page lists a target as available only when the artifact is signed, verified on that target (clean install, update and uninstall), and approved for release by the owner. Otherwise it shows the documented unavailable state ([release distribution plan](../commerce/release-distribution.md)).

### 5. Release approval

No artifact is published outside J-Wise without an owner approval record that names the version, targets, channel and release notes (FR-REL-006). The standing development merge authorization does not cover releases.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Publish through public GitHub Releases | The repository is private and no public distribution is authorized; GitHub Releases on a private repository cannot serve the public. |
| Unsigned binaries with checksums only | Checksums from the same server do not protect against a compromised server; operating systems warn or block unsigned software. |
| Ship Code - OSS's update mechanism unchanged | Points at Microsoft's update service; Forge IDE needs its own signed manifests and channels. |
| Electron auto-update frameworks without signed manifests | Platform signature checks alone do not prevent rollback or freeze attacks; manifest signing adds that protection. |
| Third-party app distribution platforms | May be considered later; requires owner approval and terms review. |

## Consequences

### Positive

- Customers can verify what they install; tampered or downgraded updates are rejected.
- Provenance links releases to reviewed commits and builds, supporting the forensic story.

### Negative and risks

- Paid signing programs and certificate logistics are prerequisites; without them, affected targets remain unavailable (ASM-007).
- Per-platform install, update and uninstall testing is time-consuming and needs real machines or approved virtual machines for each claimed target.
- Key management mistakes have high impact; key ceremonies and rotation need runbooks.

## Follow-ups

- Phase 9A: SBOM format, provenance and signing pipeline, private registry.
- Phase 12C: IDE installers, signing, notarization, update manifests, rollback tests.
- Phase 14D: public download page integration, channels, revocation procedure, per-target test matrix.

## Owner decisions pending

- Enrollment in the Apple Developer Program and acquisition of a Windows code-signing solution (paid).
- Supported architectures per product for the first release.
- Channel names and release cadence.
- Artifact storage and CDN provider, and budget.
- Linux distribution formats (archives, `.deb`, `.rpm`, package repositories).

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 1 ("Distribution and updates") and section 12 (CI and release rules)
- SLSA: https://slsa.dev/ ; in-toto: https://in-toto.io/ ; Sigstore: https://www.sigstore.dev/
- The Update Framework: https://theupdateframework.io/
- Apple notarization: https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution
