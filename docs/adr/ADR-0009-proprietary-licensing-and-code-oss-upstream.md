# ADR-0009: Proprietary licensing and Code - OSS upstream strategy

| Field | Value |
|---|---|
| Status | Proposed (owner and legal review required) |
| Date | 2026-12-06 |
| Updated | 2026-12-07: Phase 0B record (license policy check, first inventory); Phase 1B note (provisional eBPF license string, libbpf, libelf and zlib); status unchanged until owner and legal review |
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

CI runs a license inventory check that fails on an unapproved license (FR-SEC-004). Each new dependency is justified in its PR. Since Phase 0B the check is `scripts/check-licenses.mjs` with the policy in `scripts/license-policy.json` (see the Phase 0B record).

### 3. eBPF program license

The eBPF programs (`native/forge-sensor/ebpf`) must declare a license string in their `license` section. Programs that use GPL-only helpers need a GPL-compatible declaration; a dual license such as "Dual BSD/GPL" for the kernel-side program sources is a common approach. This choice affects only the eBPF program sources, not the userspace collector or other AgentForge code, but it must be approved by the owner and legal reviewer before Phase 1B ships code (OD-06). Until then, Phase 1B may build and test in the lab with a license string recorded as provisional.

**Phase 1B note (2026-12-07).** The owner chose `Dual BSD/GPL` as the provisional license string for `af_process.bpf.c` and the test probe object (DEC-1B-02). It applies to the kernel-side program sources only. The BPF object, and the loader binary that embeds it through the generated skeleton, are not distributed outside J-Wise Tech Solutions before the legal review; OD-06 stays open. The owner also approved linking the system libbpf (electing BSD-2-Clause from its LGPL-2.1 OR BSD-2-Clause dual license), libelf from elfutils (LGPL-3.0-or-later, dynamic linking only) and zlib for the lab and CI eBPF build, with a gate: the LGPL obligations of libelf are reviewed before any artifact that links it leaves J-Wise Tech Solutions (DEC-1B-03). These come from the operating system's packages, not from vcpkg, so `scripts/check-licenses.mjs` does not see them; [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) records them.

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

## Phase 0B record (2026-12-07)

- **Policy enforcement.** `scripts/check-licenses.mjs` applies section 2 to the pnpm inventory (`pnpm licenses list --json`) and to the SPDX documents vcpkg writes for native ports. The allowed identifiers are 0BSD, Apache-2.0, BlueOak-1.0.0, BSD-2-Clause, BSD-3-Clause, CC-BY-4.0, CC0-1.0, ISC, MIT, OFL-1.1 and Zlib; four of them (0BSD, BlueOak-1.0.0, CC-BY-4.0, CC0-1.0) are not named in section 2 and await owner confirmation. Any other license needs an exception that names the package and the exact license and has `status: approved` with approver and date. Unknown licenses never pass. Since the website back-port (2026-12-07, REC-WEB-01), a package whose metadata names no SPDX license (for example `SEE LICENSE IN LICENSE.md`) can be reviewed through the policy's `declared` list: the entry names the package, its exact versions, the license file and that file's SHA-256, which the check verifies on the installed package before it substitutes the reviewed `LicenseRef-`; the `LicenseRef-` then still needs an approved exception. Any other version, a missing file or a changed text stays unknown and fails. CI job `licenses` runs it; `native-linux` checks the native ports ([Phase 0B evidence](../evidence/phase-0b/README.md)).
- **First inventory (Mac, 2026-12-07).** 405 npm packages: MIT 340, Apache-2.0 25, ISC 14, BSD-2-Clause 9, MPL-2.0 4, BlueOak-1.0.0 4, BSD-3-Clause 4, OFL-1.1 2, LGPL-3.0-or-later 1, CC-BY-4.0 1, CC0-1.0 1. Native ports: GoogleTest BSD-3-Clause, nlohmann-json MIT, vcpkg-cmake MIT, vcpkg-cmake-config MIT.
- **Awaiting owner approval** (weak copyleft, all brought in by Phase 0A): axe-core and @axe-core/playwright (MPL-2.0, website tests only), lightningcss (MPL-2.0, Tailwind CSS build engine) and `@img/sharp-libvips-*` (LGPL-3.0-or-later, optional Next.js image binaries that the website does not use). Until approved, the `licenses` job fails by design.
- **Native dependencies in 0B.** GoogleTest is linked only into the test executable; nlohmann-json is a header-only library compiled into `agentforge_sensor`. Build tools are not distributed: LLVM and Clang (Apache-2.0 WITH LLVM-exception), GCC (GPL-3.0-or-later; its runtime libraries carry the GCC Runtime Library Exception), CMake (BSD-3-Clause), Ninja (Apache-2.0), vcpkg (MIT), ShellCheck (GPL-3.0, used as a tool only).
- **Phase 1B review needed before linking:** libbpf (LGPL-2.1 OR BSD-2-Clause; the BSD-2-Clause option is the expected choice) and libelf from elfutils (GPL-2.0-or-later OR LGPL-3.0-or-later). Neither is linked in 0B.
- **Notices.** `THIRD_PARTY_NOTICES.md` is maintained by hand from the inventory. The CI artifacts `license-inventory` and `native-dependency-sbom-spdx` are the machine-readable inventories; generating the notices file is deferred to the first distributable artifact.

## Follow-ups

- Phase 0B (done on branch `chore/phase-0b-engineering-foundation`): license policy check in CI and the notices approach (section above). Owner approval of three exceptions is pending.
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
