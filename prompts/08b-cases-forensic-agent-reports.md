# 8B: Cases, forensic agent and signed reports

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS (no SSH, probes, BPF hooks, simulated incidents or telemetry there, ever); the controlled incident runs only in the authorized isolated lab `agentforge-lab` with synthetic canary data and owner-authorized privileged steps; no real exfiltration, no external network targets, no persistence; no paid resources; no public deployment; no real secrets; no fabricated evidence, findings, test results, digests, metrics, CI results, merges or completion claims. Original evidence is never edited; tamper tests run only on designated test copies. Never claim legal admissibility or perfect attribution.

## 1. Header

| Field | Value |
|---|---|
| ID | 8B |
| Title | Cases, forensic agent, signed reports |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | 8, read [08-forgeshield-investigation.md](08-forgeshield-investigation.md) first |
| Prerequisites | 8A merged (alerts, queue, escalation hook); Phase 2 (2A envelope and signing, 2B ingestion, dev vault and custody, 2C provenance graph, timeline, offline verifier and sensor end to end); Phase 1 (ForgeSensor exec, file and network metadata, spool and transport, verified in the lab); 3B evidence API with case scope; 4D remote backend enrollment and sensor mapping (for the cross-layer lab scenario); 7A artifacts; 7B role registry (forensic investigator) |
| Estimated sessions | 3 to 4 (session 1: case model, scope, roles, custody API and CLI, correlation views; session 2: forensic agent, citation validator, report bundle, signing, offline verification; session 3: authorized lab reconstruction, tamper and gap tests, cleanup and export; session 4 if needed: false-positive and redaction suites, hardening) |
| Environment class | Local macOS (portable engine, services, agent); Linux compile-only CI; **authorized isolated Linux lab** for the controlled incident |
| Requirement areas | FR-INV-\*, NFR-INV-\*, FR-FOR-\*, FR-EVD-\*, FR-AGT-\* (forensic investigator), FR-SHD-\* (alert to case), SEC-\*, PRV-\* |

## 2. Objective and outcome

Deliver scoped investigations that a qualified human can trust and check. When 8B is done:

- Cases have a lifecycle, members with case roles, a versioned scope that is also the authorization boundary, legal hold and retention.
- Investigators see deterministic, reproducible timelines (partial order with clock uncertainty) and bounded provenance graphs that link source, commit, artifact, run, step, tool call, approval, process, file and network metadata, deployment and (later) cloud audit events, each relationship marked `observed`, `corroborated`, `inferred` or `unknown`, with supporting evidence IDs, method, version and confidence; time proximity alone is never attribution.
- A forensic investigator agent works read-only inside the case scope, cites evidence IDs for every claim, states hypotheses, confidence and competing explanations, lists gaps, and never edits evidence; a deterministic citation validator rejects unsupported output; humans approve findings.
- Report bundles are redacted, signed, exported only with approval by a different principal, recorded in custody and verifiable offline.
- Custody is visible and verifiable through API and CLI (Forge Web UI in Phase 11).
- A controlled synthetic incident in the isolated lab is reconstructed end to end with integrity verification, and controlled alteration and sequence gaps are detected; false-positive, gap, scoped-authorization and redaction behavior is tested.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A8["8A alerts and queue"] --> B["8B cases, agent, reports"]
  P2["2A-2C envelope, vault, custody, graph, verifier"] --> B
  P3["3B evidence API, case scope"] --> B
  P7["7A artifacts, 7B roles"] --> B
  P1["Phase 1 sensor (lab verified)"] --> L["8B lab incident"]
  P4D["4D enrolled lab backend, sensor mapping"] --> L
  B --> L
  L --> G{"Phase 8 exit gate"}
```

Verify before writing code (inspect, run existing checks, do not assume):

1. 8A merged; alert escalation hook and alert schema.
2. 2B custody record schema and which custody event types already exist; the dev vault's guarantees and location; 2A signing scheme, key IDs and dev key storage; 2C graph edge types, relationship statuses, timeline API and the offline verifier's commands and exit codes.
3. 3B case-scoped authorization: does a case entity already exist (possibly minimal)? Extend rather than duplicate.
4. Phase 1 and 2C lab evidence: sensor exec, file and network metadata adapters verified live in the lab at a recorded commit; spool format and transport; workload mapping from 4D. If any is not verified, the dependent reconstruction steps are **Blocked**; never substitute fabricated or simulated events labeled as live.
5. Lab state from the latest handoff: checkout location, existing build directory, whether a container runtime or cgroup workload mechanism is installed (installing packages needs owner approval).
6. The 7B forensic investigator manifest (`enabled: false`) and the evidence MCP tools from 5C (read-only, redacted).

## 4. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely (section 8 entirely, section 4 lab sections, section 5 forensic integration, section 7 evidence MCP, section 11 Phase 8 gate); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [08-forgeshield-investigation.md](08-forgeshield-investigation.md); [08a-security-scanning-findings.md](08a-security-scanning-findings.md); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0007](../docs/adr/ADR-0007-evidence-semantics-and-integrity.md); [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md); prompts [01d](01d-transport-spool-health.md), [02a](02a-evidence-envelope-integrity.md), [02b](02b-ingestion-vault-custody.md), [02c](02c-provenance-timeline-verifier.md), [04d](04d-remote-backends-switching-sensor-mapping.md), [05c](05c-build-database-evidence-connectors.md). References: NIST SP 800-86 and SP 800-201, W3C PROV-DM (links in CLAUDE.md section 14).

## 5. Recommended Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `fable` if it appears in your `/model` picker; otherwise `opus` |
| Effort | `high` for Fable; `xhigh` for Opus |
| Reason | Cross-layer correlation, uncertainty and citation guarantees are the hardest reasoning problems in the product and errors undermine investigator trust |
| Lower-cost alternative | `opus` at `high` for session 1 API and CLI work and for report bundle plumbing; the lab session (session 3) uses `opus` at `high` because it is careful, bounded execution rather than design |
| Escalation triggers | Any path where an agent could mutate evidence, cite an ID outside scope, or a tamper case passes verification: stop work, document, and review the design at the strongest available setting |
| Start | `claude --model fable --effort high` or `claude --model opus --effort xhigh`; inside a session `/model fable` (or `/model opus`) then `/effort high` (or `/effort xhigh`); confirm with `/effort status` |

`fable` requires Claude Code v2.1.321+, is never the default, must be selected explicitly and may bill to usage credits; `opus` requires v2.1.280+ (`claude update`). Do not assume plan entitlements. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md). The forensic agent's own runtime model is chosen through the 6A gateway and tenant policy; tests use the mock provider.

## 6. Environment and tooling matrix

| Step | Environment | Tooling |
|---|---|---|
| Case model, custody API, correlation views, report bundle | Local macOS | TypeScript services, C++ native engine from Phase 2 (CMake presets, portable build) |
| Forensic agent and citation validator | Local macOS, mock provider | Python per Phase 6 |
| Offline verifier extension | Local macOS (portable C++ or the verifier's existing language) | Must run without network or database |
| Sensor build and live capture | **Authorized isolated lab** via `ssh agentforge-lab`, exact pushed commit | Lab toolchain below; non-root builds; privileged loader only with owner authorization |
| Evidence transfer lab to Mac | SSH pull of spool exports with hash verification on both sides | No VM network configuration changes without owner approval |
| CI | Linux compile-only hosted runners | Portable tests, no lab |
| Coolify VPS | Never | Excluded |

### Authorized isolated Linux lab: baseline, workflow, budget and cleanup

Operational and validated per owner-provided transcripts (2026-12-06):

| Item | Observed baseline |
|---|---|
| Host | Apple M2 MacBook Pro, ARM64, 8 GiB unified RAM, macOS 26.5.1; Oracle VirtualBox |
| Guest | Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic` |
| Resources | 2 vCPU; 2048 MiB RAM configured (1.9 GiB reported, 1.6 GiB available at inventory); 30 GiB dynamically allocated disk (24 GB available at inventory); no swap |
| Access | Non-root user `officialjwise`; NAT host `127.0.0.1:2222` to guest TCP 22; macOS SSH alias `agentforge-lab`; public-key authentication with a passphrase-protected key that is never copied to the guest, repository or cloud |
| Toolchain | GCC/G++ 13.3.0; Clang/LLVM 18.1.3 with BPF, bpfel and bpfeb targets; CMake 3.28.3; Ninja 1.11.1; libbpf development package 1.3.0; bpftool 7.4.0 (reports its own libbpf 1.4); readable kernel BTF |
| Probed capabilities | BPF syscall and JIT; kprobe, tracepoint, raw tracepoint, tracing, perf_event, cgroup and LSM program types; hash, array and ringbuf maps; inode_storage unavailable; uprobe configuration enabled but attachment not proven; BPF syscalls restricted to privileged users (keep it that way); LSM program-type probing does not prove active BPF LSM enforcement |
| Snapshot | Powered-off baseline `AgentForge-Lab-Baseline-v1`, UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`; restore not yet exercised and never automatic; additional snapshots only with owner approval and sufficient disk |

**Owner-reported historical reference evidence (not repository test evidence):** `~/agentforge-lab-tests/ebpf-smoke/` contains an out-of-repo experiment (C eBPF program on `tracepoint/syscalls/sys_enter_getpid`, PID filter, ring buffer to a C++20/libbpf collector). It reported successful load, attach, live capture and `ALL SMOKE TESTS PASSED` twice: first run PID 2693, monotonic timestamp 1389410861991 ns; after shutdown, snapshot and restart, PID 981, timestamp 89864725320 ns. These are illustrative observations, not fixed assertions; the timestamps are not wall-clock UTC; independent detach and leak verification is outstanding. They do not show that the AgentForge sensor has been implemented or tested.

**Unverified (do not claim):** x86-64 live support, CO-RE relocation, active BPF LSM enforcement, nested virtualization (`/dev/kvm`, Firecracker), hooks beyond those verified in Phase 1, load and long-running tests, snapshot restore, full product integration, production readiness.

**Binding SSH workflow (local Claude Code only).** The Mac terminal is the control plane; all Linux commands run through SSH, not the VirtualBox console:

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

Rules: start the VM only if it is stopped, never blindly restart a running guest; if BatchMode fails because the key is locked or the VM is stopped, report the blocker and ask the owner, never bypass authentication or disable host-key checks; validate the hostname and the lab checkout at the exact pushed commit SHA before running work; use bounded SSH commands, propagate remote exit codes, record the exact command, commit SHA and sanitized output; compile as the non-root user with `cmake --build <build-dir> --parallel 1` (at most `--parallel 2` if measured memory permits); privileged steps need explicit scoped authorization and an owner-entered sudo password in an interactive terminal (`ssh -t`), never captured, never unrestricted passwordless sudo; elevate only the narrow loader or test command, with minimal capabilities (`CAP_BPF` and `CAP_PERFMON` where sufficient, justify anything broader); shut down only when approved and idle with `ssh -t agentforge-lab 'sudo poweroff'`, then confirm with `VBoxManage list runningvms` (a closed SSH connection is not proof of shutdown). Snapshot restore reverts guest disk changes and is never automatic. Cloud Claude Code and hosted CI cannot reach the lab.

**Resource budget:** one build job by default, at most two if measured; bounded scenario runtime (scenario at most 120 s, sensor session at most 300 s), bounded event buffers and spool size (for example 64 MiB), at most 5 synthetic workload processes; do not run the full platform stack, IDE build, Docker or Kubernetes clusters and live sensor tests concurrently on the 8 GiB Mac; increase guest RAM to 3072 MiB only with owner approval and measured host headroom; keep disk headroom for snapshots; never delete owner data automatically.

**Cleanup and export checklist (complete and record before ending the lab session):**

- [ ] Stop the scenario workload and any listener; verify no scenario processes remain.
- [ ] Stop the sensor; verify detach (owner-run privileged listing of BPF programs and links compared with the pre-test listing) and record the result.
- [ ] Remove canary files, temporary configs and temporary credentials.
- [ ] Export the spool and sanitized reports to the Mac; compute SHA-256 on both sides and record both; write a custody `transfer` record; keep raw telemetry out of Git.
- [ ] Record commit SHA, `uname -m`, `uname -r`, toolchain versions, BTF digest only if actually computed, workload configuration, event counts, drops, sequence gaps and limitations.
- [ ] Power off with owner approval when idle and verify VM state.
- [ ] No snapshot creation, restore or deletion without owner approval.

## 7. Scope and explicit exclusions

In scope: cases (lifecycle, members, case roles, scope revisions, legal hold, retention); case-scoped evidence access with custody records; correlation views (timeline with partial order and uncertainty, bounded graph, source/commit/artifact link chains, competing explanations); correlation methods as versioned deterministic code; forensic investigator agent (enabled), read-only tools, output schema and citation validator; investigation findings as derived artifacts with human review; report revisions and signed, redacted export bundles with approval and custody; offline report verification; custody API and CLI views; alert-to-case escalation; controlled lab incident reconstruction; tamper, gap, false-positive, scoped-authorization and redaction tests.

Excluded: CloudTrail and cloud audit ingestion (9B; source type shown as `not_connected`); Forge Web case UI (Phase 11); automated incident notifications to Slack or email (10B); response actions beyond 8A proposals; any statement of legal admissibility; PDF rendering unless the owner approves the dependency.

## 8. Architecture and module boundaries

```mermaid
flowchart TD
  AL["8A alert"] -->|"escalate"| CS["Case service (services/investigation)"]
  INV["Investigator (human)"] --> CS
  CS --> SC{"Case scope = authorization boundary"}
  SC --> EA["Evidence API (3B), redacted, read-only"]
  EA --> CU[("Custody records (2B)")]
  CS --> CO["Correlation views: timeline, graph, links (2C engine)"]
  CS --> AG["Forensic agent (agents/forensic-investigator), read-only tools"]
  AG --> CV{"Citation validator (deterministic)"}
  CV -->|"valid"| IF["Investigation findings (draft, 7A artifacts)"]
  CV -->|"invalid"| RJ["Rejected with reasons"]
  IF -->|"human review"| RP["Report revision"]
  RP --> EX{"Export approval (different principal)"}
  EX --> BU["Signed, redacted bundle"]
  BU --> VF["Offline verifier"]
  BU --> CU
```

- **Case service** (`services/investigation/`, TypeScript, or the module 3B created; extend, do not duplicate): cases, scope, members, transitions, findings review, reports, exports, custody views.
- **Correlation** (`native/provenance-engine/` and `native/forge-forensics/` from Phase 2, with any new correlation methods added there with tests): deterministic, works without an LLM, exposed through the case service.
- **Forensic agent** (`agents/forensic-investigator/`): role manifest enabled; tools call the case service only; no evidence mutation, deletion, export, scope change or approval tool exists.
- **Report signing** reuses the 2A signing library and key handling (development key in a protected ignored location; KMS in Phase 9). **Offline verifier** gains a `report` mode.
- **Lab scenario** (`tests/lab/incident-8b/`): scenario scripts, sensor configuration, canary setup and teardown, all synthetic.

## 9. Functional and nonfunctional requirements

| Key | Area | Requirement |
|---|---|---|
| 8B-F01 | FR-INV | Case lifecycle `open → investigating → pending_review → closed`, `closed → reopened → investigating`; invalid transitions return `CASE_INVALID_TRANSITION` |
| 8B-F02 | FR-INV | Case roles `case_lead`, `investigator`, `reviewer`, `viewer`, `export_approver`; membership changes by `case_lead` only, recorded |
| 8B-F03 | FR-INV | Versioned scope (projects, time window, resource selectors, evidence sources); expansion requires approval; scope is enforced on every evidence query |
| 8B-F04 | FR-FOR | Every case evidence query writes a custody `access` record (actor, time, reason, case, query, digest of the returned evidence ID list) |
| 8B-F05 | FR-FOR | Legal hold set and release with approval; holds block disposition; conflicts with deletion requests return `LEGAL_HOLD_CONFLICT` |
| 8B-F06 | FR-INV | Deterministic timeline with partial order: A precedes B only if same source and sequence order, or `A.time + A.uncertainty < B.time - B.uncertainty`; otherwise shown as unordered |
| 8B-F07 | FR-INV | Bounded graph queries (depth at most 6, at most 5,000 nodes, truncation flagged) and link chains from a process, commit or artifact back to run, step, tool call and approval |
| 8B-F08 | FR-INV | Every relationship shows status (`observed`, `corroborated`, `inferred`, `unknown`), supporting evidence IDs, method name and version, confidence; time proximity alone yields at most `inferred` with low confidence |
| 8B-F09 | FR-INV | Competing explanations and missing evidence displayed with the evidence for each |
| 8B-F10 | FR-AGT | Forensic agent with read-only, case-scoped tools and the `InvestigationFinding` output schema |
| 8B-F11 | FR-AGT | Citation validator rejects output that cites nonexistent, out-of-scope or unverified IDs, makes uncited claims, or states timestamps, PIDs, hashes or IDs that do not appear in cited records (`UNSUPPORTED_DETAIL`) |
| 8B-F12 | FR-INV | Findings are derived artifacts referencing original evidence hashes and the agent's role version, prompt hash and model invocation IDs; status `draft` until a human `reviewer` approves (SOD: the agent never approves) |
| 8B-F13 | FR-FOR | Report revisions and export bundles per section 10; export requires approval by an `export_approver` who is not the requester; redaction policy version recorded; bundle verified before release; custody `export` record |
| 8B-F14 | FR-FOR | Offline verifier `report` mode: signature, file hashes, evidence index, custody extract consistency; per-check PASS or FAIL; exit code 0 all pass, 1 verification failure, 2 usage or input error |
| 8B-F15 | FR-FOR | Custody views: per evidence item and per case, table and JSON output, chain verification command |
| 8B-F16 | FR-INV | Report limitations section always includes coverage gaps, redactions, unverified sources and the residual risk that a compromised host or kernel can falsify or suppress events |
| 8B-F17 | FR-CLI | `forge case create|list|show|transition|scope|members|timeline|graph|links|agent-run|findings|report|export|custody|hold` |

| Key | Area | Nonfunctional requirement (verifiable) |
|---|---|---|
| 8B-N01 | SEC | Scoped authorization matrix (non-member, viewer, investigator, reviewer, lead, export approver, agent, other tenant) passes 100% |
| 8B-N02 | NFR-INV | Citation validator rejects 100% of an adversarial set of at least 30 invalid outputs and accepts the valid set |
| 8B-N03 | NFR-FOR | Offline verifier detects 100% of at least 10 tamper variants (byte change, file removal, file addition, manifest edit, signature swap, wrong key, reordered evidence index, custody extract edit, truncated file, duplicated entry) |
| 8B-N04 | PRV | Zero bytes of the synthetic canary values in any exported bundle, agent output, case API response or log (byte-level search) |
| 8B-N05 | NFR-INV | Timeline and graph outputs are byte-identical across repeated runs on the same evidence set |
| 8B-N06 | NFR-INV | Local measurements recorded (targets): timeline for 100,000 evidence records within 10 s; export of a bundle with 10,000 cited evidence entries within 60 s |
| 8B-N07 | SEC | Agent has zero tools capable of mutation; a test enumerates the agent's tool list and fails on any write-class tool |

## 10. Contracts, domain models, serialization and versioning

```ts
interface Case {
  caseId: string; tenantId: string; title: string;
  status: "open" | "investigating" | "pending_review" | "closed" | "reopened";
  severity: "critical" | "high" | "medium" | "low";
  origin: { kind: "alert" | "finding" | "manual" | "automation"; refId?: string };
  scopeRevision: number; legalHold: boolean; retentionPolicyId: string;
  createdAt: string; closedAt?: string;
}
interface CaseScopeRevision {
  caseId: string; revision: number;
  projects: string[]; timeWindow: { start: string; end: string };
  selectors: { runIds?: string[]; workspaceIds?: string[]; repositories?: { repo: string; commits?: string[] }[];
               imageDigests?: string[]; deploymentIds?: string[]; workloadIds?: string[] };
  sources: ("harness" | "policy" | "git" | "ci" | "artifact" | "deployment" | "sensor" | "cloud_audit")[];
  approvedBy?: string; createdAt: string;
}
interface InvestigationFinding {
  kind: "observation_summary" | "hypothesis" | "gap" | "recommendation";
  statement: string;
  citedEvidenceIds: string[];
  relationships: { from: string; to: string; edge: "used" | "generated" | "associated" | "deployed_as"
                   | "observed_by" | "derived_from"; status: "observed" | "corroborated" | "inferred" | "unknown" }[];
  confidence: "low" | "medium" | "high"; confidenceRationale: string;
  competingExplanations: { statement: string; citedEvidenceIds: string[]; confidence: "low" | "medium" | "high" }[];
  gaps: string[]; limitations: string[];
}
```

Rules: `observation_summary` must cite at least one evidence ID whose relationship status is `observed` or `corroborated`; `hypothesis` must list competing explanations or state "none identified" with a rationale; `recommendation` cannot propose evidence changes. Correlation methods are versioned identifiers such as `join.trusted_run_ids.v1` (IDs propagated by AgentForge, corroborated when two independent sources agree), `join.workload_mapping.v1` (sensor cgroup to workspace via authenticated 4D mapping, observed), `join.git_sha.v1`, `join.artifact_digest.v1` and `heuristic.time_proximity.v1` (inferred, low confidence only).

**Report bundle layout:**

```text
report-<caseId>-r<revision>/
  manifest.json          # RFC 8785 JCS; files with sha256, size, mediaType; case, scope revision,
                         # report revision digest, generator name, version and commit SHA,
                         # signer key ID and algorithm, redaction policy version, approvals
  manifest.sig           # signature over SHA-256("agentforge:case-report-manifest:v1" || 0x00 || manifest bytes)
  report.md              # human-readable report
  timeline.json          # deterministic, redacted
  graph.json             # bounded subgraph, redacted
  evidence-index.json    # cited evidence IDs, content hashes, signature or batch references, verification results
  findings.json          # approved investigation findings only
  custody.json           # custody extract for cited evidence and this export
  redaction.json         # policy ID and version, rule categories, counts (never redacted values)
  tools.json             # engine, verifier, agent role version, prompt hash, model invocation IDs if used
  limitations.md         # gaps, unverified sources, uncertainty, compromised-host residual risk
```

Follow ADR-0007 for the exact domain-separation convention if it differs from the label above, and record the final label in the report-signing ADR. API under `/v1`: `POST /v1/cases`; `GET /v1/cases`; `GET /v1/cases/{caseId}`; `POST /v1/cases/{caseId}/transition`; `POST /v1/cases/{caseId}/scope-revisions`; `POST /v1/cases/{caseId}/members`; `GET /v1/cases/{caseId}/evidence`; `GET /v1/cases/{caseId}/timeline`; `GET /v1/cases/{caseId}/graph`; `GET /v1/cases/{caseId}/links/{entityRef}`; `POST /v1/cases/{caseId}/agent-runs`; `GET /v1/cases/{caseId}/findings`; `POST /v1/cases/{caseId}/findings/{findingId}/review`; `POST /v1/cases/{caseId}/reports`; `POST /v1/cases/{caseId}/reports/{reportId}/export-requests`; `POST /v1/export-requests/{requestId}/approve`; `GET /v1/export-requests/{requestId}/bundle`; `GET /v1/cases/{caseId}/custody`; `GET /v1/evidence/{evidenceId}/custody`; `POST /v1/cases/{caseId}/legal-hold`; `POST /v1/cases/{caseId}/legal-hold/release`. Error codes: `CASE_NOT_FOUND`, `CASE_SCOPE_VIOLATION`, `CASE_ROLE_REQUIRED`, `CASE_INVALID_TRANSITION`, `SCOPE_EXPANSION_REQUIRES_APPROVAL`, `CITATION_INVALID`, `CITATION_OUT_OF_SCOPE`, `UNSUPPORTED_DETAIL`, `EXPORT_REQUIRES_APPROVAL`, `EXPORT_APPROVER_CONFLICT`, `REPORT_VERIFICATION_FAILED`, `LEGAL_HOLD_CONFLICT`. Versioning: bundle `schemaVersion`; the verifier keeps verifying older bundle versions; correlation method versions never change behavior in place.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | Non-member or other tenant reads case evidence | Case scope and membership checked server-side; tenant from identity | Authorization matrix |
| Tampering | Agent or investigator alters evidence | No mutation tools; append-only storage from 2B; derived records only | Tool enumeration; DB grants |
| Tampering | Bundle altered after export | Signed manifest, file hashes, offline verifier | Tamper variants |
| Repudiation | Exporter denies an export | Custody `export` record with approval, bundle digest, destination | Custody chain test |
| Information disclosure | Secrets or personal data in reports | Redaction policy with version, canary search, minimization, approval before export | 8B-N04 |
| Information disclosure | Agent sends case data to an unapproved model provider | Tenant policy check in the 6A gateway; redacted metadata only | Policy denial test |
| Denial of service | Huge graph or timeline queries | Depth, node and time bounds; pagination | Bound tests |
| Elevation of privilege | Investigator expands scope silently | Scope revisions need approval and are audited | Expansion test |

Residual risk stated in every report: a fully compromised host or kernel can falsify or suppress events; hashes and signatures prove integrity after collection, not truthfulness or completeness at the source.

## 12. Evidence, audit and forensic impacts

New custody event usage: `case_association`, `access`, `derivative_creation` (findings, timelines, reports), `export`, `hold`, `release`, plus `transfer` for lab spool exports. Lab-captured evidence is labeled with its actual environment (lab, kernel, architecture, commit SHA) and separated from portable fixtures. Agent outputs are derived and never presented as observed facts.

## 13. Ordered implementation steps and target file layout

1. ADRs (next free numbers): "Case scope as authorization boundary and custody of case access" and "Investigation report bundle, signing and offline verification".
2. Contracts in `packages/contracts/src/investigation/`; migrations for cases, scope revisions, members, findings reviews, reports, export requests.
3. Case service: lifecycle, membership, scope enforcement, custody `access` records, legal hold; CLI commands.
4. Correlation views using the Phase 2 engine; add versioned correlation methods with unit tests; competing explanations and gap listing.
5. Alert-to-case escalation from 8A.
6. Forensic agent: enable the role, implement read-only tools, output schema, citation validator (in `agents/forensic-investigator/validator/`), evaluations with the mock provider.
7. Findings review flow; report revisions; bundle writer; signing; verification before release; custody `export`.
8. Offline verifier `report` mode with tamper tests.
9. Portable synthetic evidence sets in `tests/fixtures/investigation/` and full portable tests on macOS.
10. Lab scenario in `tests/lab/incident-8b/` and the lab session (section 15), then reconstruction on the Mac.
11. Docs: `docs/api/investigation.md`, `docs/operations/linux-validation.md` (scenario procedure), threat model, traceability, evidence write-up in `docs/evidence/phase-8/`.

## 14. Error handling, retry, idempotency, concurrency, performance and recovery

Case transitions and scope revisions use optimistic concurrency. Export requests are idempotent by `(reportRevisionDigest, redactionPolicyVersion, destination)`. Bundle generation writes to a staging directory, verifies, then atomically publishes; failures leave no partial bundle and record the failure. Agent runs follow 6B durability; a crashed agent run never leaves partially stored findings (findings are stored only after validation). Lab transfer verifies SHA-256 on both sides before ingestion; a mismatch aborts ingestion and is recorded. Large timelines stream with cursors. Verification failure on any cited evidence item marks it `integrity_failed` in the report rather than dropping it silently.

## 15. Test plan

Label every result: portable (macOS), mock provider, Linux compile-only (CI), live lab.

- **Unit:** lifecycle and scope rules; partial-order comparator (property tests with random uncertainty intervals: never orders overlapping intervals); correlation methods; citation validator (valid and adversarial sets); bundle manifest canonicalization; redaction functions.
- **Integration (portable):** authorization matrix; custody `access` records for every query; legal hold conflicts; alert-to-case; agent run on synthetic evidence with the mock provider producing validated findings; review and export with approver separation; offline verification and all tamper variants on test copies.
- **Lab scenario (live lab, owner-authorized privileged steps only):** at the exact pushed commit, run the Phase 1 sensor with scope limited to the scenario's workload; through the 4D enrolled lab backend, an AgentForge agent run executes an approved synthetic build step whose synthetic dependency install script reads a synthetic canary file (for example under a dedicated scenario directory) and attempts a TCP connection to a destination not on the workspace egress allowlist (blocked; no real external target); the canary value is also placed in the workspace environment to test terminal-output redaction. Export the spool to the Mac (hash both sides, custody `transfer`), ingest, let 8A rules raise alerts, escalate to a case, reconstruct the chain approval → tool call → process tree → file metadata → blocked connection attempt → commit that introduced the dependency, with statuses and evidence IDs, and show competing explanations. If 4D is not verified, run the sensor-only part, label the reconstruction partial and record the cross-layer step as **Blocked**.
- **Tamper and gap:** on a designated test copy of the vault, alter one evidence record and remove a sequence range from a spool copy; the verifier and timeline report the alteration and the gap with sequence numbers. Never touch the original evidence.
- **False positive and coverage gap:** a benign workload triggers the egress rule because of a deliberately incomplete allowlist; triage as false positive, suppress with expiry and approval, close the case as benign; stop the sensor for a bounded window during a second run and confirm the timeline and report show the gap.
- **Redaction:** byte search for canary values across bundles, agent outputs, API responses and logs.
- **Fixtures:** synthetic only; scenario scripts reviewed before running in the lab.

## 16. Reproducible commands

Placeholders until created; verify the lab checkout path and binary names from earlier handoffs.

```bash
# Portable (macOS)
pnpm check && uv run pytest agents/forensic-investigator -q
cmake --preset dev && cmake --build --preset dev && ctest --preset dev     # preset names per Phase 0B
forge case create --from-alert <alert-id>                                   # placeholder
forge case timeline <case-id> --format json                                 # placeholder
forge case agent-run <case-id> --provider mock                              # placeholder
forge case export <case-id> --report <report-id>                            # placeholder; approval required
forge-verify report build/exports/report-<case-id>-r1/                       # placeholder; expect exit 0
# Lab (exact commit, bounded)
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; free -h; df -h /'
ssh agentforge-lab 'cd <lab-checkout> && git fetch origin && git checkout --detach <commit-sha> && git rev-parse HEAD'
ssh agentforge-lab 'cd <lab-checkout> && cmake --build <lab-build-dir> --parallel 1'
ssh -t agentforge-lab 'cd <lab-checkout> && sudo <sensor-loader> --config tests/lab/incident-8b/sensor.yaml --max-runtime 300'   # owner-entered sudo
ssh agentforge-lab 'cd <lab-checkout> && tests/lab/incident-8b/run-scenario.sh --timeout 120'
ssh agentforge-lab 'sha256sum <spool-path>'
ssh agentforge-lab 'cat <spool-path>' > build/lab-exports/incident-8b.spool && shasum -a 256 build/lab-exports/incident-8b.spool
```

## 17. CI, documentation and traceability updates

CI: portable tests, citation validator suites, verifier tamper suite, authorization matrix, redaction search on fixtures; no lab steps in CI. Docs: two ADRs; `docs/api/investigation.md`; threat model (case scope, agent restrictions, report export); `docs/operations/linux-validation.md` scenario section; `docs/evidence/phase-8/` with labeled lab and portable results; `docs/traceability/matrix.md` (INV, FOR, EVD, AGT IDs); `docs/planning/current.md`; `docs/planning/implementation-status.md`; `CHANGELOG.md`.

## 18. Acceptance criteria and definition of done

- [ ] Case lifecycle, roles, scope, custody access records and legal hold implemented and tested.
- [ ] Deterministic timeline and graph with relationship statuses, evidence IDs, methods and confidence; competing explanations and gaps shown.
- [ ] Forensic agent produces only validated, cited findings; zero mutation tools; humans approve findings.
- [ ] Signed, redacted report bundle exported with approver separation and verified offline; all tamper variants detected.
- [ ] Lab incident reconstructed at an exact commit with supporting evidence, uncertainty and integrity verification (or precisely labeled partial with the blocked part recorded); cleanup checklist completed.
- [ ] Controlled alteration and sequence gap detected; false-positive and coverage-gap handling demonstrated.
- [ ] Authorization matrix and redaction search pass.
- [ ] Results labeled by environment; docs, ADRs and traceability updated; CI green on the PR head.

## 19. Review, rollback and known limitations

Review focus: scope enforcement on every evidence path, validator strictness, bundle canonicalization and signature domain, lab scenario safety. Rollback: revert PRs; case tables are additive; disabling the forensic agent role is the fast mitigation. Known limitations: correlation quality depends on sensor coverage (ARM64 lab only; x86-64 live unverified), workload mapping and ID propagation; cloud audit sources arrive in 9B; agent summaries can still be incomplete even when every citation is valid; reports support qualified human review and documented custody, not legal admissibility.

## 20. Git delivery

Branches `feat/investigation-cases-custody`, `feat/forensic-agent-reports`, `test/lab-incident-reconstruction`. Use the PR template with evidence paths and environment labels. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Stop after 8B; the gate review uses [08-forgeshield-investigation.md](08-forgeshield-investigation.md).

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-8b.md` and update `docs/planning/current.md`: files changed, ADRs, requirement IDs, results by environment (portable, mock, compile-only, lab), lab commit SHA, kernel, architecture and toolchain, event counts, drops and gaps, spool hashes on both sides, cleanup checklist outcome, tamper and redaction results, PR URLs and merge SHAs, open owner decisions (report signing keys, retention and legal-hold defaults, PDF output), known issues, recommended model and effort for the Phase 8 gate review, and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/08-forgeshield-investigation.md and prompts/08b-cases-forensic-agent-reports.md completely. Execute only 8B (cases, forensic agent, signed reports, custody API and the controlled lab incident reconstruction, with privileged lab steps only after my authorization), validate and label results by environment, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
