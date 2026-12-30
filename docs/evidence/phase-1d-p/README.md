# Phase 1D-P evidence

Records cited: decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

| Field | Value |
| --- | --- |
| Status | **Prerequisite records only.** 1D-P.0 is active (methodology revision 2, DEC-1D-124); nothing here is a measurement, a trial or sensor evidence |
| Plan | [1D-P plan](../../planning/phase-1d-p-plan.md) section 14 (DEC-1D-89) |

## 1. Lab toolchain baseline, 2026-12-21

The lab baseline record of 2026-12-21, kept in the private evidence store ([public template](toolchain-baseline-20261221.template.json), with the two lab paths replaced by placeholders; it is not the evidence record), is the gate report's "recorded lab toolchain baseline" (section 18 item 16). It is a `agentforge.lab.toolchain_record` 1.0 written by `native/forge-sensor/tests/lab/toolchain-record.py` (commit on `feat/sensor-gate-prerequisites`).

- **How it was taken:** on `agentforge-lab`, as the non-root lab user, read-only.
  - Command: `ssh agentforge-lab "python3 -I - record --out - --since '2026-12-19 00:00:00' --build-path /home/<lab-user>/agentforge-lab-builds" < toolchain-record.py`.
  - Exit 0: every required item was read.
  - SHA-256 of the file: withheld from the public repository (owner decision of 2026-12-23; the value is in the private evidence store).
- **What it records:**
  - Recorded at 2026-12-21T14:06:55Z, boot `1add4789-bc83-4902-bd80-c8d7e042c82b`, kernel `6.8.0-155-generic` on `aarch64`.
  - Kernel BTF SHA-256 `4857c5b6…e19f7c` (full value in the file).
  - Packages: GCC and G++ `13.3.0-6ubuntu2~24.04.2`, binutils `2.42-4ubuntu2.12`, libbpf `1:1.3.0-2ubuntu0.1`, libelf `0.190-1.1ubuntu0.2`, clang and LLVM `1:18.1.3-1ubuntu1`, CMake `3.28.3-1build7`, Ninja `1.11.1-2`, OpenSSL `3.0.13-0ubuntu3.18`.
  - bpftool `v7.4.0`; vcpkg `20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31`.
- **Package history:** `dpkg.log`'s last entry is 2026-12-19 08:59:39. The 101 installed-state changes since 2026-12-19 00:00 are those of that day's unattended upgrade (DEC-1D-89). Nothing has been installed since.
- **Unattended upgrades:** enabled (owner decision, DEC-1D-89). Last trigger Mon 2026-12-21 06:26:05 UTC, which installed nothing. **Next run: Tue 2026-12-22 06:47:34 UTC.** A build or trial series after that time must be compared with this record first (`toolchain-record.py compare`), and labeled if anything changed.
- **Limits:**
  - `build_path` names the builds root, not a build: this record describes the toolchain, not an artifact.
  - No repository checkout was recorded.
  - Pinning stays an open decision (plan section 14 requirement 7).

## 2. Generator build on the lab (DEC-1D-125): run 2026-12-22, PASS (earlier BLOCKED entries kept below)

[generator-build-runbook.md](generator-build-runbook.md) gives the guarded non-root build of `af_capacity_workload` and `af_exit0` and its checks. On 2026-12-21 the VM was in state `aborted`, so the build waits for Daniel to start it. One check needed no VM, and ran: the private Mac copy of the historical evidence, 1,511 of 1,511 files OK against `SHA256SUMS.copy` (16:42:08 to 16:42:27 UTC, exit 0).

**Later on 2026-12-21 (DEC-1D-127): still BLOCKED.** VirtualBox records the VM as `aborted` at 2026-12-21T15:18:00Z. Its log shows VBoxHeadless receiving SIGTERM and powering off. The Mac itself shut down and rebooted at 15:18 UTC; no software update was installed, and the cause of the host shutdown is not recorded. The one-time headless start authorized by DEC-1D-127 requires external power, and the Mac was on battery, so the VM was not started. The logs and state captures are kept in private storage with a `SHA256SUMS` file, not in Git. No build, test or check has run on Linux since the toolchain baseline in section 1; a build after 2026-12-22 06:47:34 UTC must first be compared with that baseline.

**2026-12-22: run, PASS (DEC-1D-125, DEC-1D-127, DEC-1D-155).** The VM was started once headless at 00:14Z, under DEC-1D-127's preconditions (external power, pressure normal). A fresh non-root preflight passed (DEC-1D-136): new boot `af0c05ee-0411-46ea-ae06-a75b55e6fe16`, NTP synchronized, BTF unchanged, no failed units, no package change since 2026-12-19. Then came the runbook's sequence from 01:27:00Z to 01:28:07Z (the times of the private outputs), on `019f82d3cdc16d4f71d51f03f1e2cb8c56e89160` (`feat/1d-p-0`), after the Phase 2A lab run and in the same lab window. Non-root, one build job, no sudo. It ran before the unattended upgrade due at 06:47:34 UTC.

| Step | Result |
| --- | --- |
| 1 Target | PASS: `agentforge-lab`, `aarch64`, `6.8.0-155-generic`, the boot above; 7,538,917,376 bytes free (at least 6 GiB) |
| 2 Clock guard, before | PASS, exit 0 |
| 3 Package log and toolchain | PASS: the record exits 0. The comparison with the private baseline record of 2026-12-21 (public template `toolchain-baseline-20261221.template.json`) lists only `build_path`, which the runbook expects; GCC, libbpf, clang and the rest are unchanged, so the build is not across a toolchain change |
| 4 Evidence on the lab | PASS: the four manifest digests of decision preparation section 15.6, 861 items, reference 616, rollback 34, binaries OK, exit 0 |
| 5 Evidence, Mac copy | Done 2026-12-21 (above), not repeated |
| 6 Exact commit to the lab | PASS: pushed to the lab's own bare repository as `feat/1d-p-0`, exit 0 |
| 7 New checkout | PASS: `~/src/AgentForge-1dp-019f82d3cdc1`, detached at the commit, clean |
| 8 Build, one job | PASS, exit 0: `release`, targets `af_capacity_workload` and `af_exit0`, into `~/agentforge-lab-builds/1dp-019f82d3cdc1-release` |
| 9 Artifacts | `af_capacity_workload` SHA-256 `e278745791284d9fa92bc2f92603e529b70d985f1c36b86bbdaf317d9384241e`; `af_exit0` SHA-256 `436f4282c2d3cd0529e62c8e6e9734a1bbd0f2c4642c7c7471432253717ee828`, ELF 64-bit aarch64, statically linked, `ldd`: not a dynamic executable |
| 10 Generators on Linux, no sensor | PASS: `capacity-workload.test.sh` through the scenario ledger, 5 of 5 scenarios, 40 checks passed, 0 failed. One W-exec second at 50/s with `--program` the lab's `af_exit0`: "offered 50, paced 50, achieved 50/s, failed 0"; `ground-truth.py validate`: valid, 50 exec and 50 exit operations, 100 with identity, 0 not OK |
| 11 Does af_exit0 open a file? | PASS: `strace -f -e trace=open,openat,openat2` prints no open call, only `+++ exited with 0 +++` |
| 12 Clock guard, after | PASS: the pause guard passes; the UTC guard is reported only (guest minus Mac 211 ms, read half-width 0.13 ms, stable) |
| 13 Toolchain, after | PASS: "same build inputs" against step 3's record |

What this shows: the generators build and behave on the lab guest without a sensor. It is not a live run under the sensor. The 1D-P.1 field check of section 3 of the runbook, including whether the sensor sees `af_exit0` open nothing, is still to come and needs Daniel's sudo. Raw outputs are in private storage (`<private store>/phase-1d-p/20261222T012700Z-generator-build/`, 15 files, `SHA256SUMS` digest `dbe55f1a…c3db4`), not in Git.

## 3. Generator test on the Mac: an intermittent failure, preserved and fixed

`forge_sensor_lab_capacity_workload_test` failed twice on the Mac at `7721b94`: once in the strict private-evidence suite (scenario 2) and once in 15 CTest repeats (scenario 3). A 150-repeat run caught it again on run 77, with the trailer `offered 50, paced 43, achieved 39/s, max_backlog 10, failed 0`. The generator behaved as specified: on a shared host that is not real-time it stopped at its hard deadline and reported the shortfall. The test was wrong, because it asserted exact counts, that is, full pacing. The test now checks that the paced count does not exceed the offered count, that each count equals the paced count, and that a shortfall is visible in the trailer. A low-rate case must still pace in full. Three mutations of the generator's output (hiding the shortfall, over-claiming, dropping the close) are each detected. The original failure logs (the strict-suite log and JUnit file, the 15-repeat log and the repeat runs that include run 77) are preserved unchanged in private storage with a `SHA256SUMS` file, outside Git. Classifying pacing as met, generator-limited or host-limited belongs to the 1D-P.2 harness, not to this test or to `ground-truth.py`.

## 4. Capacity pilot: pre-registration, 2026-12-22

[pilot-preregistration.md](pilot-preregistration.md) fixes the pilot's three points (1,000, 2,500 and 6,000 events/s), its design (I1 and I2, 30 interleaved 60 s repetitions on the Release build), its prerequisites, its guarded procedure and how its results set the repetition and escalation rules, before any pilot or main measurement exists (methodology section 7.1). It also separates the 1D-P.0 approvals from the 1D-P.2 engineering. **Not run;** no VM start or privileged execution is authorized (DEC-1D-157 (4)).

## 5. Baseline, part 1: pre-registration, 2026-12-30

[baseline-preregistration.md](baseline-preregistration.md) fixes, before any of its runs, what the baseline on the ARM64 lab guest measures (I1, I1 without an event file and I2 at six rates, a narrowing, five runs at the highest loss-free rate, bursts), when a run counts, what each point may say, and the predictions of the test for the pilot's marked groups. **Not run.**

## 6. The load of 8 December again (1D-P.1): pre-registration, 2026-12-30

[h0-repeat-preregistration.md](h0-repeat-preregistration.md) fixes, before any build or run, how the load of the run of 8 December 2026 is repeated (1D-P.1): the code of that day against the Phase 1D merge in 18 paired runs, when a run counts, the rules of the answer, and why the old figure is not compared. **Not run.**
