# Capacity generators on agentforge-lab: guarded build and the live commands still to come

| Field | Value |
| --- | --- |
| Status | **Run 2026-12-22, 01:27:00Z to 01:28:07Z, on `019f82d`: all steps PASS ([README](README.md) section 2).** Earlier: **prepared 2026-12-21, not run.** The lab VM was found in state `aborted` at 16:4x UTC. Starting it is Daniel's action, so nothing below has run on the lab |
| Authorization | DEC-1D-125: a non-root build of the workload generators on `agentforge-lab`. Before it: the package log, the toolchain baseline, available storage, evidence integrity and the relevant clock guards. Existing builds preserved. No sudo, privileged profiling, package installation or live benchmark |
| What is built | `af_capacity_workload` (W-file, W-exec, W-net; `native/forge-sensor/tools/posix/`) and `af_exit0` (the static program W-exec spawns), from one exact commit of `feat/1d-p-0` |

## 1. Daniel: start the VM

The VM stopped uncleanly (`aborted`), which means a host crash, a forced power-off or a killed VirtualBox process. Its disk state after such a stop is what the checks in section 2 look at first.

```bash
VBoxManage showvminfo agentforge-lab --machinereadable | grep -E '^VMState='
VBoxManage startvm agentforge-lab --type headless
```

## 2. Claude, non-root: the checks, in order

Each step stops the sequence when it fails. Outputs go to the private store, `<private-evidence-store>/evidence/phase-1d-p/<utc>-generator-build/` on the Mac, never to Git. Every command runs from the Mac.

| Step | Command | Pass |
| --- | --- | --- |
| 1 Target | `ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; cat /proc/sys/kernel/random/boot_id; uptime; df -B1 --output=avail / \| tail -1'` | `agentforge-lab`, `aarch64`, `6.8.0-155-generic`. A new boot ID is expected after the restart and is recorded. At least 6 GiB free on `/` |
| 2 Clock guard, before | `python3 -I native/forge-sensor/tests/lab/clock-guard.py snapshot --out <private>/clock-before.json` | Exit 0 |
| 3 Package log and toolchain | `ssh agentforge-lab "python3 -I - record --out - --since '2026-12-19 00:00:00' --build-path /home/<lab-user>/agentforge-lab-builds/1dp-<sha12>-release" < native/forge-sensor/tests/lab/toolchain-record.py > <private>/toolchain-before.json`, then `python3 -I native/forge-sensor/tests/lab/toolchain-record.py compare docs/evidence/phase-1d-p/toolchain-baseline-20261221.json <private>/toolchain-before.json` | The record exits 0. The comparison always lists the build path, because the baseline named the builds root. Any other difference, such as an unattended upgrade at boot (the next was due 2026-12-22 06:47:34 UTC), is recorded, and the build is labelled as built across a toolchain change |
| 4 Evidence on the lab | Phase 1 of decision preparation (phase-1-baseline-gate-decisions, recorded in coordination records not yet published) section 15.6, unchanged (read-only source integrity) | The four manifest digests of section 15.6, and every item OK |
| 5 Evidence, Mac copy | `cd <private-evidence-store>/evidence/historical-lab-only/20261221/lab-home && shasum -a 256 -c ../SHA256SUMS.copy` | **Done 2026-12-21, 16:42:08 to 16:42:27 UTC:** exit 0, 1,511 OK, 0 not OK; the list's own SHA-256 is `51d71106…5b8a`, as recorded |
| 6 Exact commit to the lab | `SHA=$(git -C <worktree-of-the-exact-commit> rev-parse HEAD)`, then `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10" git -C <worktree-of-the-exact-commit> push -q agentforge-lab:src/AgentForge.git "${SHA}:refs/heads/feat/1d-p-0"` | Into the lab's own bare repository ([linux-validation.md](../../operations/linux-validation.md) section 7). Not GitHub, not public; the pre-push hook still runs |
| 7 New checkout | `ssh agentforge-lab "set -eu; d=\$HOME/src/AgentForge-1dp-${SHA:0:12}; test ! -e \$d; git clone -q --no-checkout \$HOME/src/AgentForge.git \$d; git -C \$d checkout -q --detach $SHA; test \$(git -C \$d rev-parse HEAD) = $SHA; test -z \"\$(git -C \$d status --porcelain)\""` | A new directory. `~/src/AgentForge` and every existing build stay as they are |
| 8 Build, one job | `ssh agentforge-lab "set -eu; cd \$HOME/src/AgentForge-1dp-${SHA:0:12}; export VCPKG_ROOT=/home/<lab-user>/vcpkg; cmake --preset release -B \$HOME/agentforge-lab-builds/1dp-${SHA:0:12}-release; cmake --build \$HOME/agentforge-lab-builds/1dp-${SHA:0:12}-release --parallel 1 --target af_capacity_workload af_exit0"` | Exit 0. Release, eBPF off: these targets need neither the BPF programs nor libbpf |
| 9 Artifacts | `sha256sum` of both binaries, `file af_exit0`, `ldd af_exit0` | Digests recorded. `af_exit0` is statically linked (`not a dynamic executable`) |
| 10 Generators on Linux, no sensor | `bash tests/lab/capacity-workload.test.sh <build>/native/forge-sensor/af_capacity_workload` in the new checkout, then one W-exec second with `--program <build>/native/forge-sensor/linux/af_exit0`, validated with `ground-truth.py validate` | 5 of 5 scenarios; the W-exec manifest is valid, 50 execs and exits, all `ok` |
| 11 Does af_exit0 open a file? | `command -v strace` and, only if it is installed, `strace -f -e trace=open,openat,openat2 <build>/native/forge-sensor/linux/af_exit0` | No open call. If `strace` is absent, this is **NOT RUN**, never assumed. The first live run then shows it |
| 12 Clock guard, after | `clock-guard.py snapshot --out <private>/clock-after.json`, then `clock-guard.py judge --before <private>/clock-before.json --after <private>/clock-after.json` | Exit 0 (pause guard) |
| 13 Toolchain, after | Step 3 again with `--repo $HOME/src/AgentForge-1dp-${SHA:0:12}`, compared with step 3's record | No change during the build |

The results are recorded in this directory's README: commands, exit codes, digests, PASS, FAIL or NOT RUN. Raw outputs stay private.

## 3. The live commands, not prepared yet

The first live run of the generators under the sensor is the 1D-P.1 field check named in [GROUND-TRUTH.md](../../../native/forge-sensor/tests/lab/GROUND-TRUTH.md). It checks:

- whether the sensor fills every identity key field;
- whether `af_exit0` opens nothing;
- whether the window rule holds live.

It needs a harness mode that does not exist yet. The mode must:

- start each generator in its own transient cgroup, through a wrapper that `exec`s the generator after the gate, so that the wrapper's own reads fall in the generator's process before its window;
- run the loader with the file, network and process hooks the mode needs, under `setpriv` with `CAP_BPF` and `CAP_PERFMON` only, as `run-file-net.sh` does;
- pass the run's counted losses, by stage, to `ground-truth.py reconcile`.

That is 1D-P.2 harness work, non-privileged to write. It is not written in this session. A privileged script run for the first time would also be its first test, and it should not be: it needs the lab for its non-privileged parts first. The guarded live commands will be added here when it exists. Each privileged step is printed in full before sudo prompts, and Daniel types the password.
