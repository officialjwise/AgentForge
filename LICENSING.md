# Licensing

**Status:** Initial policy, subject to owner and legal review.
**Owner:** J-Wise Tech Solutions
**Last updated:** 2026-12-06

This document explains how AgentForge itself is licensed, which obligations come from upstream and third-party software, and which dependency licenses need owner approval. It is engineering guidance, not legal advice. Final terms are an owner and legal-review gate (see [ADR-0009](docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md)).

## 1. Product license

- AgentForge is **proprietary software owned by J-Wise Tech Solutions. All rights reserved.** The notice is in [LICENSE](LICENSE). Its final wording is subject to owner and legal review.
- AgentForge is **not** licensed under MIT, Apache, GPL or any other open-source license, and it does not invite public contributions ([CONTRIBUTING.md](CONTRIBUTING.md)).
- Package manifests are marked `"private": true` with `"license": "UNLICENSED"` so that package managers refuse to publish them and do not imply an open-source license.
- Nothing is published to public registries (npm, GitHub Packages, PyPI, crates, container registries or extension marketplaces) unless the owner explicitly changes product policy. Private registries are configured by the owner.
- Customer-facing terms (end-user license, terms of service, privacy policy, data processing terms) do not exist yet. Any draft legal text on the website is labeled as a draft and is not a binding published policy until reviewed.

## 2. What J-Wise owns and what it does not

J-Wise Tech Solutions owns the original code, documentation, designs, copy and brand assets created for AgentForge. It does **not** own upstream or third-party intellectual property, and AgentForge materials must never imply that it does. Third-party components keep their own copyright, license and notice requirements.

**The proprietary notice never supersedes third-party license terms.** Where a third-party license grants rights or imposes conditions for its component, those terms apply to that component regardless of the AgentForge notice.

## 3. Upstream obligations

### 3.1 Code - OSS (Forge IDE, Phase 12)

Forge IDE is built from **Code - OSS**, the open-source repository behind Visual Studio Code (https://github.com/microsoft/vscode), which is published under the MIT License. The obligations, all to be finalized in Phase 12A with owner and legal review:

- **Preserve the MIT copyright and permission notice** in source and in every binary distribution of Forge IDE.
- **Build from Code - OSS sources**, pinned to a specific upstream revision with a documented patch queue and security-update process. Microsoft's Visual Studio Code product is a separate Microsoft distribution under Microsoft's own product license; Forge IDE must not redistribute Microsoft's product binaries.
- **No Microsoft or Cursor branding.** Do not use their names, logos, icons, product names or trade dress in Forge IDE, the website or marketing. Remove or replace upstream product branding as part of the fork.
- **No unauthorized marketplace access.** The Visual Studio Marketplace terms do not permit use from non-Microsoft products. Forge IDE uses an approved private extension registry or a compatible registry such as Open VSX, subject to its terms.
- **Bundled components** (Electron, Chromium, Node.js and the npm packages Code - OSS depends on) carry their own licenses and notices, which must ship with Forge IDE.
- **Extensions keep their own licenses.** Some Microsoft-published extensions are licensed only for use with Microsoft's own products. Check each extension's license before recommending, bundling or redistributing it.

VS Code (Microsoft's product) is the **development IDE** for this repository. Extensions recommended for development are used by developers under their own licenses and are never bundled into AgentForge products.

### 3.2 Web stack (Phase 0A onward)

The website and design tokens use open-source packages such as Next.js, React, Tailwind CSS, TypeScript, Vitest and Playwright. Their licenses and notices are recorded in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Exact versions are pinned in the package manifests and `pnpm-lock.yaml`.

### 3.3 Native and Linux components (Phase 0B onward)

- **libbpf** is published upstream under a dual license (LGPL-2.1 or BSD-2-Clause). Verify the license of the exact version adopted and record the chosen option in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **eBPF kernel programs** declare a license in their object file. The Linux kernel only allows programs that declare a GPL-compatible license to call GPL-only helper functions. The license declared by ForgeSensor's eBPF programs (for example a dual BSD/GPL declaration) is an **owner and legal decision required before Phase 1B**, to be recorded in ADR-0008 or ADR-0009. It affects only the kernel-side programs, not the proprietary userspace components, but it must be decided explicitly.
- **`vmlinux.h`** is generated from the target kernel's BTF type information, is machine-specific and is never committed (`.gitignore` excludes it). It is generated only in a build directory in the authorized lab.
- **OpenSSL, GoogleTest, Google Benchmark** and other native dependencies are adopted through vcpkg manifest mode with pinned versions, and their licenses are recorded when adopted.

### 3.4 Model providers and external services

AgentForge's runtime will call the Anthropic API and Google Gemini API (Phase 6A). Use of those APIs is governed by each provider's terms, including terms on customer data and usage. Payment, identity and cloud providers (Phases 3, 9 and 14) bring their own terms. Each provider's terms require owner review before production use; no provider account, spending or customer data processing happens without owner approval.

### 3.5 Standards and reference material

AgentForge implements published standards and protocols (for example MCP, OpenTelemetry, OIDC, W3C PROV, SLSA and in-toto). Official SDKs are adopted under their own licenses. Competitor products (OpenHands, Cursor, Linear) are studied only through their public documentation and public websites, for principles. Their code, assets, copy and layouts are never copied.

## 4. Dependency license policy

Every new dependency, font, image, icon set or dataset is checked **before** it is added. Record its SPDX license identifier, version and source in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) in the same pull request.

| Category | Examples (SPDX) | Policy |
|---|---|---|
| Permissive | MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0, ISC, 0BSD, Zlib | Allowed. Preserve copyright notices; ship Apache-2.0 `NOTICE` content where present. |
| Font licenses | OFL-1.1 | Allowed for fonts. Keep the license text; respect Reserved Font Names; do not sell the fonts on their own. |
| Public domain dedications | CC0-1.0, Unlicense | Allowed after review that the dedication is genuine. |
| Weak copyleft | LGPL-2.1, LGPL-3.0, MPL-2.0, EPL-2.0 | **Owner approval required.** Document the linking or file-level obligations and how the product meets them. Where a component is dual-licensed, prefer and record the permissive option. |
| Strong or network copyleft | GPL-2.0, GPL-3.0, AGPL-3.0, SSPL-1.0 | **Owner approval required.** Not used in distributed proprietary components by default. Build tools that are not distributed with the product (for example a compiler) are tracked separately. The eBPF program license declaration (section 3.3) is decided explicitly. |
| Source-available or restricted | BUSL-1.1, Elastic-2.0, Commons Clause, non-commercial or no-derivatives terms | **Owner approval required**, normally rejected for product components. |
| Paid or commercial | Paid SDKs, commercial fonts, licensed scanners, stock assets | **Owner approval required** before adoption, including any cost. |
| Content licenses | CC-BY-4.0 (attribution), CC-BY-SA-4.0 | CC-BY allowed with attribution. CC-BY-SA needs owner approval. Non-commercial (NC) or no-derivatives (ND) content is not used in product assets. |
| Unknown, missing or custom | No license file, custom terms, unclear provenance | **Not allowed** until reviewed and approved. |

Additional rules:

- **Pin exact versions** in lockfiles and manifests once compatibility is verified. No floating `latest` tags. No invented package names.
- **License inventory in CI.** From Phase 0B, CI produces a dependency license inventory and SBOM and fails on unapproved categories.
- **Transitive dependencies count.** A permissive package that pulls in a copyleft dependency needs the same review.
- **Record decisions.** Approvals for restricted categories are recorded in [docs/planning/decisions.md](docs/planning/decisions.md) or an ADR, with the scope of the approval.

## 5. Fonts and visual assets

| Asset | Source | License | Where recorded |
|---|---|---|---|
| Inter (variable) | Self-hosted through the Fontsource package | SIL Open Font License 1.1 | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) |
| JetBrains Mono (variable) | Self-hosted through the Fontsource package | SIL Open Font License 1.1 | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) |
| AgentForge wordmark and vector mark | Original work created for AgentForge | Proprietary, J-Wise Tech Solutions | [docs/design/brand-guidelines.md](docs/design/brand-guidelines.md) |
| Product illustrations and concept previews | Original SVG, CSS and React work | Proprietary, J-Wise Tech Solutions | [docs/design/design-brief.md](docs/design/design-brief.md) |

- Fonts are self-hosted. The website makes no requests to external font services.
- The brand is **provisional**. Final brand approval rests with the owner. Trademark searches and registration have not been done and are to be decided by the owner.
- No third-party logos, customer logos, endorsements, stock imagery or screenshots of other products are used without a recorded license and owner approval.

## 6. Distribution obligations (future)

No AgentForge binary, extension, container image or installer has been distributed. When distribution begins (private release in Phase 13, commercial distribution in Phase 14), every release must include:

- The AgentForge license or end-user terms approved by the owner.
- Third-party notices and license texts for everything bundled, including Code - OSS and its components for Forge IDE.
- An SBOM and checksums, and signatures where applicable ([ADR-0011](docs/adr/ADR-0011-release-distribution-and-signing.md)).
- Any source availability or relinking provisions required by approved weak-copyleft components.

No public release happens without explicit owner approval.

## 7. Open owner and legal decisions

| Decision | Needed by |
|---|---|
| Final wording of [LICENSE](LICENSE) and customer-facing terms | Before any external distribution (Phase 13) |
| License declaration for ForgeSensor eBPF kernel programs | Before Phase 1B |
| Code - OSS fork strategy, branding removal and extension registry choice | Phase 12A |
| Trademark search and registration for the AgentForge name and marks | Before public launch (Phase 14) |
| License for public documentation and code samples | Phase 14B ([ADR-0012](docs/adr/ADR-0012-public-documentation-boundary.md)) |
| Approval of any copyleft, restricted or paid dependency | Before adoption |

## 8. Related documents

- [LICENSE](LICENSE): proprietary notice
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): third-party notices and asset licenses
- [ADR-0009 proprietary licensing and Code - OSS upstream](docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md)
- [ADR-0011 release distribution and signing](docs/adr/ADR-0011-release-distribution-and-signing.md)
- [CLAUDE.md](CLAUDE.md) sections 1, 4 and 10: licensing and upstream requirements
