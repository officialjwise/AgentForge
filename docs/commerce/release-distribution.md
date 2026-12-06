# Release distribution plan

| Field | Value |
|---|---|
| Status | Draft planning document. No release artifact exists; every target is Planned. |
| Date | 2026-12-06 |
| Owner | Daniel Amoako Kodua (product owner) |
| Implementation phases | Phase 9A (provenance, SBOM, signing pipeline), Phase 11B (extension distribution), Phase 12C (IDE installers and updates), Phase 14D (public download distribution), Phase 14E (launch readiness) |
| Decision record | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md) FR-REL-001 to FR-REL-006, NFR-REL-001, NFR-REL-002, FR-WEB-010, FR-IDE-006, FR-EXT-003, FR-DEP-001 |
| Related | [Entitlements and billing](entitlements-and-billing.md), [customer journey](customer-journey.md), [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md), [threat model section 6.12](../security/threat-model.md#612-release-distribution-and-clients) |

> No public release happens without an owner approval record (FR-REL-006). The standing authorization to merge development pull requests does not cover publishing artifacts.

## 1. Products and declared targets

The website's downloads route renders these targets from `apps/website/src/content/downloads.ts`, all in an unavailable state (FR-WEB-010). This table is the planning source for that content; the two must stay in step.

| Target ID | OS and architecture | Forge IDE | Forge CLI | VS Code extension | Planned format | Status | Prerequisites before "available" |
|---|---|---|---|---|---|---|---|
| `macos-arm64` | macOS, Apple silicon | Yes | Yes | Via registry | Signed and notarized `.dmg` (IDE); signed archive (CLI) | Planned | Apple Developer ID, notarization, install, update and uninstall tests on Apple silicon |
| `macos-x64` | macOS, Intel | Only where validated | Only where validated | Via registry | Signed and notarized `.dmg` | Planned | As above, plus tests on Intel hardware or an approved equivalent |
| `windows-x64` | Windows, x64 | Yes | Yes | Via registry | Signed installer | Planned | Windows code-signing solution; install, update and uninstall tests |
| `windows-arm64` | Windows, ARM64 | Pending validation | Pending validation | Via registry | Signed installer | Planned | As above, on ARM64 Windows |
| `linux-x64` | Linux, x64 | Yes | Yes | Via registry | `.deb`, `.rpm` and tarball | Planned | Signing keys, package tests on declared distributions |
| `linux-arm64` | Linux, ARM64 | Yes | Yes | Via registry | `.deb` and tarball | Planned | As above, on ARM64 Linux |

ForgeSensor collectors for customer Linux hosts follow the same rules but are distributed to enterprise customers through the private registry and are not listed on the public downloads page until the owner decides otherwise. Their kernel and architecture support matrix is separate (OD-05).

Supported operating system versions per target are to be decided (owner) and are published with each release.

## 2. Channels

| Channel | Audience | Visible on website | Update source |
|---|---|---|---|
| `internal` | J-Wise only | No | Internal manifest |
| `preview` | Authorized pilot users | Yes, clearly labeled | Preview manifest |
| `stable` | Customers after owner approval | Yes | Stable manifest |

Channel names are proposals (owner decision). A client is pinned to one channel and never moves to a less stable channel without an explicit user action.

## 3. Versioning and compatibility

- Semantic Versioning for every product. Pre-release builds use SemVer pre-release identifiers.
- Each release states: minimum supported OS version per target, compatible control-plane API versions, compatible extension API range for Forge IDE, and breaking changes.
- Release notes are written for each version and published through the approved documentation projection ([public docs boundary](public-docs-boundary.md)).

## 4. What every release contains

| Item | Description |
|---|---|
| Artifacts | One per product and target, built once in CI from a reviewed tag; promoted by digest (FR-DEP-001) |
| Checksums | `SHA256SUMS` listing every artifact, itself signed |
| Platform signatures | macOS Developer ID plus notarization ticket; Windows Authenticode; Linux detached signatures |
| Supply-chain signatures | Sigstore/Cosign signature and in-toto/SLSA provenance per artifact |
| SBOM | One per artifact (SPDX or CycloneDX, chosen in Phase 9A) |
| License notices | Third-party notices bundled in the artifact and published alongside it, including Code - OSS MIT notices for Forge IDE |
| Release notes | Changes, fixes, known issues, compatibility |
| Approval record | Owner approval naming version, targets, channel and release notes |

## 5. Signing and notarization

| Target | Signing | Notes |
|---|---|---|
| macOS | Developer ID Application and Installer certificates, hardened runtime, notarization, stapled ticket | Verified with `codesign --verify`, `spctl --assess` and `stapler validate` on clean machines |
| Windows | Authenticode with timestamping; private key held in an HSM or cloud signing service | Verified with `signtool verify /pa` on clean machines |
| Linux | Detached signatures and signed package or repository metadata; Sigstore signatures | Verified with `gpg --verify` or the package manager, and `cosign verify-blob` |
| Extension | Signed package where the registry supports it | Registry decision OD-13 |

Signing keys never leave KMS or HSM-backed services. Only the release pipeline can request signatures, using short-lived credentials, after the approval record exists. Key rotation and compromise procedures are written as runbooks in Phase 12C.

## 6. Update manifests

Clients update only from signed manifests. The structure below is a draft for Phase 12C; field names may change. All values shown are placeholders.

```json
{
  "manifest_version": 1,
  "product": "forge-ide",
  "channel": "stable",
  "sequence": "<monotonic integer>",
  "issued_at": "<RFC 3339 UTC>",
  "expires_at": "<RFC 3339 UTC>",
  "latest": {
    "version": "<semver>",
    "minimum_supported_version": "<semver>",
    "release_notes_url": "https://downloads.agentforge.invalid/<path>",
    "artifacts": [
      {
        "target": "macos-arm64",
        "url": "https://downloads.agentforge.invalid/<path>",
        "sha256": "<hex digest>",
        "size_bytes": "<integer>",
        "sbom_url": "https://downloads.agentforge.invalid/<path>",
        "provenance_url": "https://downloads.agentforge.invalid/<path>"
      }
    ]
  },
  "rollback_authorized_to": null,
  "revoked_versions": [],
  "signatures": [
    { "key_id": "<key id>", "algorithm": "<algorithm>", "value": "<signature>" }
  ]
}
```

`agentforge.invalid` is a reserved placeholder; the real origin is an owner decision (OD-03).

Signing roles follow The Update Framework's separation of duties: a root key (offline) that certifies the other keys, a targets or release key that signs manifests, and expiry on every manifest so a stale manifest cannot be replayed indefinitely. Whether to adopt a TUF implementation directly is decided in Phase 12C.

### 6.1 Client verification flow

```mermaid
flowchart TD
    A["Fetch manifest for pinned channel"] --> B{"Signature valid with trusted keys?"}
    B -- "No" --> X["Reject, keep current version, report"]
    B -- "Yes" --> C{"Not expired and sequence greater than last seen?"}
    C -- "No" --> X
    C -- "Yes" --> D{"Newer version, or authorized rollback?"}
    D -- "No" --> Z["No update"]
    D -- "Yes" --> E{"Target version revoked?"}
    E -- "Yes" --> X
    E -- "No" --> F["Download artifact"]
    F --> G{"SHA-256 matches and platform signature valid?"}
    G -- "No" --> X
    G -- "Yes" --> H["Install, keep previous version for recovery"]
    H --> I{"Post-install health check passes?"}
    I -- "No" --> J["Restore previous version, report"]
    I -- "Yes" --> K["Record new version and manifest sequence"]
```

## 7. Storage and delivery

- Artifacts live in approved private artifact storage and are served through an approved CDN. The candidate under the AWS direction is S3 with CloudFront, subject to owner approval and budget (OD-12).
- Public URLs never contain repository credentials or long-lived tokens. Gated downloads (for example enterprise collectors) use short-lived signed URLs issued after an entitlement check.
- Artifacts are immutable once published. A fix is a new version, never a replaced file.

## 8. Rollback and revocation

**Rollback** (a bad release reached users):

1. Owner or delegated release manager approves rollback, recorded with reason.
2. A new manifest is issued with a higher sequence and `rollback_authorized_to` set to the previous good version.
3. Clients on the bad version install the previous version through the normal verification flow.
4. The bad version is added to `revoked_versions` if it must not be installed again.
5. Incident record and release notes are updated.

**Revocation** (a version or key must no longer be trusted):

- Version revocation: list in `revoked_versions`; clients refuse installation and warn if already installed.
- Key compromise: rotate through root metadata; re-sign current manifests with the new key; follow the platform's certificate revocation process for Apple or Windows certificates; publish an advisory through approved channels.
- Revocation and rollback are tested on every claimed target before that target is declared available (NFR-REL-002).

## 9. Website download page rules

Until a target meets every condition below, the website shows it as unavailable:

1. A signed artifact exists for that product and target in approved storage.
2. Checksum, platform signature, Sigstore signature and provenance verify.
3. Clean install, update and uninstall passed on that target and the results are recorded with environment details.
4. Update, rollback and revocation tests passed on that target.
5. The owner approval record for the version and channel exists.

While unavailable, the website:

- Shows the target with a "Planned" or "Not yet available" label and a short explanation.
- Renders no link to an installer or archive, no checksum, no package manager command and no install script (FR-WEB-010).
- Does not collect email addresses for download notifications unless an approved contact mechanism exists (FR-WEB-012).
- Keeps platform detection local to the browser and sends nothing.

When a target becomes available (Phase 14D), the page shows version, channel, release date, minimum OS version, size, SHA-256 checksum, links to signature, SBOM, provenance, license notices and release notes, and installation and verification instructions.

## 10. Phase 14D test matrix

Every row is NOT RUN today. Results are recorded per target with the exact build, environment and command output.

| ID | Test | Targets | Requirements | Result |
|---|---|---|---|---|
| REL-T01 | Platform signature and notarization verify on a clean machine | Each declared | FR-REL-003 | NOT RUN |
| REL-T02 | Checksums and `SHA256SUMS` signature verify | Each declared | FR-REL-002 | NOT RUN |
| REL-T03 | Sigstore signature and provenance verify against the release workflow identity | Each declared | FR-DEP-001 | NOT RUN |
| REL-T04 | SBOM present, parseable and consistent with the license inventory | Each declared | FR-REL-002 | NOT RUN |
| REL-T05 | Clean install, first launch, sign-in placeholder or real sign-in (14E) | Each declared | FR-REL-005 | NOT RUN |
| REL-T06 | Update from previous version through signed manifest | Each declared | FR-REL-004 | NOT RUN |
| REL-T07 | Tampered manifest rejected | Each declared | FR-REL-004, NFR-REL-002 | NOT RUN |
| REL-T08 | Expired manifest rejected | Each declared | NFR-REL-002 | NOT RUN |
| REL-T09 | Unauthorized downgrade rejected; authorized rollback succeeds | Each declared | FR-REL-004, NFR-REL-002 | NOT RUN |
| REL-T10 | Revoked version refused and warned | Each declared | FR-REL-004, NFR-REL-002 | NOT RUN |
| REL-T11 | Artifact with wrong checksum or signature refused | Each declared | FR-REL-004 | NOT RUN |
| REL-T12 | Clean uninstall leaves no services, scheduled tasks or credentials behind | Each declared | FR-REL-005 | NOT RUN |
| REL-T13 | Rebuild of the same tag compared; differences documented | Each declared | NFR-REL-001 | NOT RUN |
| REL-T14 | No secret or repository credential in artifacts, manifests or URLs (scan) | All | FR-REL-003, FR-REL-005 | NOT RUN |
| REL-T15 | Website shows only targets meeting section 9 conditions; others unavailable | Website | FR-WEB-010 | NOT RUN (Phase 0A Playwright covers the unavailable state only) |
| REL-T16 | Approval record exists and predates publication | All | FR-REL-006 | NOT RUN |

## 11. Open owner decisions

| ID | Decision | Recommendation | Blocks |
|---|---|---|---|
| RD-01 | Apple Developer Program enrollment (paid) | Enroll before Phase 12C so notarization can be tested early | macOS targets |
| RD-02 | Windows code-signing solution (paid; HSM or cloud signing) | Use a cloud signing service to avoid hardware token logistics | Windows targets |
| RD-03 | First-release targets per product | macOS ARM64 and Linux x64 first, then Windows x64; others after validation | Release scope |
| RD-04 | Channel names and cadence | `preview` and `stable` public; `internal` private | Manifests |
| RD-05 | Artifact storage, CDN and download origin (OD-03, OD-12) | S3 with CloudFront under the AWS direction, after budget approval | Public downloads |
| RD-06 | Linux formats and repositories | Tarball and `.deb` first; `.rpm` and package repositories later | Linux packaging |
| RD-07 | TUF implementation or simpler signed manifest | Decide in Phase 12C after a small prototype | Update client |
| RD-08 | Distribution of ForgeSensor collectors | Private registry for enterprise customers only | Collector packaging |
