# Handoff: Phase 4A backend contract, workspace and run lifecycle

| Field | Value |
|---|---|
| Date | 2026-12-24 |
| Phase or subphase | 4A (prompt: `prompts/04a-backend-contract-workspace-lifecycle.md`), under the entry exception of prompt 04 section 2.1 |
| Environment | macOS local (arm64) with a disposable PostgreSQL 16; hosted CI on x86-64 Linux with PostgreSQL 17.12. Not the lab |
| Branch | `feat/runtime-backend-contract` |
| Starting `main` SHA | `c5ff7423` |
| Ending state | A draft pull request, [#57](https://github.com/officialjwise/AgentForge/pull/57). Not merged, not accepted. See section 8 |
| Model and effort used | `opus`; see section 10 |

## 1. Scope executed and scope not executed

- Executed: the Protobuf contracts and JSON Schemas; the state machines of workspaces, runs and attempts; the `runtime` schema with its own migration runner; the broker with reconciliation; the worker and its link; a fake and a local backend; the confined file API; artifacts; the event stream and outbox relay; the contract suite; `runtimectl`; a CI job; documents.
- Deliberately not executed: PTYs, containers, remote enrollment, migration between backends, and the compute profile catalogue (4B, 4C, 4D, 9C-1). Nothing of 3A, 3B or 3C was changed.
- **The local backend isolates nothing.** It starts ordinary processes with the rights of the user. It is for synthetic workspaces.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Upper-case error names, `run.state_changed` | Accepted conventions want `<domain>.<reason>` and `<domain>.<entity>.<past_tense_verb>` | Mapped in [ADR-0051](../../adr/ADR-0051-runtime-rpc-and-module-layout.md) decision 6 |
| Service tokens for `forge-runtime` from 3B | 3B issues none with that audience | The checks are real and the tests sign their own tokens. `runtimectl` is of no use against a shared broker yet |
| The runner of 3A applies the migrations, or a documented command | It would need a change of 3A | A runner of its own with the same rules: `runtime-broker migrate` |
| Outbox publishes to NATS in Docker Compose | No development NATS user may publish runtime subjects | Tested against nats-server 2.15.3 inside the test process |
| `golangci-lint` | Its license is GPL-3.0 and needs the owner's approval | `go vet` and `staticcheck` |
| `buf breaking` against `main` | `main` has no Protobuf contracts yet | The target says so and passes. The first real comparison is after the merge |

## 3. Files changed, decisions, ADRs and requirements

- Files: `services/sandbox-manager` (new), `packages/protobuf` (new), `packages/contracts/runtime` and its fixtures and test (new), `.github/workflows/ci.yml` (one job added), `DEVELOPMENT.md`, `THIRD_PARTY_NOTICES.md`, `docs/architecture`, `docs/security/threat-model.md`, `docs/operations/environment-matrix.md`, one row and the next free number in `docs/adr/README.md`.
- ADR: [0051](../../adr/ADR-0051-runtime-rpc-and-module-layout.md), Proposed. The behaviour is in [runtime state machines](../../architecture/runtime-state-machines.md).
- Requirements: FR-RUN-001, FR-RUN-002, FR-RUN-003 and the contract part of FR-RUN-009.

## 4. Commands and results

On 2026-12-24, and on the Mac unless the row says otherwise, with the code of `7fad817b`. Later commits change the CI workflow, the Makefile, documents and the formatting of JSON Schemas and one TypeScript test. The commands run in `services/sandbox-manager`, with Go 1.26.12.

| Check | Command | Exit | Result | Notes |
|---|---|---|---|---|
| All tests with the race detector | `RUNTIME_TEST_REQUIRED=1 go test -race -count=1 ./...` | 0 | PASS | 19 packages, PostgreSQL 16 |
| Static checks | `make fmt-check vet staticcheck` | 0 | PASS | |
| Contracts | `make lint-proto generate-check breaking` | 0 | PASS | On the final files. `main` has nothing to compare with yet |
| Schemas in TypeScript | `vitest run test/runtime-contract.test.ts` in `packages/contracts` | 0 | PASS | 29 tests, on the final files |
| Modules and licenses | `go mod verify`, `go mod tidy -diff`, `make licenses` | 0 | PASS | 20 modules |
| Fuzzing | `make fuzz`, three targets for 30 s each | 0 | PASS | |
| Contract suite by hand | `runtimectl contract-test -backend fake`, and `-backend local -root <folder>` | 0 | PASS | 0 failed in each |
| The real programs | Broker and local worker for a minute | 0 | PASS | Clean end on SIGTERM. Refused: `production`, and a second broker on the same database |
| CI job `runtime`, x86-64 Linux | the job's steps, at `561f3f15` | 0 | PASS | The same 19 packages with the race detector, contracts, static checks, licenses, and fuzzing for 20 s each. At `e8e4639d` the job failed before any test: it installed Go 1.26.0 instead of 1.26.12 |
| Lab, `aarch64` Linux | | | NOT RUN | Belongs to 4C |

| Target | Measured |
|---|---|
| 4A-N01 | 100 calls at once with one key made one run |
| 4A-N02 | 200 random sequences in a row kept the invariants, and 96 more with the race detector |
| 4A-N03 | 10,010 events, read again from 100 random places without a gap or a repetition, in 1.8 s |
| 4A-N04 | 4 runs were reconciled and closed 0.7 s after the worker came back. A run that lost its connection 12 times was asked at once each time |
| 4A-N05 | 74 of 74 paths refused; during 3,779 swaps of a symlink no read left the workspace (counts from macOS). The same tests pass on Linux |
| 4A-N06 | 2.7 s for the fake and 1.8 s for the local backend |
| 4A-N07 | At most 15.7 MiB for the idle broker, over one minute with one worker connected |

N03, N04 and N07 were measured with `fsync` on and without the race detector, on a machine that was short of memory.

**Failures on the way.** The first runs against a database failed and showed four defects, which are fixed and have tests: deadlocks between a start and the events of other runs; up to 30 s of waiting after several lost connections although a new one was there; a stop that was asked for during reconciliation and left the run in `running`; and a wrong error code for an unknown permission. Commit `a5b71256` was made although the suite had failed, since the command hid the exit code. `7fad817b` fixes what had failed.

Of 16 guards that were broken on purpose, 14 are caught by a test. The other two are second safeguards: the check for open runs when a workspace is destroyed, which the state table refuses as well, and `SKIP LOCKED` in the relay, which only changes who waits.

## 5. Security, privacy and evidence impact

- New rows in the [threat model](../../security/threat-model.md) section 6.6 and in [trust domains](../../architecture/trust-domains.md). The broker listens on loopback only and refuses every environment but `dev` and `test`.
- Decisions, the directory of services and worker credentials are development files. Whoever can write them controls the broker.
- Events hold IDs, states and digests, never output or file content. A run's command and environment are stored in `runtime.runs` (class C3).
- **Evidence gap.** Runtime events are claims of the platform about itself. Nothing sends them to the evidence ingestion, and no sensor observes the local backend.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| `aarch64` Linux | NOT RUN | The lab, and an authorization for it (4C) | `go test ./...` |
| A broker on the shared development database and NATS | BLOCKED | Tokens for `forge-runtime`, the two roles, a NATS user | `runtime-broker migrate`, then `runtime-broker` |

Known limits: a child that leaves its process group outlives its run (4B); a crash between a file change and its event loses the event; a run whose worker never returns stays in `cleaning_up`; published outbox rows are not removed yet; artifact content stays with the worker.

## 6A. Deferred capabilities review

Not reconciled here: the register belongs to the coordinating session. Proposed for it: `DC-SEN-052` names "the sandbox rule at Phase 4A", but 4A has no sandbox, so the rule about `io_uring` belongs to 4C. The limits of section 6 need entries.

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE. The lab was not used. The disposable PostgreSQL cluster on the Mac was stopped and deleted.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [#57](https://github.com/officialjwise/AgentForge/pull/57) | See the pull request; the code is that of `7fad817b` | See the pull request | | | Draft, waits for the owner's review |

This session does not merge it.

## 9. Open owner decisions

All of these were decided provisionally from the approved documents, so that work could go on. The reasons are in ADR-0051.

| Decision | Recommended option | Reason |
|---|---|---|
| Connect for Go, with `grpc-go` as the fallback | Keep | One handler for all three languages, over the same contracts |
| Module path below `github.com/officialjwise/AgentForge` | Keep | The repository's own address |
| `golangci-lint` (GPL-3.0) as a development tool | Not needed now | `go vet` and `staticcheck` cover the present code |
| One decision starts one attempt; a resume needs its own | Keep | No execution without a fresh decision |
| A run has the trust of its workspace | Keep | An untrusted run could leave something for a trusted one |
| Resume only from `closed`; an attempt once called unknown never starts | Keep | No blind repetition |
| 15 minutes for reconciliation, 30 s of waiting for a backend, idle time of at most 30 days | Keep until measured | Bounds are needed. The first two are settings of the broker, the last is fixed |
| Two migration runners | Decide after 4A | 3A's code was not to be changed |

## 10. Model and effort

`opus`, in the Claude Code extension of VS Code. The effort is not recorded, since the session cannot read it. No other sessions or agents were used.

## 11. Recommended next model and effort

For 4B: `opus` at `high`, as in `prompts/MODEL-STRATEGY.md`.

## 12. Next-session instruction

> Review the pull request of Phase 4A. Do not start 4B before Daniel has accepted 4A.
