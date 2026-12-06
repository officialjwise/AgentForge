# 4B: ForgeTerminal, real processes, PTYs and streaming

| Field | Value |
|---|---|
| ID | 4B |
| Title | ForgeTerminal: real processes, PTYs, bounded output, descendant termination, authenticated streaming |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 4 overview and exit gate](04-forgeruntime.md) |
| Prerequisites | 4A merged (Executor interface, workspace file API, artifacts, events, contract suite). |
| Estimated sessions | 2 to 3 (1: noninteractive jobs, process groups, timeouts, bounded output, exit status; 2: PTY sessions, streaming protocol and authentication; 3: Linux cgroup containment in the lab and hardening) |
| Environment class | Local macOS for implementation and POSIX tests; **authorized isolated Linux lab** (`agentforge-lab`) for Linux process, cgroup v2 and `cgroup.kill` semantics; hosted Linux CI for unprivileged tests. Never the Coolify VPS. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS (full restriction in the [Phase 4 overview section 10](04-forgeruntime.md)). No paid resources, public deployment, real secrets or fabricated results.
- Shell execution is real OS execution inside the selected workspace, never a simulation. Never print fabricated terminal output.
- No unrestricted sudo, host mounts, Docker socket or ambient credentials for executed processes.
- Do not install software in the lab or on the Mac without Daniel's approval.

## 1. Objective and outcome

Implement ForgeTerminal, the Go execution component inside `forge-worker`, behind the 4A `Executor` interface. When 4B is done:

- Noninteractive jobs run with argv-based invocation (no shell parsing), an explicit and policy-gated shell mode, an explicit environment allowlist, a workspace-relative working directory and bounded stdin.
- Every job runs in its own process group; on Linux (lab) it also runs in its own cgroup v2 leaf so cancellation and timeout kill all descendants, including processes that call `setsid`, through `cgroup.kill`.
- Timeouts (wall clock, optional idle output) and cancellation use SIGTERM, a grace period, then SIGKILL, and always reap.
- Output is bounded: separate stdout and stderr capture with retention limits, chunked streaming with sequence numbers, truncation flags with byte counts, SHA-256 digests of retained content, and redaction of brokered secret values before storage or streaming.
- Exit results record exit code or signal, core-dump flag, timeout or cancel cause, OOM kill (Linux, from cgroup events), duration, start and end times and resource usage.
- Persistent PTY sessions are separate from noninteractive jobs: resize, detach and reattach with bounded scrollback, idle TTL, per-workspace limits.
- Terminal streaming is authenticated with short-lived single-use attach tokens and is compatible with an xterm.js client (binary frames).
- Linux behaviors are validated in the lab and reported separately from macOS and CI results.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A["4A Executor interface, workspace FS, artifacts, events"] --> J["4B.1 Noninteractive jobs: argv, env, cwd, process groups"]
  J --> O["4B.2 Bounded output, redaction, exit status, timeouts"]
  O --> P["4B.3 PTY sessions, scrollback, resize"]
  P --> S["4B.4 Streaming protocol and attach tokens"]
  S --> L["4B.5 Linux cgroup containment (lab)"]
  L --> C4C["4C Docker isolation"]
  L --> P6["6 ForgeHarness tools"]
  L --> P6E["6E ForgeBrowser app start"]
```

Verify before starting: 4A merged and contract suite green on `main`; `internal/exec` interface shape; artifact store API; event types `process.started`, `process.output_chunk`, `process.exited`; Go version; candidate libraries' licenses; lab reachability (local session only) per section 6.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 (ForgeTerminal row, execution contract, tools paragraph: argv, explicit shell semantics, PTY separation, descendant termination, exit code and signal, truncation, no unrestricted sudo or Docker socket) and sections 4, 6, 8, 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 4 overview](04-forgeruntime.md); [4A prompt](04a-backend-contract-workspace-lifecycle.md); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [ADR-0008](../docs/adr/ADR-0008-native-linux-target-and-validation-lab.md); SRS TRM, RUN, SEC and PRV sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Systems programming with signals, process groups, PTYs, cgroups and concurrency; subtle races cause orphaned processes or hangs. |
| Lower-cost alternative | `sonnet` at `high` for the streaming protocol tests and documentation after the core is merged. |
| Escalation triggers | Surviving descendants, zombie accumulation, file descriptor leaks, deadlocks on full pipes or PTY buffers: raise to `xhigh`; use `fable` (`/model fable`) only for a focused design review if containment cannot be explained. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+; confirm in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | macOS | Hosted CI (Linux) | Lab (`agentforge-lab`) |
|---|---|---|---|
| Argv jobs, env allowlist, timeouts, process groups | Yes | Yes | Yes (authoritative Linux semantics) |
| PTY via a Go PTY library (candidate `github.com/creack/pty`, MIT; verify) | Yes | Yes | Yes |
| cgroup v2 leaf per job, `cgroup.kill`, `memory.events` OOM detection | Not available | Not reliable (runner cgroup delegation unknown) | **Required** |
| WebSocket streaming (candidates `github.com/coder/websocket` or `github.com/gorilla/websocket`; verify licenses) | Yes | Yes | Optional |
| Go toolchain in the guest | Not applicable | Not applicable | Not in the recorded baseline: prefer cross-compiled test binaries (`CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go test -c`) built from the exact commit with recorded SHA-256 digests; installing Go in the guest needs owner approval |

## 6. Operational Linux validation lab (binding)

Status: `agentforge-lab` is installed and validated per owner-provided transcripts (2026-12-06); do not reintroduce "VM not installed" or "SSH pending" assumptions. Baseline: Ubuntu Server 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 2048 MiB (1.9 GiB reported, 1.6 GiB available at inventory), 30 GiB disk (24 GB available at inventory), no swap at inventory, non-root user `officialjwise`, NAT `127.0.0.1:2222` to guest port 22, macOS alias `agentforge-lab`, passphrase-protected key never copied anywhere. Observed toolchain: GCC/G++ 13.3.0, Clang/LLVM 18.1.3 (BPF targets), CMake 3.28.3, Ninja 1.11.1, libbpf dev 1.3.0, bpftool 7.4.0 (libbpf 1.4), readable BTF. Snapshot `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`), restore never exercised and never automatic. Reference smoke tests (owner-reported historical reference evidence for the out-of-repo experiment `~/agentforge-lab-tests/ebpf-smoke/`, not repository evidence, not proof the AgentForge sensor exists): run 1 PID 2693, monotonic timestamp 1389410861991 ns; run 2 after shutdown, snapshot and restart PID 981, timestamp 89864725320 ns; both reported `ALL SMOKE TESTS PASSED`; values illustrative, not wall-clock UTC. Unverified: CO-RE relocation, x86-64 live support, actual LSM enforcement, other hooks, load tests, nested virtualization (treat as unavailable unless separately verified), full integration. For 4B also verify read-only: cgroup v2 unified mount (`stat -fc %T /sys/fs/cgroup` reports `cgroup2fs`), availability of `cgroup.kill`, and whether a delegated user scope can be created (`systemd-run --user --scope -p Delegate=yes ...`); record results, do not change system configuration without approval.

Binding SSH workflow (local Claude Code only):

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

Start the VM only if stopped; never restart a running guest blindly. If BatchMode fails, report and ask Daniel; never bypass authentication or host-key checks. Validate hostname and target directory; bounded commands; propagate exit codes; record command, commit SHA, binary digests and sanitized output. Run as the non-root user; privileged steps only with explicit scoped authorization and an owner-entered sudo password interactively; never configure passwordless sudo. Resource budget: one build or test job at a time (at most two if measured memory allows), each lab test under 10 minutes, process trees in tests bounded to 200 processes, no concurrent Docker Desktop, IDE build or full stack on the Mac. Cleanup and export: kill and verify no leftover test processes (`pgrep -u officialjwise -fl forge-`), remove the run directory, record `free -h` and `df -h /` before and after, export a sanitized report with SHA-256 manifest to `docs/evidence/phase-4b/`, power off when idle with approval (`ssh -t agentforge-lab 'sudo poweroff'`, then verify), snapshots only with owner approval. Cloud sessions and hosted CI cannot reach the lab.

## 7. Scope and explicit exclusions

In scope: noninteractive job executor; shell mode; environment construction; process groups; Linux cgroup leaf management (when the worker has a delegated subtree); timeouts and cancellation; descendant termination; reaping; bounded output capture and chunked streaming; redaction hook for brokered secret values and common secret patterns; exit status and resource usage; PTY sessions with scrollback and resize; attach-token minting by the broker and validation by the worker; WebSocket and server-stream protocols; a minimal Go test client; optional development-only HTML page using xterm.js (MIT) for manual checks, excluded from product builds.

Excluded: container isolation and egress (4C); secret broker itself (4C supplies values to the redactor); terminal UI in Forge Web, extension or IDE (11, 12); dependency installation policy (policy-gated in 5A and 6B); remote worker enrollment (4D).

## 8. Architecture and module boundaries

```text
services/sandbox-manager/internal/terminal/
  job.go            # JobSpec, Job, Result; argv and shell mode
  env.go            # environment allowlist and deny list
  procgroup_unix.go # Setpgid, group signalling, reaping
  cgroup_linux.go   # leaf creation under delegated subtree, cgroup.kill, memory.events, cleanup
  cgroup_other.go   # reports unsupported
  output.go         # bounded capture, chunker, digest, truncation accounting
  redact.go         # exact-value and pattern redaction, counters
  pty.go            # PTY sessions, scrollback ring, resize, detach and reattach
  stream.go         # frame protocol, back-pressure, resume from seq
  attach.go         # attach token validation (worker side)
  testdata/helper/  # helper program: spawn trees, setsid escape, ignore SIGTERM, flood output, binary output
services/sandbox-manager/internal/broker/attach_tokens.go   # minting after authorization
```

The broker authorizes and mints attach tokens; the worker validates them and serves the stream. ForgeTerminal never decides policy; it enforces the limits it is given and reports what it could not enforce.

```mermaid
sequenceDiagram
  participant C as "Client (xterm.js or Go test client)"
  participant B as "runtime-broker"
  participant W as "forge-worker (ForgeTerminal)"
  C->>B: "OpenTerminal(workspace, mode=interactive) with user token"
  B->>B: "authorize, verify decision_ref, mint attach token (aud=forge-terminal, exp<=60s, jti)"
  B-->>C: "session_id, attach endpoint, attach token"
  C->>W: "WebSocket upgrade, token in subprotocol header, Origin checked"
  W->>W: "validate token, consume jti, bind to session"
  W-->>C: "binary output frames with seq; scrollback from requested seq"
  C->>W: "input and resize frames"
  W->>B: "process.exited event with exit code or signal"
```

## 9. Requirements

Map to FR-TRM-*, NFR-TRM-*, FR-RUN-*, FR-SEC-*, FR-PRV-*.

Functional:

| Local ID | Requirement |
|---|---|
| 4B-F01 | `JobSpec.argv` is a non-empty string array executed without a shell; arguments are passed verbatim. |
| 4B-F02 | Shell mode requires `mode = "shell"`, a shell path from a configured allowlist (for example `/bin/sh`, `/bin/bash`), a `script` string and a policy flag in the verified decision; the event records the shell and script digest. |
| 4B-F03 | Environment: start empty; add controlled `PATH`, workspace-scoped `HOME`, `LANG`, `TERM` for PTYs, and validated spec variables (name regex `^[A-Z_][A-Z0-9_]{0,127}$`); reject loader and shell-injection variables (`LD_PRELOAD`, `LD_LIBRARY_PATH`, `DYLD_*`, `BASH_ENV`, `ENV`, `PROMPT_COMMAND`); the worker's own environment is never inherited. |
| 4B-F04 | Working directory is workspace-relative and resolved through the 4A workspace root; escapes fail with `PATH_OUTSIDE_WORKSPACE`. |
| 4B-F05 | Stdin is closed or set to provided bytes (at most 1 MiB); never the worker's stdin. |
| 4B-F06 | Each job runs in a new process group; on Linux with a delegated cgroup subtree, each job runs in its own cgroup leaf created before exec. |
| 4B-F07 | Cancellation and timeout: SIGTERM to the group, wait grace (default 5 seconds), then SIGKILL to the group and `cgroup.kill` where available; always reap; remove the cgroup leaf after it is empty. |
| 4B-F08 | Wall-clock timeout per job (default 10 minutes, maximum from the run's limits); optional idle-output timeout. |
| 4B-F09 | Output capture: stdout and stderr captured separately for jobs (combined for PTYs); retention limit per stream (default 16 MiB); chunks of at most 64 KiB with seq; after the limit, keep draining and count discarded bytes; mark `truncated`. Retained bytes are stored as artifacts with SHA-256. |
| 4B-F10 | Redaction: exact values registered for the run (brokered secrets) and configured patterns (private key headers, common cloud key formats) are replaced before storage and streaming; redaction counts are recorded; redaction cannot be disabled by the job. |
| 4B-F11 | Result: `exit_code` or `signal` (name and number), `core_dumped`, `termination_cause` (`exited`, `timeout`, `cancel_graceful`, `cancel_forced`, `oom_killed`, `worker_shutdown`), monotonic duration, start and end UTC, user and system CPU time, max RSS, bytes produced and retained per stream, truncation flags, redaction counts. |
| 4B-F12 | PTY sessions: created only with an `interactive` grant; resize (rows, cols); detach and reattach with scrollback ring (default 1 MiB) and seq-based resume; idle TTL default 30 minutes; at most 4 sessions per workspace (configurable). Input content is not persisted by default; only byte counts and timing metadata. |
| 4B-F13 | Attach tokens: audience `forge-terminal`, tenant, principal, session ID, workspace ID, expiry at most 60 seconds for connect, single-use `jti`; tokens are never placed in URLs; Origin allowlist enforced for browser clients. |
| 4B-F14 | Streaming back-pressure: per-client bounded buffer; a slow client is disconnected with a resumable seq; the process is never blocked by a slow viewer (job output continues to the capture spool). |
| 4B-F15 | Executable resolution is recorded (resolved path); optional SHA-256 of the executable cached by inode and modification time for evidence. |

Nonfunctional (measure; record environment for each result):

| Local ID | Target |
|---|---|
| 4B-N01 | Start latency p95 under 50 ms for a trivial binary on macOS and in the lab (1,000 runs). |
| 4B-N02 | Worker RSS growth under 32 MiB while a child writes 1 GiB to stdout with a 16 MiB retention limit. |
| 4B-N03 | Descendant containment in the lab with cgroup: a 50-process tree including double-fork and `setsid` escapees has zero survivors within 2 seconds of forced cancel. On macOS: zero surviving process-group members; `setsid` escapees are a documented limitation asserted by a labeled test. |
| 4B-N04 | Timeout precision: termination completes within timeout plus grace plus 500 ms. |
| 4B-N05 | 1,000 sequential jobs: open file descriptor count stable within plus or minus 5 and no zombie processes. |
| 4B-N06 | PTY reattach from scrollback yields contiguous seq with no duplicates. |
| 4B-N07 | Attach token reuse, expiry, wrong audience and cross-tenant session attach are all rejected (100 percent of negative cases). |

## 10. Contracts, domain model, serialization and versioning

Protobuf additions (`forge.runtime.v1`): `JobSpec { repeated string argv; ShellSpec shell; string cwd; map<string,string> env; bytes stdin; ResourceLimits limits; OutputPolicy output; }`, `ShellSpec { string path; string script; }`, `JobResult { oneof status { int32 exit_code; Signal signal; } bool core_dumped; TerminationCause cause; Duration duration; Timestamp started_at; Timestamp ended_at; Usage usage; StreamStats stdout; StreamStats stderr; RedactionStats redaction; }`, `TerminalSession`, `AttachToken` (opaque string to clients).

Stream frames (binary WebSocket): 1-byte type (`0x01` output, `0x02` input, `0x03` resize, `0x04` exit, `0x05` ping, `0x06` resume-ack) followed by a varint seq and payload. Resize payload: two uint16 values (rows, cols). Document the format in `packages/contracts/runtime/terminal-frames.v1.md` with a version byte in the handshake subprotocol name (for example `forge-terminal.v1`). Clients that do not negotiate `v1` are rejected.

Events reuse 4A types; `process.output_chunk` carries `stream`, `byte_offset`, `length`, `artifact_ref`, `truncated`, `redactions`.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Control and test |
|---|---|---|
| Spoofing | Attaching to another user's session | Single-use, short-lived, audience-bound token; tenant and principal check; tests (4B-N07) |
| Tampering | Command injection through arguments | Argv mode never invokes a shell; tests with metacharacters show literal arguments |
| Tampering | Loader injection through environment | Deny list and empty base environment; tests |
| Repudiation | Disputed command execution | Events with argv digest, resolved executable, decision ref, exit status; signed later through evidence ingestion |
| Information disclosure | Secrets echoed in output | Exact-value and pattern redaction before storage and streaming; tests with registered fake secrets |
| Information disclosure | Tokens in URLs or logs | Tokens only in subprotocol header; log redaction tests |
| Denial of service | Fork bombs, output floods, slow clients | `pids` limits via cgroup (lab), output caps, back-pressure disconnect; tests |
| Elevation | Escaped descendants outliving cancellation | cgroup leaf and `cgroup.kill` in the lab; macOS limitation documented |

Privacy: PTY input is not stored by default; output retention is bounded and classified; redaction policy version is recorded with each artifact.

## 12. Evidence, audit and forensic impacts

Each job yields evidence-relevant records: decision ref, argv or shell script digest, resolved executable and optional digest, cwd, environment variable names (not values), start and end, exit status, output digests, truncation and redaction counts, cgroup path and ID (Linux) for later ForgeSensor correlation in 4D. These are runtime-observed records; ForgeSensor exec/exit observations (Phase 1) provide independent corroboration where available. Never record PTY input content or secret values.

## 13. Ordered implementation steps

1. Inspect prerequisites; plan into `docs/planning/current.md`.
2. Build the helper test program first (spawn trees, setsid escape, ignore SIGTERM, flood, binary output, sleep, exit codes, self-signal).
3. Implement `JobSpec` validation, environment construction, argv execution, process groups, reaping; unit tests on macOS.
4. Implement output capture, chunking, retention limits, digests, redaction hook; flood and binary tests.
5. Implement timeouts and cancellation with grace; result recording including rusage.
6. Implement PTY sessions, scrollback, resize, detach and reattach.
7. Implement attach token minting (broker) and validation (worker), WebSocket server, frame codec with fuzz tests, Go test client.
8. Implement Linux cgroup leaf management behind a build tag; report `unsupported` elsewhere; update capability report keys (`pty`, `process_groups`, `cgroup_v2`, `cgroup_kill`, `oom_detection`).
9. Cross-compile Linux ARM64 test binaries from the exact commit; run the lab suite over SSH; record digests and results.
10. Replace the 4A basic executor with ForgeTerminal behind the `Executor` interface; rerun the 4A contract suite.
11. CI, docs, traceability; open PR.

## 14. Error handling, retries, idempotency, concurrency, performance and recovery

- Job start is idempotent per attempt ID: a repeated start returns the existing job; if the worker restarted and the process state is unknown, report `RUN_OUTCOME_UNKNOWN` (4A reconciliation), never re-exec automatically.
- Pipes are drained by dedicated goroutines to avoid child blocking; bounded channels between readers and the spool; spool writes are sequential per stream.
- Worker shutdown: stop accepting jobs, cancel running jobs gracefully with cause `worker_shutdown`, flush spools, emit final events.
- Cgroup cleanup failures (non-empty leaf) are retried for 5 seconds then reported in the cleanup report with the remaining PIDs.
- Errors are wrapped with context (`fmt.Errorf("start job %s: %w", ...)`); context cancellation is honoured in every blocking call.

## 15. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Spec validation, env deny list, frame codec, redaction, chunker accounting, token validation | macOS, CI |
| Fuzz | Frame decoder, env name validation, redaction on random input | macOS, CI (bounded time) |
| Integration (POSIX) | Exit codes 0 to 255, signals, timeouts, graceful versus forced cancel, flood and truncation, binary output, PTY resize observed by `stty size`, detach and reattach, fd and zombie checks | macOS and CI, separately reported |
| Integration (Linux lab) | cgroup leaf per job, `cgroup.kill` against setsid escapees, OOM detection with a memory-limited leaf, pids limit, cleanup of leaves | **Lab**, cross-compiled binaries with digests |
| Security | Metacharacter injection, loader variables, token negatives, cross-tenant attach, URL token absence in logs | macOS, CI |
| Contract | 4A `backendtest` suite with ForgeTerminal as executor | macOS, CI |

## 16. Reproducible commands (placeholders until code exists)

```bash
cd services/sandbox-manager
go test ./internal/terminal/... -count=1 && go test -race ./internal/terminal/...
go test -fuzz=FuzzFrameDecode -fuzztime=60s ./internal/terminal
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go test -c -o out/terminal.test ./internal/terminal
shasum -a 256 out/terminal.test
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'mkdir -p ~/agentforge-runs/<run-id>'
scp out/terminal.test agentforge-lab:~/agentforge-runs/<run-id>/
ssh agentforge-lab 'cd ~/agentforge-runs/<run-id> && sha256sum terminal.test && stat -fc %T /sys/fs/cgroup && ./terminal.test -test.run Lab -test.count=1 -test.v'; echo "exit=$?"
ssh agentforge-lab 'pgrep -u officialjwise -fl terminal.test || echo none; rm -rf ~/agentforge-runs/<run-id>'
```

Lab tests that need a delegated cgroup scope may be wrapped in `systemd-run --user --scope -p Delegate=yes` if verified to work; record the exact wrapper used.

## 17. CI, documentation and traceability updates

CI: ForgeTerminal unit, fuzz smoke, POSIX integration on hosted Linux and (if available) macOS runners; lab tests never run in hosted CI. Docs: `docs/operations/linux-validation.md` (4B lab procedure and results), `docs/architecture/module-map.md`, `docs/security/threat-model.md`, `packages/contracts/runtime/terminal-frames.v1.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `docs/traceability/matrix.md`, planning records.

## 18. Acceptance criteria and definition of done

- [ ] 4B-F01 to 4B-F15 implemented with tests; 4B-N01 to 4B-N07 measured with environment labels.
- [ ] Lab suite executed at a recorded commit with binary digests; descendant containment PASS in the lab or BLOCKED with reason (never inferred from macOS results).
- [ ] macOS limitation for setsid escapees documented and asserted.
- [ ] ForgeTerminal replaces the basic executor; 4A contract suite still passes.
- [ ] No tokens in URLs or logs; redaction tests pass.
- [ ] CI green on the head SHA; docs and traceability updated; lab cleanup checklist completed; PR merged or blocker reported.

## 19. Review, rollback and known limitations

Review focus: goroutine and fd lifecycles, signal races (kill after reap), PTY close ordering, cgroup cleanup, token validation. Rollback: revert PR (the 4A basic executor returns). Known limitations: macOS cannot contain setsid escapees or enforce memory limits; cgroup containment requires a delegated subtree; PTY scrollback is bounded and lossy beyond the ring size; redaction cannot catch every secret format.

## 20. Git delivery

Branch `feat/forgeterminal`. PR template with results labeled macOS, CI and lab. Delivery policy: inspect actual diff, target, head SHA, reviews, conflicts and CI for that revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval, protection bypass or weakened checks; if blocked, leave open and report. Never report a pending PR as merged. Stop at the 4B boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-4b-forgeterminal.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Include files, requirement IDs, commands and exit codes per environment, binary digests, lab readings before and after, cleanup confirmation, measured NFRs, limitations, PR URL and merge SHA, and next prompt [4C](04c-container-isolation-egress.md) with model and effort.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/04-forgeruntime.md and prompts/04b-forgeterminal-execution.md completely. Execute only 4B (ForgeTerminal: argv and explicit shell jobs, process groups, timeouts, descendant termination, bounded output, exit status, PTY sessions, authenticated streaming) on macOS, and run the Linux cgroup containment suite in agentforge-lab over SSH at a recorded commit, validate and document actual results by environment, merge eligible in-scope PRs under the delivery policy, report results and stop at the 4B boundary. Never access the Coolify VPS; no paid resources, public deployment or real secrets.
