# Planning roadmap: acceptance criteria and blocked items

| Field | Value |
|---|---|
| Last updated | 2026-12-06 |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Summary view | [ROADMAP.md](../../ROADMAP.md) (phases, gates, subphases, environments) |
| Prompt index | [prompts/PHASE-INDEX.md](../../prompts/PHASE-INDEX.md) |
| Sources | [CLAUDE.md](../../CLAUDE.md) sections 1, 4, 11 and 13; [ADR-0002](../adr/ADR-0002-website-first-sequencing.md) |

This is the detailed planning record that [CLAUDE.md](../../CLAUDE.md) section 0 asks for. The root [ROADMAP.md](../../ROADMAP.md) gives the overview; this file holds the sequencing refinements, concrete acceptance criteria for the next phases and every item that is blocked or waiting on an owner decision. Change it only when sequencing or dependencies change, with an ADR or a [decisions.md](decisions.md) entry as the reference.

## 1. Sequencing

The backbone is linear: 0A, 0B, then Phases 1 to 14 ([ADR-0002](../adr/ADR-0002-website-first-sequencing.md) moved the website ahead of the native foundation). Refinements recorded from the shared planning brief and used by [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md):

| Rule | Reason |
|---|---|
| Phase 2 portable work depends on the 1A fixtures and can overlap with 1B to 1D | The forensic engine is portable and must not wait for the lab |
| Phase 3 can start after 0B, but its evidence API needs the 2A contracts | Identity is independent; evidence endpoints are not |
| 4D needs 1D | Sensor mapping for remote backends needs the transport and health work |
| Phase 5 needs Phase 3 and 4A; Phase 6 needs 4B and 5A; 6E needs 4B | Policy and workspaces come before agent tools |
| Phase 7 needs Phase 6; Phase 8 needs Phases 2 and 5 | Lifecycle builds on the coding agent; investigation needs evidence and connectors |
| Phase 9 needs Phases 3 and 5 and 2B; Phase 10 needs Phases 3 and 5 | Deployment evidence needs the vault; automations need identity and policy |
| Phase 11 needs Phases 3 and 6 and the 0A tokens; Phase 12 needs Phase 11 | Shared UI before the editor |
| Phase 13 needs all prior phases; Phase 14 needs 3, 9, 11, 12 and 13; 14A can start after 11A | Commercial launch is last |
| 5B and 5C order: the filesystem server (5C step group 1) may run before 5B when strict constitution order is preferred | [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) section 11; record the order actually used in [decisions.md](decisions.md) |

Any overlap between phases beyond these rules needs Daniel's explicit authorization.

## 2. Near-term acceptance criteria

### 2.1 Phase 0A (current)

Accepted when all of these are true (status in [current.md](current.md#2-phase-0a-gate-checklist)):

1. `apps/website` builds, lints, typechecks and passes unit, navigation, interaction, demo and accessibility tests on the merged commit, in CI and locally.
2. Screenshots at 1440, 1024, 768 and 390 px, dark and light, are committed and match the merged design.
3. No page offers a fake download, account, checkout, form, price, status figure, testimonial, certification or social account; every mock UI carries a visible preview label; simulated telemetry and synthetic cases carry their own badge.
4. No request leaves the site's origin, no cookie is set, private preview is `noindex`.
5. The design docs, evidence record, handoff and traceability rows are current.
6. Daniel has reviewed the site locally, including the live reference comparison, and recorded his decision. **(Open)**

### 2.2 Phase 0B (next, after authorization)

From [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) section 18, in short: a clean Mac checkout builds and tests native C++20 with CMake presets, Ninja and vcpkg (dev, asan, release); a minimal `native/forge-sensor` library passes GoogleTest against a mock event source and synthetic fixtures from a versioned contract in `packages/contracts`; Linux compile-only CI is green; `scripts/verify-ebpf-env.sh` is read-only by default with an explicit lab-only `--generate-vmlinux` mode, both tested; VS Code workspace support; foundational docs finalized; no secrets; live kernel capability recorded as unverified; Phase 1 plan approved.

### 2.3 Phase 1 (after 0B)

1A portable core with mock source and fixtures; 1B real exec and exit events in `agentforge-lab` through the binding SSH workflow, with attach, event, detach and cleanup evidence for the exact repository commit; 1C file and network metadata in authorized workloads; 1D transport, spool and health. The live gate stays open until real lab evidence exists.

## 3. Blocked items and waiting decisions

| Item | Affects | Status | What unblocks it |
|---|---|---|---|
| Owner design review of 0A | 0B start | Waiting on Daniel | Local review and explicit authorization |
| Live review of reference sites (Linear, Cursor, sensor and forensics references) | 0A design record | Blocked in cloud (DNS lookups failed) | Local session with normal internet access |
| Live kernel validation of AgentForge code | 1B to 1D, 2 (sensor integration), 4C, 4D | Not started (no native code yet) | Phase 1 work plus the lab, owner-approved privileged steps |
| x86-64 live kernel support | Support matrix | Unverified; no approved x86-64 lab | A separately approved environment |
| Nested virtualization, Firecracker, hardware-backed isolation | 4C, 13 | Treated as unavailable on the M2 VirtualBox lab | A future approved compatible environment |
| AWS account, region, budget | Phase 9 onward | Owner decision | Approval with a budget and a reviewed Terraform plan |
| Production domain and indexing | FR-WEB-027, FR-WEB-028, Phase 14 | Owner decision (OD-03 in the SRS) | Approved origin, then `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_SITE_INDEXABLE` |
| Prices, currencies, payment provider eligibility (including Ghana-based settlement), taxes, trial | 14C | Owner and legal decisions | Provider eligibility review and approval |
| Code signing and notarization identities | 12C, 14D | Not available | Owner-procured certificates, keys in KMS or the platform keychain |
| Legal review of draft privacy, terms and notices | 14B, public launch | Drafts only | Legal review |
| Dedicated secret scanner and SHA-pinned CI actions | 0B | Lightweight pattern scan and tag-pinned actions today | 0B CI work ([decisions.md](decisions.md)) |

## 4. Out of scope for every phase unless separately approved

The existing Hostinger and Coolify VPS remains excluded except for public website deployment under DEC-OPS-01. No platform/backend work, testing or unrelated app access is allowed there. Paid infrastructure, DNS changes, live billing, domain purchase, real secrets in chat or Git, and automatic progression to the next phase remain outside scope.
