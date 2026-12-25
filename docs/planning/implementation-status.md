# Implementation status

| Field | Value |
|---|---|
| Last updated | 2026-12-24 (section 1H for Phase 3C; in section 1G the number of roles and actions and the state of the Google and GitHub test corrected. Earlier, 2026-12-22: sections 1F and 1G for Phases 3A and 3B, the product modules in section 2, and a note on the merge of Phase 1D. Earlier, 2026-12-17: Phase 1D boundary: decisions implemented on the branch, final candidate `f26a472` checked in CI and the lab, PR #17 not merged. Earlier, 2026-12-08: planning amendment for platform administration and managed cloud execution recorded as Planned rows only, DEC-PAM-01 to DEC-PAM-44, [PR #14](https://github.com/officialjwise/AgentForge/pull/14) merged as `aa60b71`; Phase 1C: file and TCP metadata accepted as Verified within the lab scope, DEC-1C-30; [PR #11](https://github.com/officialjwise/AgentForge/pull/11); Phase 1B lab-verified, [PR #9](https://github.com/officialjwise/AgentForge/pull/9)) |
| Status vocabulary | Planned, In progress, Implemented, Verified, Blocked ([SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md#91-update-planning-and-project-records)) |
| Related | [current.md](current.md), [roadmap.md](roadmap.md), [traceability matrix](../traceability/matrix.md) |

"Implemented" means code is merged but the phase gate is not yet fully verified. "Verified" needs real evidence for every acceptance criterion, including owner review where the gate requires it. A module with no code is Planned, however complete its prompt or design is.

## 1. Delivered in Phase 0A

Everything in this table merged into `main` through [PR #1](https://github.com/officialjwise/AgentForge/pull/1) (merge commit `8f61f43`) and [PR #2](https://github.com/officialjwise/AgentForge/pull/2) (`fed0522`, 2026-12-07), so it is Implemented. The website job now passes on hosted CI; the rows become Verified after the owner design review and per-row evidence on the merged revision. Daniel reports that the website is deployed on Vercel from a separate repository (REC-0B-10).

| Area | Location | Status | Evidence | Notes |
|---|---|---|---|---|
| Monorepo foundation (pnpm workspaces, Node 22, Prettier, EditorConfig, ignore rules) | repository root | Implemented | [ADR-0003](../adr/ADR-0003-monorepo-and-package-management.md) | Native, Python and Go toolchains arrive in their phases |
| CI: website and tokens job, secret pattern scan | `.github/workflows/ci.yml` | Implemented | Hosted CI runs since the repository transfer (ADR-0013): the website job and the secret scan passed on the exact heads of PR #3, PR #4 and PR #5 and on `main` at `7afebdb` and `b6206a2`. The organization billing block (REC-0B-12) is history | Actions pinned by commit SHA since Phase 0B; the secret scan stays pattern based until the owner chooses a scanner (AR-0B-01 in the [threat model](../security/threat-model.md)) |
| Design tokens and brand mark | `packages/ui` | Implemented | Vitest token and contrast tests ([evidence](../evidence/phase-0a/README.md)) | Brand is provisional until Daniel approves it |
| Public website | `apps/website` | Implemented, awaiting owner design review | [evidence](../evidence/phase-0a/README.md) | Concept previews use local state only; no backend |
| Website visual enhancement pass (device showcase, Forge IDE story, agent orbit, design studio, pipeline terminal, ForgeSensor and ForgeForensics previews, 16-group footer) | `apps/website/src/components/demos/`, `layout/` | Implemented | [evidence](../evidence/phase-0a/README.md), [screenshots](../evidence/phase-0a/screenshots/) | All data synthetic and labeled |
| Product film (Film V2) and homepage film section, back-ported from `officialjwise/AgentForge-Web` `b89f042` | `apps/explainer` (Remotion source, audio and narration scripts), `apps/website/src/components/film/`, `apps/website/public/media/explainer/` | Implemented: [PR #7](https://github.com/officialjwise/AgentForge/pull/7) merged as `2996eb0` after CI passed 13 of 13 jobs on `6eb57c4`; Film V2 owner-approved (DEC-WEB-04) | [Back-port handoff](handoffs/2026-12-07-website-film-v2-backport.md) | Film V2 is already live on Vercel from the mirror. Rendering is a local manual step; the masters stay outside Git. Not re-rendered by the back-port |
| Engineering documentation | `docs/` | Implemented (drafts where marked) | This folder | SRS and ADRs record what is decided; open items are marked |
| Phase and subphase prompts | `prompts/` | Implemented | [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md) | Prompts describe planned work; they are not evidence of it |

## 1A. Delivered in Phase 0B

Everything in this table merged into `main` through [PR #3](https://github.com/officialjwise/AgentForge/pull/3) (merge commit `7afebdb`, 2026-12-07) after all 11 CI jobs passed on its exact head `1e86e2b` (run 47893384926), so it is **Implemented**. Commands, commits and exit codes: [Phase 0B evidence](../evidence/phase-0b/README.md); hosted runs: [migration handoff](handoffs/2026-12-07-repository-migration-reconciliation.md).

| Area | Location | Status | Evidence | Notes |
|---|---|---|---|---|
| Sensor process event contract v1 (draft), fixtures, expectations, contract tests | `packages/contracts` | Implemented (Phase 0B) | 78 of 78 tests on the Mac | Shared with the C++ fixture loader |
| Contract drift check with a frozen v1.0 snapshot | `packages/contracts/test/contract-compat.test.ts` | Implemented (Phase 0B) | Mutation runs: incompatible change, unreleased change and edited snapshot all fail; annotation-only passes | NFR-EVD-001 |
| Native build foundation (CMake presets, vcpkg baseline, format and lint configuration, VS Code files) | root, `cmake/`, `.vscode/` | Implemented (Phase 0B) | Mac `dev` and `release` PASS; lab `ci-linux` (GCC, Clang), `linux-integration`, `asan`, `tsan` PASS | Mac sanitizers BLOCKED (REC-0B-08) |
| ForgeSensor portable core (event types, `EventSource`, fixture loader, `MockEventSource`) | `native/forge-sensor` | Implemented (Phase 0B) | 31 of 31 tests on the Mac and in the lab | No kernel code; the Linux adapter is Phase 1B |
| Environment check script and tests | `scripts/verify-ebpf-env.sh`, `scripts/tests/` | Implemented (Phase 0B) | 181 checks on the Mac, 180 in the lab (shellcheck skipped there) | `--generate-vmlinux` not run in the lab |
| Dependency license check | `scripts/check-licenses.mjs`, `scripts/license-policy.json` | Implemented (Phase 0B) | 10 of 10 tests; at `b73bbd5`: 405 npm packages checked, 400 allowed, 5 under approved exceptions (exit 0); 4 native ports allowed | Daniel approved the three exceptions on 2026-12-07 (DEC-0B-14); libvips needs an LGPL review before any artifact containing it is distributed |
| CI jobs for licenses, native format, lint, Linux builds, sanitizers, integration compile and the script; manual `native-macos` | `.github/workflows/` | Implemented | All jobs passed on hosted CI after two CI fixes (REC-MIG-01, REC-MIG-02); `native-macos` (manual) not run | Every action pinned by commit SHA |
| SRS 0.2, ADR-0006 to ADR-0009 records, threat model 0.2, traceability, operations and development guides, notices | `docs/`, root | Implemented (Phase 0B) | This folder | ADRs stay Proposed until Daniel confirms them |

## 1B. Delivered in Phase 1A

Everything in this table merged into `main` through [PR #5](https://github.com/officialjwise/AgentForge/pull/5) (merge commit `844ccf4`, 2026-12-07) after all 13 CI jobs passed on its exact head `f1bba3e` (run 47897259361), so it is **Implemented**. The [Phase 1A evidence record](../evidence/phase-1a/README.md) has every local and lab command, commit and exit code.

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| Wire layout v1 and bounds-checked, allocation-free parser | `native/forge-sensor/include/agentforge/sensor/wire/`, `src/wire_parser.cpp` | Implemented (Phase 1A) | Unit tests for all 14 rejection codes; C layout compile check; fuzz harness 60 s in the lab, 0 crashes | FR-SEN-015 |
| Six interfaces, normalizer, clocks, resolver, sequencer and tracker, bounded queue, sinks, pipeline, health, configuration | `native/forge-sensor/include`, `src` | Implemented (Phase 1A) | 164 of 164 tests on the Mac; lab at `0cf91a5`: `ci-linux` (GCC, Clang), `linux-integration`, `asan` 164 of 164, `tsan` 163 of 163, 0 warnings and 0 sanitizer reports | FR-SEN-002 to FR-SEN-004, FR-SEN-016 to FR-SEN-021, FR-SEN-023 |
| Mock source library with fault plan | `native/forge-sensor/mock` | Implemented (Phase 1A) | Mock source and pipeline tests | Replaces the 0B mock (DEC-1A-01); never linked by production targets |
| Contracts: process event 1.1, health 1.0, golden stream and health fixture | `packages/contracts` | Implemented (Phase 1A) | 90 of 90 contract tests on the Mac | Released snapshots pinned by hash |
| Fuzz harnesses, generated corpus, benchmarks, portability check | `native/forge-sensor/fuzz`, `bench`, `scripts/check-native-portability.sh` | Implemented (Phase 1A) | Corpus replay on every platform; benchmark tables in the evidence | Benchmarks are portable microbenchmarks, not sensor claims |
| CI jobs `native-fuzz-smoke`, `native-bench-build`, portability step | `.github/workflows/ci.yml` | Implemented | Passed on PR #5 head `f1bba3e` (run 47897259361) | Workflow pinned by commit SHA |
| SRS 0.4, ADR-0006 and ADR-0007 records, threat model 0.3, API conventions 4.8, module map, traceability, development guide | `docs/`, root | Implemented (Phase 1A) | This folder | |

## 1C. Delivered in Phase 1B

Everything in this table merged into `main` through [PR #9](https://github.com/officialjwise/AgentForge/pull/9) (merge commit `b12f764`, 2026-12-08) after all 13 CI jobs passed on its exact head `9834f6f` (run 47996836077), so it is **Implemented**. It becomes Verified after Daniel's 1B gate review. The live results hold for `agentforge-lab` only (Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`). Commands, commits, counters and exit codes: [Phase 1B evidence](../evidence/phase-1b/README.md).

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| BPF programs on `tp_btf/sched_process_exec` and `tp_btf/sched_process_exit` (CO-RE, ring buffer, cgroup allowlist, per-CPU counters and `kernel_seq`) and the test-only attach probe | `native/forge-sensor/ebpf/` | Implemented (Phase 1B, lab-verified) | Six automated lab runs at `8e0857a` PASS; owner demonstration at `070ffd5` PASS; CI x86-64 compile-only PASS | The kernel never reads the exec filename, argv or environment (DEC-1B-06). Provisional `Dual BSD/GPL` (DEC-1B-02, OD-06) |
| `LibbpfProcessSource` (fail closed on required hooks, hook reports, kernel and delivery loss accounting, RAII detach), `LinuxClock`, capability reading | `native/forge-sensor/linux/` | Implemented (Phase 1B, lab-verified) | 193 of 193 tests in the lab (GCC 13, Clang 18, ASan and UBSan) and in CI x86-64; live runs | Loader needs exactly CAP_BPF and CAP_PERFMON (ADR-0014) |
| Lab tool `forge_sensor_smoke`, checker `forge_sensor_lab_check`, harness, workloads and expectations, feature probe | `native/forge-sensor/linux/tools/`, `native/forge-sensor/tools/`, `native/forge-sensor/tests/lab/`, `scripts/lab/` | Implemented (Phase 1B) | Harness PASS in all six modes; probe exit 0 at `070ffd5`; probe classification tests 10 of 10 | Every script refuses another host and root and prints each `sudo` command first |
| Contracts: capability report 1.0, health 1.1 (`kernel_counters`) | `packages/contracts` | Implemented (Phase 1B) | 97 of 97 contract tests on the Mac | Released snapshots pinned by hash |
| CI job `native-ebpf-compile` (x86-64, compile-only, non-privileged) | `.github/workflows/ci.yml` | Implemented (Phase 1B) | Passed on `8e0857a` (run 47956437865, 13 of 13 jobs) | Replaces the 0B integration compile job (DEC-1B-12) |
| ADR-0014, threat model 0.5 section 10B, notices, operations and development guides, evidence | `docs/`, root | Implemented (Phase 1B) | This folder | ADR-0014 Proposed |

## 1D. Delivered in Phase 1C

Everything in this table merged into `main` through [PR #11](https://github.com/officialjwise/AgentForge/pull/11) (merge commit `eb0289d`, 2026-12-08) after all 13 CI jobs passed on its exact head `d9e6deb` (run 48044654049). Daniel accepted it on 2026-12-08 (DEC-1C-30), so it is **Verified within the demonstrated scope**; the limitations listed in the Notes column stay open. The live results hold for `agentforge-lab` only (Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`). Commands, commits, counters and exit codes: [Phase 1C evidence](../evidence/phase-1c/README.md).

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| BPF programs `af_file.bpf.c` (`tp_btf/sys_enter`, `tp_btf/sys_exit`: open, unlink, rename family) and `af_net.bpf.c` (`tp_btf/inet_sock_set_state`, socket-map attribution), sharing ring buffer, allowlist and sequence with the process object | `native/forge-sensor/ebpf/` | Verified (Phase 1C, lab scope) | Five automated lab runs and the owner demonstration at `d85dfbe` PASS; CI x86-64 compile-only PASS | Requested paths, never resolved; no content, payload, argv or environment. Provisional `Dual BSD/GPL` (OD-06). Bursts overrun the default ring buffer, every loss counted (DC-SEN-023) |
| Hook groups, file open mode, per-group counters and reconciliation, coverage report, path redaction policy, file and network normalization | `native/forge-sensor/src/`, `include/`, `linux/` | Verified (Phase 1C, lab scope) | 313 of 313 on the Mac, 332 of 332 in the lab (GCC 13, Clang 18, ASan and UBSan) | Loader still needs exactly CAP_BPF and CAP_PERFMON (ADR-0014, ADR-0015) |
| Lab workload, checker modes `file-net` and `file-net-overflow`, harness (also `file-net-timing`), raw capture, demonstration script | `native/forge-sensor/linux/tools/`, `native/forge-sensor/tools/`, `native/forge-sensor/tests/lab/` | Verified (Phase 1C) | Harness PASS in every mode | Scripts refuse another host and root and print each `sudo` command first |
| Captured live records as parser regression fixtures | `native/forge-sensor/tests/data/live-kernel/`, `tests/unit/live_kernel_records_test.cpp` | Verified (Phase 1C) | 5 of 5 on the Mac and in all three lab trees; byte-exact re-encoding | Synthetic paths only (DEC-1C-06) |
| Contracts: file event 1.0, network event 1.0, redaction policy 1.0, capability report 1.1, health 1.2, configuration 1.1 | `packages/contracts` | Verified (Phase 1C) | 128 of 128 contract tests on the Mac | Released snapshots pinned by hash |
| ADR-0015, SRS 0.6 and 0.7, threat model 0.6 to 0.8, deferred capabilities register 0.4, Phase 1E prompt, evidence | `docs/`, `prompts/`, root | Verified (Phase 1C) | This folder | ADR-0015 Accepted (DEC-1C-25) |

## 1E. Phase 1D before its merge

> Phase 1D was merged into `main` through [PR #17](https://github.com/officialjwise/AgentForge/pull/17) (`ca951cc`, 2026-12-20), so it is **Implemented**. It is not formally accepted. The text and table below were written before the merge; what counts now is in [current.md, section 0](current.md#0-state-on-main-2026-12-22).

On branch `feat/forgesensor-transport-spool` ([PR #17](https://github.com/officialjwise/AgentForge/pull/17), draft); nothing here is merged. Checks on the final code candidate: 808 portable tests on the Mac (code of `515b078`); 13 of 13 CI jobs at `f26a472` (run 50106688299: Linux x86-64 with GCC 13 and Clang 18, ASan and UBSan, TSan, 60 s fuzz smoke); non-root lab checks at `f26a472`: 830/830 tests, ASan 830/830, TSan 818/818, fuzz replay 820/820, clean campaigns ([evidence](../evidence/phase-1d/README.md) section 8; [readiness report](phase-1d-readiness.md)). No live run with delivery yet.

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| Workload registry and `CgroupWorkloadResolver` (cgroup ID or path, resolution method, confidence) | `native/forge-sensor/src/workload_resolver.cpp`, `linux/src/cgroup_paths.cpp` | In progress (Phase 1D) | `workload_resolver_test.cpp`, `config_test.cpp`, `cgroup_paths_test.cpp` (Linux) | Live lab run pending |
| Lifecycle events, heartbeats, health 1.3, binary digest | `native/forge-sensor/src/`, `include/` | In progress (Phase 1D) | Pipeline, lifecycle and health tests; contract tests | |
| Transport library: framing, protocol v1, batcher, backoff, stream tracker | `native/forge-sensor/transport/` | In progress (Phase 1D) | `forge_sensor_transport_tests`; `fuzz_frame_decoder`, `fuzz_protocol_message` | Protocol: `packages/contracts/transport/sensor-transport-v1.md` |
| Encrypted durable spool | `native/forge-sensor/spool/` | In progress (Phase 1D) | `forge_sensor_spool_tests`; `fuzz_spool_segment`; spool review | Segment format 2.0 (stream nonce); loss ledger (P-1) and quarantine bound (P-2) approved and implemented (DEC-1D-18); terminal reserve (DC-SEN-036); P-3 measured later (DEC-1D-19) |
| TLS 1.3 with mutual authentication; `forge-dev-pki` | `native/forge-sensor/tls/` | In progress (Phase 1D) | `forge_sensor_tls_tests` | No revocation (DC-SEN-030) |
| Sender | `native/forge-sensor/sender/` | In progress (Phase 1D) | `forge_sensor_sender_tests` | No ACK timeout (DC-SEN-028) |
| Development receiver and `forge-sensor-test-receiver` | `native/forge-sensor/receiver/` | In progress (Phase 1D) | `forge_sensor_receiver_tests` | Loopback test tool, not an ingestion endpoint |
| Delivery output (configuration 1.3) | `native/forge-sensor/delivery/` | In progress (Phase 1D) | `forge_sensor_delivery_tests` | Opt-in; no default changes |
| Collector composition, `forge-sensor-mock-collector`, crash test | `native/forge-sensor/collector/` | In progress (Phase 1D) | `forge_sensor_collector_tests`, `forge_sensor_loopback_tests`, `forge_sensor_collector_crash_test` | Crash window DC-SEN-035; stream nonce (DC-SEN-034) and stop drain (DC-SEN-036) implemented, DEC-1D-16 and DEC-1D-17 |
| Loader delivery mode (`--delivery-config`) | `native/forge-sensor/linux/tools/forge_sensor_smoke.cpp` | In progress (Phase 1D) | Compiled in CI (x86-64) and syntax-checked with GCC 13 in the lab | Not yet run |
| Lab harness delivery runs (`--delivery`, `--receiver-outage`, `--spool-full`), `delivery-lib.sh`, `forge-sensor-receiver-export`, the checker's delivery checks | `native/forge-sensor/tests/lab/`, `receiver/tools/`, `tools/` | In progress (Phase 1D) | `forge_sensor_lab_delivery_lib_test` (scenarios A to G, the mock collector in the loader's place), `lab_check_test.cpp`, `lab_check_file_net_test.cpp`, shellcheck in CI | Not yet run in the lab; runbook in `linux-validation.md` section 11.9; DC-SEN-036 |
| Capacity harness and sweeps (DC-SEN-023) | `native/forge-sensor/tests/lab/` | In progress (Phase 1D) | `capacity-lib.test.sh` in CI; sweeps at `422ac47` and `60fb75a` recorded | The post-integration capacity test is still to run |
| Live delivery runs of linux-validation.md 11.9 at `a5898c1` | `docs/evidence/phase-1d/` sections 10 and 11 | In progress (Phase 1D) | Run 1 `smoke --delivery` PASS, accepted by the owner within its scope (DEC-1D-25); run 2 `signal --delivery` PASS; runs 3 to 6 not run. The harness's session-end and signal-mode gaps are open until its correction (DEC-1D-26) |
| Phase 1D-P, performance engineering and capacity optimization | [plan](phase-1d-p-plan.md) | **Planned** (approved workstream, DEC-1D-27; not started) | No implementation; begins after the Phase 1D merge and the baseline Phase 1 gate review under its own approval |
| Contracts: transport v1.0, lifecycle event 1.0, workload registry 1.0, health 1.3, process event 1.2, file and network event 1.1 | `packages/contracts` | In progress (Phase 1D) | Contract tests and drift check | Released snapshots pinned by hash |

## 1F. Delivered in Phase 3A

Merged into `main` through [PR #18](https://github.com/officialjwise/AgentForge/pull/18) (`6760995`, 2026-12-22) and the start-up fix [PR #19](https://github.com/officialjwise/AgentForge/pull/19) (`06e379d`), so it is **Implemented**. It is not formally accepted. Measurements and commands: [Phase 3A evidence](../evidence/phase-3a/README.md). Paths are relative to `services/api-gateway` where they start with `src` or `migrations`.

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| HTTP boundary: typed errors, request IDs, trace context, pages, repeated requests, health checks | `src/common`, `src/health` | Implemented (Phase 3A) | Unit and integration tests, load measurement | |
| Database: migrations, row-level security for each tenant, one database role per process | `migrations/0001` to `0003`, `infrastructure/docker/roles.sql` | Implemented (Phase 3A) | Integration tests against PostgreSQL 17 | Upgrades and restoring a backup are tested since 3B |
| Events: outbox, relay, inbox, NATS JetStream | `src/outbox`, `src/messaging` | Implemented (Phase 3A) | Relay killed during 1,000 events: none missing, none twice. Database and stream stopped and started again | Delivery is at least once: a consumer has to recognize repeats |
| Contracts: OpenAPI, error codes, event envelope, generated client | `packages/contracts`, `packages/sdk-typescript` | Implemented (Phase 3A) | CI compares them with the code and with `main` | The packages stay private (ADR-0029) |

## 1G. Delivered in Phase 3B

Merged into `main` through [PR #30](https://github.com/officialjwise/AgentForge/pull/30), so it is **Implemented** where the table says so. It is not formally accepted. Results, and what was not checked: [Phase 3B evidence](../evidence/phase-3b/README.md). To try it: [Local development](../setup/local-development.md). Paths starting with `src` or `migrations` are relative to `services/api-gateway`.

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| Sign-in, sessions and account through Keycloak, with second factors, passkeys and a sign-in for command-line programs | `src/identity`, `src/modules/identity` | Implemented (Phase 3B) | Tests with a simulated provider and with Keycloak 26.8.4 | Google and GitHub are tested with simulated providers. The test with real accounts is in verification: [some steps passed, others not run](../evidence/phase-3b/README.md#trying-google-and-github-for-real) |
| Organizations, people, teams, projects, environments, invitations, service identities | `src/modules/tenancy`, `src/modules/service-identity` | Implemented (Phase 3B) | Integration tests | |
| One permission matrix for 14 roles and 42 actions, decided on the server | `packages/contracts/authz`, `src/authz` | Implemented (Phase 3B) | Every role, action and condition against a second table written by hand; every operation tried from another organization | Phase 3C added two actions, for support access |
| Settings, plan limits and use, audit trail that shows changes to it | `src/modules/settings`, `src/modules/entitlements`, `src/modules/audit` | Implemented (Phase 3B) | Integration tests | One development plan without a price. Subscriptions belong to Phase 14C |
| Cases, access to evidence with a record of every attempt, exports that a second person approves | `src/modules/evidence` | In progress (Phase 3B) | Tests with a synthetic store | No vault is connected: every read of evidence says that the store is unavailable. Needs 2B, then 2C |
| Emails: 36 messages in one design, 22 of them sent | `packages/email`, `src/mail` | Implemented (Phase 3B) | Rendering, delivery and clean-up tests with a local mail catcher | Never sent to a real mailbox. The other 14 were designed only; Phase 3C sends ten of them |
| Local identity provider with our pages, for customers and staff | `infrastructure/identity` | Implemented (Phase 3B), development only | Sign-in journeys; a restart and a new container keep everything | The production provider is open (OD-10) |
| Setup, settings check, tests and example data with one command each | `infrastructure/environment` | Implemented (Phase 3B) | A fresh clone set up and tested on the Mac | |
| CI: job `identity`; more suites in job `control-plane` | `.github/workflows/ci.yml` | Implemented (Phase 3B) | See the evidence page | 17 jobs in all |

## 1H. Delivered in Phase 3C

Merged into `main` through [PR #45](https://github.com/officialjwise/AgentForge/pull/45) (`8bb78c7`, 2026-12-23), with corrections in [PR #48](https://github.com/officialjwise/AgentForge/pull/48) (`67097ab`), so it is **Implemented**. [A security review](../evidence/phase-3c/README.md#the-security-review) on 2026-12-24 led to more of them, in [PR #62](https://github.com/officialjwise/AgentForge/pull/62) (`ee6e42d`). On 2026-12-25 the owner accepted it for development only. That covers neither staging nor production. Of its 28 requirements, 25 are Implemented and three are In progress ([traceability matrix](../traceability/matrix.md)). It is an API without a console. It was tested on development machines, with synthetic staff and software passkeys. Results, and what was not checked: [Phase 3C evidence](../evidence/phase-3c/README.md). To try it: [the administration API](../setup/local-development.md#the-administration-api). Paths follow the same rule as in section 1G.

| Item | Location | Status | Verification | Notes |
|---|---|---|---|---|
| A separate administration API with its own staff realm, sign-in with passkeys, sessions, secrets, contract and database role | `src/admin`, `src/admin/session`, `packages/contracts/openapi/administration.v1.json`, `packages/sdk-administration` | Implemented (Phase 3C) | Each API refuses the other's credentials at every guarded operation. A test names what the administration may see of the customers' tables | How staff reach it over a network is open (OD-20) |
| Nine staff roles, and one matrix that decides every request | `src/admin/authz`, `src/admin/staff`, `packages/contracts/authz/platform-matrix.v1.json` | Implemented (Phase 3C) | Every role, action and condition against the approved matrix, in the code and over HTTP | |
| Approvals in four classes, and deciding alone with a waiting period and a later review | `src/admin/approvals`, `src/admin/governance.ts` | Implemented (Phase 3C) | Requests of one's own, two people who decide at the same moment, the end of deciding alone | The period for production is open (OD-17). Deciding alone is not dual control (R-14) |
| The first owner, and recovery in two stages, as commands outside the API | `src/admin/ceremony`, `src/admin/recovery` | Implemented (Phase 3C) | A key from outside the platform, a waiting period, messages to everybody concerned, and a way to stop it | The period for production, and who keeps the key, are open (OD-18). A recovery does not wait for its messages yet; that changes before staging (DC-ADM-011) |
| Support access that a customer agrees to, and emergency access that takes two people | `src/admin/support`, `src/modules/support`, `src/modules/delegated` | Implemented (Phase 3C) | Refused when expired, ended, out of scope or for another organization | Covers organizations, teams and projects. No evidence is behind it before the vault (2B). The maximum for production is open (OD-19) |
| Organizations and accounts: suspending, letting back in, requests about data | `src/admin/customers`, `src/admin/worker` | Implemented (Phase 3C) | A decision counts at once, also while Keycloak cannot be reached | A request to delete data waits until a legal hold can be checked, which needs the vault |
| Settings with a history, a pause for changes, notices, and an overview | `src/admin/configuration`, `src/admin/overview`, `src/modules/notices` | Implemented (Phase 3C) | The suite `administration`, with a real database | What a later phase provides is shown as not available, without a number |
| Audit trail of the administration as a chain, its heads kept outside, exports, and a check without the platform | `src/admin/audit.ts`, `src/admin/trail`, `src/admin/worker` | Implemented (Phase 3C) | Changed, cut and made-up copies are noticed. Every operation that must write to it does, allowed or denied | Locally the heads stand in a file; the place for production is open (OD-07). The trail shows a change and cannot prevent one (R-18) |
| Emails about approvals, roles, recovery, support access and interventions | `packages/email`, `src/mail` | Implemented (Phase 3C) | The same tests as in Phase 3B | With them 39 of 43 messages are sent. Of the other four, two would repeat another message and two need a function that does not exist yet. The designs of [PR #47](https://github.com/officialjwise/AgentForge/pull/47) are not sent |
| Postman collections for both APIs, example staff, and a guide for connecting each web application | `postman`, `docs/api` | Implemented ([PR #51](https://github.com/officialjwise/AgentForge/pull/51), `c4b5c58`) | Both collections run in CI against the programs, Keycloak and a synthetic evidence store | The Postman app and Newman were not run |

## 2. Product modules

Every row below is **Planned** except where it says otherwise. ForgeSensor (sections 1A to 1E), the evidence envelope and integrity engine (2A, [PR #21](https://github.com/officialjwise/AgentForge/pull/21), `cdbef49`, [evidence](../evidence/phase-2a/README.md)), the customer API (sections 1F and 1G) and the administration API (section 1H) have code. The customer web application and the staff console exist as previews on example data ([PR #25](https://github.com/officialjwise/AgentForge/pull/25), [PR #26](https://github.com/officialjwise/AgentForge/pull/26)). The planning amendment of 2026-12-08 (DEC-PAM-01 to DEC-PAM-36) added the rows for platform administration, managed cloud execution and the internal dogfooding milestone. Since then the platform administration foundation was built (section 1H); managed cloud execution and the dogfooding milestone are requirements, ADRs and prompts only.

| Module | Planned phase | Prompt |
|---|---|---|
| ForgeSensor (C++ userspace, C eBPF, libbpf): portable core Implemented (0B, 1A); process exec and exit adapter Implemented (1B, lab-verified); file and network metadata Verified within the lab scope (1C, DEC-1C-30, PR #11 `eb0289d`; delivery capacity under bursts open, DC-SEN-023); attribution, lifecycle, transport, spool, TLS and delivery In progress (1D, PR #17; portable, CI and loopback tested, no live delivery run yet); extended file and network telemetry Planned (1E, after 1D, DEC-1C-27; 1E-3 conditional) | 1A to 1E | [01-forgesensor.md](../../prompts/01-forgesensor.md) |
| ForgeForensics: envelope, hashing, signing and verification Implemented (2A, not formally accepted); ingestion, development vault, custody, retention, access and export In progress (2B, implemented, tested and on `main`, not accepted: [evidence](../evidence/phase-2b/README.md)); provenance and the offline verifier not started (2C) | 2A to 2C | [02-forgeforensics.md](../../prompts/02-forgeforensics.md) |
| API foundation, persistence and ForgeIdentity Implemented (3A, 3B, not formally accepted); evidence API In progress (3B; waits for the vault of 2B) | 3A, 3B | [03-identity-control-plane.md](../../prompts/03-identity-control-plane.md) |
| Platform administration foundation (staff realm and roles, privileged entry point, approval engine and action classes, bootstrap and recovery, delegated support access, break-glass, versioned configuration, administrative audit); API only. **Implemented (3C, PR #45, `8bb78c7`; accepted for development only, 2026-12-25)**: section 1H, [evidence](../evidence/phase-3c/README.md) | 3C (inside the Phase 3 gate) | [03c-platform-administration-foundation.md](../../prompts/03c-platform-administration-foundation.md); [record](../security/platform-administration.md); ADR-0016 and ADR-0017 (Accepted), ADR-0018 (Proposed) |
| ForgeRuntime and ForgeTerminal | 4A to 4D | [04-forgeruntime.md](../../prompts/04-forgeruntime.md) |
| Policy and approvals, ForgeMCP gateway, Git and GitHub App, connectors. The rules, the decision about one call and its fingerprint are In progress as a library (5A.1, [`packages/policy-engine`](../../packages/policy-engine/README.md), [evidence](../evidence/phase-5a1/README.md)): nothing calls it yet, so it enforces nothing | 5A to 5C | [05-forgemcp-git-infrastructure.md](../../prompts/05-forgemcp-git-infrastructure.md) |
| Model gateway, ForgeHarness, ForgeMemory, ForgeIndex, ForgeTest, ForgeBrowser, CLI alpha | 6A to 6F | [06-forgecore-ai-agents.md](../../prompts/06-forgecore-ai-agents.md) |
| Controlled internal dogfooding milestone DF-1, optional (DEC-1D-03; no unrestricted internal execution bypass; placement confirmed, DEC-PAM-37; credentials and budget open under OD-31) | After the Phase 6 gate | [06-forgecore-ai-agents.md](../../prompts/06-forgecore-ai-agents.md) |
| ForgeArtifacts, specialized agents, design previews, idea-to-application flow | 7A to 7D | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |
| ForgeShield, cases, forensic agent, reports | 8A, 8B | [08-forgeshield-investigation.md](../../prompts/08-forgeshield-investigation.md) |
| ForgeDeploy, build provenance, AWS testbed | 9A, 9B | [09-forgedeploy-cloud-infrastructure.md](../../prompts/09-forgedeploy-cloud-infrastructure.md) |
| Managed cloud execution (profile catalogue, admission and reservations, queue and scheduler, one ephemeral VM per active run, worker enrollment, workspaces and previews, sensor placement and coverage, autoscaling, cost attribution, abuse controls) | 9C (separately gated extension, slices 9C-1 to 9C-5 and optional 9C-E; every cloud slice Blocked on owner approval of account, region, scope, duration, spending limit and teardown, OD-22) | [09c-managed-cloud-execution-fleet.md](../../prompts/09c-managed-cloud-execution-fleet.md); [architecture](../architecture/managed-execution.md); ADR-0019 (Accepted), ADR-0020 to ADR-0022 (Proposed) |
| ForgeObserve, automations and integrations | 10A, 10B | [10-forgeobserve-automations.md](../../prompts/10-forgeobserve-automations.md) |
| Shared component library, Forge Web, VS Code extension; first screens of the customer web application merged as a preview on example data (3D) | 11A, 11B | [11-web-vscode-extension.md](../../prompts/11-web-vscode-extension.md) |
| Platform Administration Console (`apps/admin`: separate origin, staff-only realm, panels over the 3C API and the operator ports that exist); first screens merged as a preview on example data (3E) | 11C (inside the Phase 11 gate, DEC-PAM-37) | [11c-platform-administration-console.md](../../prompts/11c-platform-administration-console.md) |
| Forge IDE (Code - OSS based), integrated surfaces, signed builds | 12A to 12C | [12-forgeide.md](../../prompts/12-forgeide.md) |
| Enterprise hardening and private release | 13 | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| Website integration, public docs, commerce, distribution, launch readiness | 14A to 14E | [14-commercial-saas-launch.md](../../prompts/14-commercial-saas-launch.md) |

ForgeComputer (optional graphical interaction) is capability-gated inside 12B and is Planned.

## 3. Environments

| Environment | Status | Evidence | Notes |
|---|---|---|---|
| Cloud container (this session) | Used for 0A | [evidence](../evidence/phase-0a/README.md) | Node 22, pnpm 10.28.0, Playwright Chromium |
| Daniel's Mac (VS Code, local Claude Code) | Used for 0B: native tools installed in user space (DEC-0B-02) | [Phase 0B evidence](../evidence/phase-0b/README.md) | Apple M2, 8 GiB, macOS 26.5.1; Apple Clang 17, CMake 4.0.3, Ninja 1.13.2, LLVM 18.1.8 tools, vcpkg at the baseline |
| Local backend in Docker: PostgreSQL 17, NATS 2.12, Keycloak 26.8.4, a mail catcher | Used for 3A and 3B | [Phase 3B evidence](../evidence/phase-3b/README.md) | Reachable from the same machine only. Synthetic accounts; no email leaves the machine |
| `agentforge-lab` (VirtualBox, Ubuntu 24.04.5 aarch64, kernel 6.8.0-155-generic) | Used for 0B and 1A (non-root builds and tests) and for 1B: non-root builds and `vmlinux.h` generation by Claude Code; privileged feature probe, six automated live runs and the owner demonstration typed by Daniel (DEC-1B-04) | [Phase 1B evidence](../evidence/phase-1b/README.md); [1A](../evidence/phase-1a/README.md); [0B](../evidence/phase-0b/README.md) | Not reachable from cloud sessions. The reference experiment is outside the repository and is not evidence that the AgentForge sensor exists |
| GitHub Actions hosted runners | Available | Runs start and pass since the transfer to `officialjwise/AgentForge` (ADR-0013) | Personal account allowance; branch protection unavailable on the Free plan (DEC-OPS-03) |
| Existing Hostinger and Coolify VPS | Public website only approved by DEC-OPS-01; platform/backend infrastructure remains excluded | Not accessed | Website deployment preparation only; actual deployment requires its own task |
| Managed execution environments (provider VMs, staff realm, administration network path) | **None exists.** Not provisioned, not approved (CON-021, OD-22) | None | Each paid environment needs its own owner approval naming account, region, scope, duration, spending limit and teardown |
