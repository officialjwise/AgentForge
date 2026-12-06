# ADR-0009: Proprietary licensing and Code - OSS upstream strategy

| Field | Value |
|---|---|
| Status | Proposed (owner and legal review required) |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner); legal reviewer to be appointed by the owner; proposed by the Claude Code initialization session |
| Finalize in | Phase 0B for the repository license and dependency policy; Phase 12A for the Code - OSS fork |
| Related | [`LICENSE`](../../LICENSE), [`LICENSING.md`](../../LICENSING.md), [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md); [ADR-0006](ADR-0006-polyglot-stack.md); [ADR-0011](ADR-0011-release-distribution-and-signing.md); [SRS-AF-001](../srs/SRS-AF-001.md) CON-001, CON-007, CON-008, FR-IDE-001, FR-EXT-003, FR-SEC-004 |

> This ADR records an engineering position for legal review. It is not legal advice.

## Context

AgentForge is a proprietary commercial product of J-Wise Tech Solutions. It will be distributed as a SaaS and as downloadable software (Forge IDE, Forge CLI, the VS Code extension, and collectors installed on customer Linux hosts). It depends on open-source libraries and, for Forge IDE, on the Code - OSS editor source (the `microsoft/vscode` repository, MIT licensed). `CLAUDE.md` requires that the product not be licensed under an open-source license, that third-party notices be preserved, that Microsoft and Cursor branding never be reused, and that the IDE use an approved private registry or a compatible marketplace rather than unauthorized Microsoft marketplace access.

Specific licensing questions:

- Proprietary license text and how it coexists with third-party licenses.
- Which dependency licenses are acceptable for private redistribution.
- eBPF programs are loaded into the Linux kernel, which restricts certain BPF helper functions to programs that declare a GPL-compatible license string. The license declared by AgentForge's eBPF programs therefore needs a deliberate decision.
- The Visual Studio Code product (as distributed by Microsoft) differs from the Code - OSS source: Microsoft's branding, product configuration, marketplace access and many Microsoft-published extensions are under Microsoft terms that restrict use to Microsoft's products.

## Decision

### 1. Product license

- The repository and all AgentForge-authored code are proprietary, all rights reserved, owned by J-Wise Tech Solutions. The `LICENSE` file carries a proposed notice that is subject to owner and legal review (OD-04).
- No AgentForge code is published under MIT, Apache, GPL or any other open-source license. No public repository, public packages or public contributions (CON-001). Internal contribution guidance only.
- The proprietary notice never supersedes third-party license terms. `LICENSING.md` explains product and upstream obligations; `THIRD_PARTY_NOTICES.md` and a generated dependency inventory list third-party components and their licenses.

### 2. Dependency license policy

| Category | Examples | Rule |
|---|---|---|
| Permissive | MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0, ISC, Zlib, OFL-1.1 (fonts) | Allowed; notices preserved; Apache-2.0 NOTICE files carried |
| Weak copyleft | MPL-2.0, LGPL, EPL | Owner approval per case, with documented compliance approach |
| Strong copyleft | GPL, AGPL | Owner approval required; not linked into proprietary components; kernel-side eBPF license handled separately (below) |
| Source-available, non-commercial or paid | BSL, SSPL, commercial SDKs | Owner approval required before adoption |
| Unknown or missing license | | Not allowed |

CI runs a license inventory check that fails on an unapproved license (FR-SEC-004). Each new dependency is justified in its PR.

### 3. eBPF program license

The eBPF programs (`native/forge-sensor/ebpf`) must declare a license string in their `license` section. Programs that use GPL-only helpers need a GPL-compatible declaration; a dual license such as "Dual BSD/GPL" for the kernel-side program sources is a common approach. This choice affects only the eBPF program sources, not the userspace collector or other AgentForge code, but it must be approved by the owner and legal reviewer before Phase 1B ships code (OD-06). Until then, Phase 1B may build and test in the lab with a license string recorded as provisional.

### 4. Code - OSS upstream strategy for Forge IDE

- Forge IDE is built from a pinned release tag of the Code - OSS source. The pin, the patch queue (AgentForge modifications as ordered patches or a fork branch) and the upstream merge procedure are documented in Phase 12A. The exact vendoring approach (separate private repository, submodule or vendored subtree) is decided by ADR in Phase 12A after the licensing review.
- Upstream security fixes are tracked and merged under a documented security-update process with response targets set in Phase 12.
- Branding is independent: product name, icons, splash, about dialog and `product.json` identifiers are AgentForge's own. No Microsoft or Cursor names, logos, icons or trade dress are reused.
- The MIT license and copyright notices of Code - OSS and all bundled third-party notices are preserved and shipped with every build.
- Extensions come from an approved private registry or a compatible marketplace such as Open VSX, subject to its terms. Forge IDE does not configure access to Microsoft's Visual Studio Marketplace. Microsoft-published extensions whose licenses restrict them to Microsoft products are not bundled or promoted.
- Telemetry: Forge IDE sends no telemetry to Microsoft endpoints. Any AgentForge product telemetry follows the privacy rules in the SRS and requires owner approval.
- The VS Code extension (Phase 11B) is validated before the editor fork is maintained, as `CLAUDE.md` directs.

### 5. Trademarks

The AgentForge name and marks are provisional until the owner approves the brand. Trademark clearance is an owner and legal task, outside this repository.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Open-source or source-available AgentForge | Contradicts the approved proprietary commercial model. |
| Base Forge IDE on VSCodium | VSCodium is a build of Code - OSS with its own branding and choices; building directly from Code - OSS keeps AgentForge in control of branding, patches and update channels. VSCodium remains a useful reference for build scripts, subject to its license. |
| Eclipse Theia | Different extension compatibility and UX from VS Code; `CLAUDE.md` approves Code - OSS as the upstream. |
| Extension only, no IDE | The extension comes first, but the approved product includes a branded IDE. |
| Bundle Microsoft-published extensions | Their licenses typically restrict use to Microsoft products; not permitted. |

## Consequences

### Positive

- Clear license boundaries let releases include accurate notices and SBOMs.
- The IDE strategy avoids trademark and marketplace-terms violations.

### Negative and risks

- Maintaining a Code - OSS fork has continuous cost (rebases, security updates, build pipeline). Mitigation: validate the extension first; keep the patch queue small.
- Some popular extensions will be unavailable in Forge IDE; documentation must say so.
- The eBPF license decision may constrain which helpers can be used if a non-GPL-compatible string is chosen.

## Follow-ups

- Phase 0B: dependency and license policy document; CI license inventory; `THIRD_PARTY_NOTICES.md` generation approach.
- Phase 1B: confirm the eBPF license string with the owner before merging kernel-side code beyond provisional status.
- Phase 11B: extension registry decision and publishing terms review.
- Phase 12A: upstream pin, patch queue, vendoring ADR, branding audit, notices packaging.

## Owner decisions pending

- Final `LICENSE` text and legal review (OD-04).
- eBPF program license declaration (OD-06).
- Extension registry: private registry, Open VSX, or both, and acceptance of their terms (OD-13).
- Trademark clearance for the AgentForge name and marks.
- Approval of any non-permissive dependency.

## References

- Code - OSS repository: https://github.com/microsoft/vscode
- VS Code FAQ (Code - OSS versus Visual Studio Code distribution): https://code.visualstudio.com/docs/supporting/faq
- Linux kernel BPF documentation (program license and GPL-only helpers): https://docs.kernel.org/bpf/
- Open VSX: https://open-vsx.org/
