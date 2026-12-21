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

## 2. Generator build on the lab (DEC-1D-125): prepared, not run

[generator-build-runbook.md](generator-build-runbook.md) gives the guarded non-root build of `af_capacity_workload` and `af_exit0` and its checks. On 2026-12-21 the VM was in state `aborted`, so the build waits for Daniel to start it. One check needed no VM, and ran: the private Mac copy of the historical evidence, 1,511 of 1,511 files OK against `SHA256SUMS.copy` (16:42:08 to 16:42:27 UTC, exit 0).
