# Planning roadmap: acceptance criteria and blocked items

| Field | Value |
|---|---|
| Last updated | 2026-12-08 (Phase 1C accepted as Verified within the lab scope, DEC-1C-30; Phase 1 gate after 1D, DEC-1C-32; closeout: DC-SEN-023 recorded; Phase 1E scheduled after 1D, DEC-1C-27; temporary public visibility exception, DEC-OPS-06) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Summary view | [ROADMAP.md](../../ROADMAP.md) (phases, gates, subphases, environments) |
| Prompt index | [prompts/PHASE-INDEX.md](../../prompts/PHASE-INDEX.md) |
| Sources | [CLAUDE.md](../../CLAUDE.md) sections 1, 4, 11 and 13; [ADR-0002](../adr/ADR-0002-website-first-sequencing.md) |

This is the detailed planning record that [CLAUDE.md](../../CLAUDE.md) section 0 asks for. The root [ROADMAP.md](../../ROADMAP.md) gives the overview; this file holds the sequencing refinements, concrete acceptance criteria for the next phases and every item that is blocked or waiting on an owner decision. Change it only when sequencing or dependencies change, with an ADR or a [decisions.md](decisions.md) entry as the reference.

## 1. Sequencing

The backbone is linear: 0A, 0B, then Phases 1 to 14 ([ADR-0002](../adr/ADR-0002-website-first-sequencing.md) moved the website ahead of the native foundation). Refinements recorded from the shared planning brief and used by [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md):

| Rule | Reason |
|---|---|
| Phase 2 portable work depends on the 1A fixtures and can overlap with 1B to 1E | The forensic engine is portable and must not wait for the lab |
| 1E (extended file and network telemetry) follows 1D. Neither Phase 2A nor any other phase depends on it; its slice 1E-3 is conditional on architecture acceptance, overhead measurements and a privacy review | Owner decision DEC-1C-27. 1E extends the hook groups of 1C and the collector of 1D; the evidence envelope of 2A keeps the event type registry open, so new sensor event types are additive |
| The Phase 1 exit-gate criteria do not include 1E | CLAUDE.md section 11 is unchanged. The baseline gate review runs after 1D (owner decision DEC-1C-32), with the 1E capabilities and DC-SEN-023's result listed; 1E stays an approved extension with its own acceptance requirements |
| Phase 3 can start after 0B, but its evidence API needs the 2A contracts | Identity is independent; evidence endpoints are not |
| 4D needs 1D | Sensor mapping for remote backends needs the transport and health work |
| Phase 5 needs Phase 3 and 4A; Phase 6 needs 4B and 5A; 6E needs 4B | Policy and workspaces come before agent tools |
| Phase 7 needs Phase 6; Phase 8 needs Phases 2 and 5 | Lifecycle builds on the coding agent; investigation needs evidence and connectors |
| Phase 9 needs Phases 3 and 5 and 2B; Phase 10 needs Phases 3 and 5 | Deployment evidence needs the vault; automations need identity and policy |
| Phase 11 needs Phases 3 and 6 and the 0A tokens; Phase 12 needs Phase 11 | Shared UI before the editor |
| Phase 13 needs all prior phases; Phase 14 needs 3, 9, 11, 12 and 13; 14A can start after 11A | Commercial launch is last |
| FR-EVD-001 (the draft evidence envelope schema and its fixture) is delivered in 2A, not 0B | A fixture's `content_hash` depends on the canonical form that 2A defines (REC-0B-01 in [decisions.md](decisions.md); owner confirmation pending) |
| 5B and 5C order: the filesystem server (5C step group 1) may run before 5B when strict constitution order is preferred | [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) section 11; record the order actually used in [decisions.md](decisions.md) |

Any overlap between phases beyond these rules needs Daniel's explicit authorization.

## 2. Near-term acceptance criteria

### 2.1 Phase 0A (implemented)

Accepted when all of these are true (status at the end of 0A in the [0A handoff](handoffs/2026-12-06-phase-0a-cloud-session.md) and the [0A evidence](../evidence/phase-0a/README.md)):

1. `apps/website` builds, lints, typechecks and passes unit, navigation, interaction, demo and accessibility tests on the merged commit, in CI and locally.
2. Screenshots at 1440, 1024, 768 and 390 px, dark and light, are committed and match the merged design.
3. No page offers a fake download, account, checkout, form, price, status figure, testimonial, certification or social account; every mock UI carries a visible preview label; simulated telemetry and synthetic cases carry their own badge.
4. No request leaves the site's origin, no cookie is set, private preview is `noindex`.
5. The design docs, evidence record, handoff and traceability rows are current.
6. Daniel has reviewed the site locally, including the live reference comparison, and recorded his decision. **(Done: Daniel reported 0A complete and authorized 0B on 2026-12-07, DEC-0B-01.)** Item 1 still lacks a CI run, because hosted CI cannot start: a GitHub organization billing restriction blocks it (REC-0A-11, REC-0B-12).

### 2.2 Phase 0B (current, in progress)

Status of each item: [current.md](current.md#2-phase-0b-gate-checklist). From [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) section 18, in short: a clean Mac checkout builds and tests native C++20 with CMake presets, Ninja and vcpkg (dev, asan, release); a minimal `native/forge-sensor` library passes GoogleTest against a mock event source and synthetic fixtures from a versioned contract in `packages/contracts`; Linux compile-only CI is green; `scripts/verify-ebpf-env.sh` is read-only by default with an explicit lab-only `--generate-vmlinux` mode, both tested; VS Code workspace support; foundational docs finalized; no secrets; live kernel capability recorded as unverified; Phase 1 plan approved.

### 2.3 Phase 1 (after 0B)

1A portable core with mock source and fixtures; 1B real exec and exit events in `agentforge-lab` through the binding SSH workflow, with attach, event, detach and cleanup evidence for the exact repository commit; 1C file and network metadata in authorized workloads; 1D transport, spool and health. The live gate stays open until real lab evidence exists.

### 2.4 Phase 1E (after 1D; scheduled 2026-12-08, not started)

From [01e-extended-file-network-telemetry.md](../../prompts/01e-extended-file-network-telemetry.md), in short:

1. **1E-1** (FR-SEN-029 to FR-SEN-031): in `agentforge-lab`, a synthetic workload inside the allowlisted cgroup produces accept, UDP connect and connect result metadata with success and failure cases; a control workload outside the cgroup produces none; no payload or datagram byte appears; counters reconcile; the network contract changes only through a new version; every new hook, field or privilege has its own owner approval.
2. **1E-2**: two ADRs, descriptor tracking and resolved file identity, each with alternatives, privileges, kernel requirements, overhead expectations and a privacy assessment, presented for the owner's decision. No code.
3. **1E-3** (FR-SEN-032, conditional): nothing is implemented until Daniel confirms that the 1E-2 architecture is accepted, overhead numbers exist and the privacy review is done.

## 3. Blocked items and waiting decisions

| Item | Affects | Status | What unblocks it |
|---|---|---|---|
| Live review of reference sites (Linear, Cursor, sensor and forensics references) | 0A design record | Blocked in cloud (DNS lookups failed) | Local session with normal internet access |
| Hosted CI (GitHub Actions) | Every gate and every merge (DEC-0B-05) | **Running under a temporary exception.** 2026-12-07: the organization billing block (REC-0B-12) ended with the transfer to `officialjwise/AgentForge` (ADR-0013). 2026-12-08: Actions refused every job of the private repository for a billing reason on the personal account; Daniel made the repository temporarily public, after which jobs start again (DEC-OPS-06) | Daniel settles the billing and restores private visibility. Nothing is paid or changed on his behalf |
| Repository visibility | Confidentiality of source, planning records and evidence; licensing and distribution review | **Public temporarily** (owner-approved exception, DEC-OPS-06); no license is granted | Private visibility restored; the review in [repository-visibility-exception.md](../security/repository-visibility-exception.md) section 5 closed |
| GitHub branch protection on `main` | Merge enforcement (NFR-SEC-001) | Unavailable on the GitHub Free plan; temporary owner exception with procedural enforcement (DEC-OPS-03) | Daniel upgrades to GitHub Pro; then require the CI jobs on `main` |
| LGPL review before distributing libvips | Any container image, desktop or server bundle that contains `@img/sharp-libvips-*` and goes to anyone outside J-Wise Tech Solutions | Condition of the approval (DEC-0B-14) | An LGPL compliance review of that artifact |
| Mac sanitizer presets | 0B gate item for `asan` on the Mac | Blocked by a macOS 26.5.1 sanitizer runtime fault (REC-0B-08) | A macOS or Command Line Tools update; the lab and CI cover sanitizers meanwhile |
| `--generate-vmlinux` in the lab | 1B | Not run | Owner authorization |
| Live kernel validation of AgentForge code | 1B to 1D, 2 (sensor integration), 4C, 4D | Not started: the portable core exists (0B); no BPF program before 1B | Phase 1 work plus the lab, owner-approved privileged steps |
| x86-64 live kernel support | Support matrix | Unverified; no approved x86-64 lab | A separately approved environment |
| Nested virtualization, Firecracker, hardware-backed isolation | 4C, 13 | Treated as unavailable on the M2 VirtualBox lab | A future approved compatible environment |
| AWS account, region, budget | Phase 9 onward | Owner decision | Approval with a budget and a reviewed Terraform plan |
| Production domain and indexing | FR-WEB-027, FR-WEB-028, Phase 14 | Owner decision (OD-03 in the SRS) | Approved origin, then `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_SITE_INDEXABLE` |
| Prices, currencies, payment provider eligibility (including Ghana-based settlement), taxes, trial | 14C | Owner and legal decisions | Provider eligibility review and approval |
| Code signing and notarization identities | 12C, 14D | Not available | Owner-procured certificates, keys in KMS or the platform keychain |
| Legal review of draft privacy, terms and notices | 14B, public launch | Drafts only | Legal review |
| Dedicated secret scanner | Every phase that handles credentials | Pattern scan only, accepted provisionally (AR-0B-01). SHA pinning of actions is done on the 0B branch | Owner decision on a scanner whose license and terms permit private use ([decisions.md](decisions.md)) |

## 4. Out of scope for every phase unless separately approved

The existing Hostinger and Coolify VPS remains excluded except for public website deployment under DEC-OPS-01. No platform/backend work, testing or unrelated app access is allowed there. Paid infrastructure, DNS changes, live billing, domain purchase, real secrets in chat or Git, and automatic progression to the next phase remain outside scope.
