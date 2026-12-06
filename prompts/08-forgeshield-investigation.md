# Phase 8: ForgeShield and investigation (overview and exit gate)

> **Boundaries for every Phase 8 session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS (no SSH, scanning, probing, BPF hooks, simulated incidents, telemetry collection or deployment there); no paid resources or cloud spending; no public deployment; no real secrets in chat, code, fixtures, logs or Git (synthetic canaries only); no fabricated findings, test results, metrics, CI results, merges or completion claims; no scanning of arbitrary external targets, no production exploitation, persistence or data exfiltration. Incident simulations use synthetic canary data on isolated targets only. Evidence is never edited.

## 1. Header

| Field | Value |
|---|---|
| ID | 8 (phase overview; subphases 8A, 8B) |
| Title | ForgeShield and investigation |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06 |
| Parent | Build order in [CLAUDE.md](../CLAUDE.md) section 11; [PHASE-INDEX.md](PHASE-INDEX.md) |
| Prerequisites | Phase 2 (2A envelope and signing, 2B ingestion, vault and custody, 2C provenance graph, timeline, offline verifier, sensor end to end); Phase 5 (5A policy, 5B Git, 5C build/test and evidence connectors); Phase 3B (evidence API, scoped case access); Phase 4 (isolated workspaces for scanner execution); Phase 1 (ForgeSensor, for the lab scenario); 7B (security and forensic investigator roles registered) |
| Subphase files | [08a-security-scanning-findings.md](08a-security-scanning-findings.md), [08b-cases-forensic-agent-reports.md](08b-cases-forensic-agent-reports.md) |
| Estimated sessions | 8A: 2 to 3; 8B: 3 to 4 (including one lab session); gate review: 1 |
| Environment class | Local macOS (primary); Linux compile-only CI; **authorized isolated Linux lab** for the controlled incident reconstruction in 8B |
| Requirement areas | FR-SHD-\*, NFR-SHD-\*, FR-INV-\*, NFR-INV-\*, FR-FOR-\*, FR-EVD-\*, FR-AGT-\* (forensic investigator), SEC-\*, PRV-\* |

## 2. Objective and outcome

Phase 8 delivers the security and investigation half of forensic readiness by design. When Phase 8 is done:

- Licensed, approved scanners (dependency, secret, static and container) run through adapters inside isolated workspaces against **authorized targets only**, producing normalized findings with source, severity, evidence and remediation, not unsupported claims.
- Deterministic detection rules and approved indicators raise contextual alerts that feed security review queues, case creation and notifications; authorized response actions are proposals that need separate scoped approval and preserve evidence first; there is **no autonomous destructive containment**.
- Investigators work in scoped cases that correlate model, tool, runtime, Git, CI, artifact, deployment, sensor and (later) cloud audit evidence, with every relationship marked `observed`, `corroborated`, `inferred` or `unknown`, supporting evidence IDs, method, version and confidence.
- A forensic agent summarizes with evidence IDs, hypotheses and confidence, never edits evidence, and never invents conclusions; deterministic timelines and verification work without any model.
- Signed, redacted report bundles export only with approval, carry custody records and verify offline.
- A controlled synthetic incident in the isolated lab is reconstructed with supporting evidence, explicit uncertainty and integrity verification.

## 3. Subphase order, dependency graph and repository prerequisites

```mermaid
flowchart LR
  P2["Phase 2: envelope, vault, custody, graph, verifier"] --> A["8A scanning, findings, rules"]
  P5["Phase 5: policy, Git, evidence connectors"] --> A
  P4["Phase 4: isolated workspaces"] --> A
  A --> B["8B cases, forensic agent, signed reports"]
  P2 --> B
  P3B["3B evidence API, case scope"] --> B
  P7B["7B roles registry"] --> B
  P1["Phase 1: ForgeSensor"] --> L["8B lab incident reconstruction"]
  B --> L
  L --> G{"Phase 8 exit gate"}
```

Order: 8A, then 8B. Case management primitives from 2B may already exist; 8B extends them.

Verify before writing code (inspect, do not assume): Phases 2 and 5 recorded **Verified** in `docs/planning/implementation-status.md`; the evidence envelope version and signing key handling from 2A; the custody record schema and vault from 2B; graph edge types and the offline verifier commands from 2C; the evidence API's case scoping from 3B; whether ForgeSensor's lab integration from Phase 1 and the sensor end to end from 2C passed in the lab (needed for 8B's reconstruction; if not, the reconstruction is **Blocked** and must not be simulated with fake events).

## 4. Mandatory reading (phase level)

[CLAUDE.md](../CLAUDE.md) completely (section 8 in full, section 4 lab, section 7 evidence MCP rules, section 11 Phase 8 gate); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [docs/srs/SRS-AF-001.md](../docs/srs/SRS-AF-001.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md), [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md), [ADR-0009](../docs/adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md); prompts [01](01-forgesensor.md), [02](02-forgeforensics.md), [02b](02b-ingestion-vault-custody.md), [02c](02c-provenance-timeline-verifier.md), [05c](05c-build-database-evidence-connectors.md).

## 5. Model and effort (phase level)

| Session | Model alias | Effort | Reason | Lower-cost alternative | Escalate when |
|---|---|---|---|---|---|
| 8A | `opus` | `high` | Scanner isolation, secret handling, rule semantics | `sonnet` (`sonnet`) at `high` for individual adapter parsers and fixtures | Licensing ambiguity or a secret leak path: `opus` at `xhigh` |
| 8B | `fable` at `high` if available in your picker, otherwise `opus` at `xhigh` | see left | Cross-layer correlation, uncertainty modelling and evidence-citation guarantees are the hardest reasoning in the product | `opus` at `high` for report export, custody API and CLI work | Any path where the agent could alter evidence or cite unverifiable IDs |
| Lab session (8B) | `opus` | `high` | Bounded lab operations with careful recording | none | Unexpected kernel behavior: stop and report |
| Gate review | `opus` | `high` | Independent verification | `sonnet` at `high` | Evidence gaps needing judgment |

Start with `claude --model opus --effort high` (or `--model fable`), or `/model <alias>` and `/effort <level>`, checking `/effort status`. `opus` needs Claude Code v2.1.280+, `sonnet` v2.1.284+, `fable` v2.1.321+ (`claude update`). Fable is never the default, must be selected explicitly and may bill to usage credits; confirm availability in your own `/model` picker. The forensic agent's runtime model inside AgentForge is chosen through the 6A gateway and tenant policy, not here.

## 6. Environment and tooling matrix (phase level)

| Work | Where | Notes |
|---|---|---|
| Scanner adapters, findings, rules, alerts | Local macOS; scanners run in isolated workspaces (4C Docker backend) | Scanner binaries and images pinned by version and digest, licenses recorded |
| Vulnerability database updates | Local macOS, separate controlled job with egress only to the scanner's documented database hosts | Database snapshot digest recorded with every scan |
| Cases, correlation, agent, report export | Local macOS | Portable engine and TypeScript/Python services |
| Controlled incident reconstruction | **Authorized isolated lab** via `ssh agentforge-lab` | Synthetic canaries, bounded workloads, owner-authorized privileged steps |
| Compile and unit checks | Linux compile-only CI | No lab, no secrets |
| Coolify VPS | Never | No scans, probes, hooks or simulations there, ever |

### Authorized isolated Linux lab baseline (phase-wide)

Operational and validated per owner-provided transcripts (2026-12-06): Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`; 2 vCPU; 2048 MiB RAM (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB dynamically allocated disk (24 GB available at inventory); no swap; non-root user `officialjwise`; NAT `127.0.0.1:2222` to guest TCP 22; macOS alias `agentforge-lab`; passphrase-protected key never copied to the guest, repository or cloud. Observed toolchain: GCC/G++ 13.3.0, Clang/LLVM 18.1.3 (BPF, bpfel, bpfeb), CMake 3.28.3, Ninja 1.11.1, libbpf development package 1.3.0, bpftool 7.4.0 (libbpf 1.4), readable kernel BTF. Privileged probe reported BPF syscall and JIT, kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types and hash, array and ringbuf maps; inode_storage unavailable; uprobe configuration enabled but attachment not proven; BPF restricted to privileged users. Snapshot `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`), powered off; restore never automatic and not yet exercised.

**Owner-reported historical reference evidence (not repository test evidence):** the out-of-repo `~/agentforge-lab-tests/ebpf-smoke/` experiment reported `ALL SMOKE TESTS PASSED` twice (first PID 2693, monotonic timestamp 1389410861991 ns; after restart PID 981, timestamp 89864725320 ns). Illustrative only; not proof that the AgentForge sensor exists or works.

**Unverified:** x86-64 live support, CO-RE relocation, active BPF LSM enforcement, nested virtualization, other hooks, load and long-running tests, snapshot restore.

Binding SSH workflow (local Claude Code only; the Mac terminal is the control plane):

```bash
VBoxManage list runningvms
# If stopped, start the existing VM; do not create a new one.
VBoxManage startvm agentforge-lab --type headless
# After boot, connect or run bounded remote commands.
ssh agentforge-lab
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; free -h; df -h /'
# Owner-interactive reference test, only within the authorized lab:
ssh -t agentforge-lab 'cd ~/agentforge-lab-tests/ebpf-smoke && sudo ./collector'
VBoxManage snapshot agentforge-lab list
```

Start the VM only if stopped and never blindly restart a running guest; if BatchMode fails, report the blocker and ask the owner, never bypass authentication or host-key checks; validate hostname and the exact pushed commit before work; bounded commands, propagated exit codes, recorded command, commit SHA and sanitized output; non-root builds with `cmake --build <build-dir> --parallel 1` (at most 2 if measured memory permits); privileged steps only with explicit scoped authorization and an owner-entered sudo password, never captured; approved shutdown with `ssh -t agentforge-lab 'sudo poweroff'` and verification through `VBoxManage list runningvms`. **Resource budget:** never run the full stack, IDE build, container clusters and lab sensor tests concurrently on the 8 GiB Mac; bounded scenario runtime, buffers and workload counts. **Cleanup and export:** stop workloads, verify probe detach, remove fixtures and temporary credentials, export sanitized results with hashes recorded on both sides and a custody transfer record, record commit, kernel, architecture and toolchain, power off when idle with approval, no snapshot changes without owner approval. The full checklist is in [08b-cases-forensic-agent-reports.md](08b-cases-forensic-agent-reports.md) section 6. Cloud sessions and hosted CI cannot reach the lab.

## 7. Phase scope and exclusions

In scope: 8A scanner adapters, SBOM and license inventory inputs, normalized findings and triage, suppressions with expiry and approval, detection rules, contextual alerts, review queues, response-action proposals; 8B cases, case roles and scope, cross-layer correlation views, forensic investigator agent, investigation findings, signed and redacted report export, custody UX through API and CLI, controlled lab incident reconstruction, false-positive and gap handling, redaction tests.

Excluded: dynamic application scanning of anything other than AgentForge's own isolated preview or test targets with approval; penetration testing (Phase 13, authorized lab); CloudTrail ingestion and the AWS evidence vault (Phase 9B; 8B's correlation interfaces accept the source type now and show it as `not_connected`); Forge Web case and findings UI (Phase 11; Phase 8 provides API and CLI views); automation templates such as incident alert-to-case (Phase 10B uses 8A and 8B APIs); any legal admissibility claim.

## 8. Phase-wide architecture and contracts

```mermaid
flowchart TD
  SC["Scanner adapters (isolated workspace)"] --> F["Findings store"]
  EV["Evidence records (Phase 2)"] --> RU["Detection rules engine"]
  F --> RU
  SN["ForgeSensor events"] --> EV
  RU --> AL["Contextual alerts"]
  AL --> Q["Security review queue"]
  Q --> CA["Cases (scoped)"]
  CA --> CO["Correlation: provenance graph and timeline (2C)"]
  CO --> AG["Forensic investigator agent (read-only)"]
  AG --> IF["Investigation findings (derived, cited)"]
  CA --> RP["Signed, redacted report export"]
  RP --> VF["Offline verifier"]
  Q --> AC["Response-action proposals (approval required)"]
```

- **ForgeShield** (CLAUDE.md module table: C++/Go/Python; approved scanners via adapters): scanner orchestration and parsing in Go (expected `services/shield/`), rules engine deterministic and versioned, findings and alerts persisted through the control plane.
- **Investigation** (`services/investigation/` TypeScript API, native correlation from `native/provenance-engine/` and `native/forge-forensics/`, Python agent in `agents/forensic-investigator/`).
- **Evidence MCP** (5C) stays read-only and redacted for agents; no evidence mutation or deletion tool exists for any AI agent.
- **Telemetry vs evidence:** diagnostic telemetry is never used as a substitute for required evidence and is never sampled into it.

## 9. Phase-wide security, privacy and trust boundaries

Assume a fully compromised host or kernel can falsify or suppress events; signing cannot make a dishonest source truthful; state this residual risk in every case report. Separate evidence writers and readers from admin and deployment identities. Case access is scoped and every read, derivative, export, hold and release is a custody record. Minimize collection: no raw secrets, full prompts, source files or payloads unless lawful scope, policy, encryption and retention justify it; record redaction policy version and coverage; do not hash low-entropy secrets as a substitute for redaction. Security testing only on owned or authorized test environments; no scanning arbitrary external sites. Never claim legal admissibility or perfect attribution; support documented chain of custody and review by qualified investigators.

## 10. Phase-wide evidence and audit impacts

Findings, alerts, triage decisions, suppressions, case actions, agent outputs, report exports and response-action approvals all produce evidence or custody records with actor, time, reason, scope, hashes and policy decision IDs. Derived records always reference original evidence hashes and transformation versions; originals are never rewritten.

## 11. Phase exit gate (CLAUDE.md section 11, verbatim in substance)

**Build and deliver:** security scanners, rule findings, incident cases, cross-layer correlation, source/commit/artifact links, forensic agent, signed report and custody UX/API.

**Exit gate:** controlled incident reconstructed with supporting evidence, uncertainty and integrity verification; scoped authorization, false-positive/gap handling and redaction tests.

Gate checklist (each with real evidence and a PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE result, stored under `docs/evidence/phase-8/` or the location the session protocol defines):

- [ ] 8A and 8B acceptance criteria met; PRs merged with recorded merge SHAs.
- [ ] Controlled synthetic incident executed in the authorized lab (never the Coolify host) at an exact pushed commit; reconstruction links the run, step, tool call, approval, process, file and network metadata, commit and artifact with relationship status and evidence IDs; uncertainty and competing explanations shown.
- [ ] Integrity verification of every cited evidence item and of the exported report with the offline verifier; a controlled alteration and an injected sequence gap are detected and reported.
- [ ] Scoped authorization: out-of-case evidence access, cross-tenant access and agent mutation attempts are denied and recorded.
- [ ] False positives: a benign trigger is triaged, suppressed with expiry and approval, and the suppression is auditable; gaps (sensor disconnect, missing source) appear in the timeline and report.
- [ ] Redaction: synthetic canary secrets never appear in findings, alerts, agent outputs or exported bundles (byte-level search), and the redaction policy version is recorded.
- [ ] Mock, portable, Linux compile-only and live lab results recorded separately.
- [ ] Docs, contracts, threat model, traceability and changelog updated; owner review recorded.

## 12. Ordered implementation across subphases

1. 8A: contracts, scanner adapter interface, first adapters, findings, triage, suppressions, rules engine, alerts, review queue, action proposals.
2. 8B (session 1): case model and roles, correlation views, custody API and CLI.
3. 8B (session 2): forensic investigator agent with citation validator, investigation findings, report bundle, signing and offline verification.
4. 8B (session 3, lab): controlled incident reconstruction with tamper and gap tests; cleanup and export.
5. Gate review session.

## 13. Phase-wide failure handling

Scans are idempotent by `(target digest, scanner version, database snapshot)`; ingestion of findings deduplicates by fingerprint; rule evaluation is replayable from stored inputs with the rule version; alert creation is idempotent per `(rule version, group key, window)`; case operations use optimistic concurrency; exports are resumable and verified before release; any missing evidence prerequisite for a high-risk action fails closed.

## 14. Phase test strategy

Unit and property tests for parsers, fingerprints, severity normalization, rules and citation validation; integration tests with real scanner binaries against synthetic fixtures; adversarial tests (scanner output with injection text, malformed SARIF, oversized reports); authorization matrices for cases; redaction byte-level searches; offline verification of signed bundles including tamper cases; the lab incident scenario. Label mock, portable, compile-only and live lab results separately.

## 15. Reproducible commands (placeholders until tools exist)

```bash
pnpm check && uv run pytest -q && (cd services/shield && go test -race ./...)   # placeholders
forge shield scan --project <id> --kind dependency,secret,static,container       # placeholder
forge case create --from-alert <alert-id>                                         # placeholder
forge case report export <case-id> --approve-ref <approval-id>                    # placeholder
forge-verify report <bundle-path>                                                 # placeholder, offline verifier from 2C
```

## 16. CI, documentation and traceability

Each PR updates `docs/traceability/matrix.md` (SHD, INV, FOR, EVD IDs), `docs/security/threat-model.md`, ADRs (scanner selection and licensing; detection rule format; report signing and export format), `docs/api/`, `docs/planning/current.md`, `docs/planning/implementation-status.md`, `CHANGELOG.md` and `THIRD_PARTY_NOTICES.md` for every scanner and its license.

## 17. Definition of done (phase)

All section 11 items PASS with recorded commands and outputs, or are explicitly BLOCKED with owner acknowledgement where the blocker is outside the session's authority; no unresolved critical findings; status **Verified** only after the gate review rerun.

## 18. Review, rollback and known limitations

Subphases are revertible by approved revert PRs; findings and case tables are additive. Known limitations to state honestly: scanners have false positives and false negatives; detection rules cover only modelled behaviors; ForgeSensor coverage is limited to the hooks and architecture actually verified (ARM64 lab; x86-64 live unverified); a compromised kernel can suppress events; cloud audit correlation arrives in Phase 9B; Forge Web case UI arrives in Phase 11.

## 19. Open owner decisions (record in docs/planning/decisions.md)

Scanner selection and licenses (avoid copyleft or restricted-use rule sets without approval); default severity thresholds for review queues; report signing key custody for development versus production (KMS in Phase 9); case retention defaults and legal-hold policy; whether reports include a PDF rendering (adds dependencies) or Markdown, HTML and JSON only.

## 20. Git delivery

Branches such as `feat/forgeshield-scanning-findings`, `feat/investigation-cases-reports`, `test/lab-incident-reconstruction`, `docs/phase-8-gate-review`. Use the PR template. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. This authorization covers AgentForge development only. Stop at the phase boundary; Phase 9 needs a new owner instruction.

## 21. Completion and handoff report

Record `docs/planning/handoffs/<date>-phase-8-gate.md` and update `docs/planning/current.md`: gate checklist results with evidence paths, results by environment (mock, portable, compile-only, lab), lab commit SHA, kernel and toolchain, cleanup confirmation, PR URLs and merge SHAs, decisions and open owner items, known issues, recommended model and effort for Phase 9A, and the exact next-session instruction.

## 22. Session start instruction

Subphases start from their own files. For the gate review session, Daniel pastes:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/08-forgeshield-investigation.md completely. Execute only the Phase 8 exit-gate review: verify 8A and 8B are merged, rerun the gate checks (lab steps only with my authorization), record real evidence, fix only in-scope gate defects, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
