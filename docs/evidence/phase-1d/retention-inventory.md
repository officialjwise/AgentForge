# Phase 1D evidence: retention and reproducibility inventory

| Field | Value |
|---|---|
| Prepared | 2026-12-18, at Daniel's request (DEC-1D-49), before live run 6. Live run 6's row and the backup proposal's reference added the same day, after the run |
| Scope | Every Phase 1D evidence set under `lab-runs/`, plus the Phase 1B and 1C loader logs where they bear on consistency |
| Effect | None. This record publishes nothing, pushes nothing, changes no `.gitignore` rule and no visibility setting. The repository is public under the temporary exception (DEC-OPS-06); anything pushed while the exception lasts becomes public |

## 1. Where evidence is kept

| Class | Meaning |
|---|---|
| Public | Committed and pushed to `origin`. Readable by anyone while the repository is public |
| Committed locally | In local commits of `feat/forgesensor-transport-spool` that are not pushed (DEC-1D-38, DEC-1D-43). It becomes public when pushed while the exception lasts |
| Local only | On the Mac's working tree and in the lab, not in Git. `.gitignore` line 63 (`*.log`, present since Phase 0A) excludes these files. Each one's digest is committed |
| Lab only | In the lab only, never copied to the Mac: binaries and large event outputs. Their digests are committed |

## 2. Inventory by set

Counts are files of the set. Each set's digest lists are not counted, and are committed with it. Verification on 2026-12-18:

- **Mac:** each file against the set's digest list, using the inventory script.
- **Lab:** the originals against `SHA256SUMS.lab-originals` (or `SHA256SUMS.all-original-files`), with `sha256sum -c`, as the lab user, read-only.

| Set | Tested commit | Public | Committed locally | Local only | Lab only | Mac | Lab |
|---|---|---|---|---|---|---|---|
| Live run 1, `20261217T194259Z-smoke-delivery` | `a5898c1` | 0 | 22 | 1 (`loader.log`) | 0 | 23 of 23 | 23 of 23 |
| Live run 2, `20261217T200839Z-signal-delivery` | `a5898c1` | 0 | 22 | 1 (`loader.log`) | 0 | 23 of 23 | 23 of 23 |
| Live run 3, `20261217T203223Z-restart-delivery` | `a5898c1` | 0 | 25 | 2 (`loader.log`, `loader-2.log`) | 0 | 27 of 27 | 27 of 27 |
| Live run 4, `20261217T214942Z-smoke-outage` | `a5898c1` | 0 | 26 | 1 (`loader.log`) | 0 | 27 of 27 | 27 of 27 |
| Live run 5, `20261218T094947Z-smoke-spoolfull` | `a5898c1` | 0 | 26 | 1 (`loader.log`) | 0 | 27 of 27 | 27 of 27 |
| Live run 6, `20261218T124646Z-file-net-delivery` | `a5898c1` | 0 | 25 | 1 (`loader.log`) | 0 | 26 of 26 | 26 of 26 |
| `build-equivalence-a5898c1` | `a5898c1`, `f26a472` | 0 | 4 (commands, script, two digest lists) | 0 | 34 binaries in `build/linux-integration` | not applicable | 34 of 34 against the `a5898c1` list |
| `capacity-baseline-422ac47` | `422ac47` | 283 | 0 | 41 (20 loader logs, 20 step logs, 1 memory-monitor log) | 20 event outputs | 324 of 324 | 342 of 342 |
| `capacity-corrected-60fb75a` | `60fb75a` | 437 | 0 | 55 (27 loader logs, 27 step logs, 1 memory-monitor log) | 28 event outputs | 492 of 492 | 516 of 516 |
| `checks-8f9ac00` | `8f9ac00` | 4 | 0 | 11 (ctest, fuzz and benchmark logs) | 20 | 15 of 15 | 32 of 32 |
| `checks-6821463` | `6821463` | 4 | 0 | 11 | 0 | 15 of 15 | 9 of 9 |
| `checks-917a130-build-failure` | `917a130` | 4 | 0 | 3 (build, ctest, benchmark logs) | 0 | 7 of 7 | 7 of 7 |
| `checks-6f1995e` | `6f1995e` | 4 | 0 | 11 | 0 | 15 of 15 | 9 of 9 |
| `checks-f26a472` | `f26a472` | 4 | 0 | 11 | 0 | 15 of 15 | 9 of 9 |
| `tsan-openssl-first-use` | `6f1995e`, `f26a472` | 1 (`COMMANDS.txt`) | 0 | 3 (reproduction logs) | 0 | 4 of 4 | 3 of 3 |

- **Results.** Every local-only file is covered by a committed digest, and every digest matched; there were no mismatches. 153 files are local only (152 before live run 6, verified before the run; run 6's set verified after it).
- **Committed locally, not in the table.** These analysis files and independent checkers also exist only in local commits:
  - each run's `….session-end-check.txt` and fact files;
  - the `session-end-check*.jq` and `workload-detail-check.jq` checkers;
  - the run 6 checker (`ecda25b`), its output (`….independent-check.txt`) and the run 6 fact file.
- **The `checks-*` public files.** They are `bench-debug.json`, `bench-release.json`, `env.txt` and `status.txt`. `status.txt` holds each step's exit status, and the logs behind it are local only.

## 3. What independent verification needs

- **Live runs 1 to 5.**
  - The independent checkers read the committed JSON, NDJSON and text files only: the summary, the export report, the receiver summaries, health, lifecycle, events and the manifests.
  - The one check that needs a local-only file is the harness's marker scan, which also covers `loader.log`. Its digest is committed, so whoever holds the local copy can show it is the file that was scanned.
  - Every fact the analyses take from a loader log is also in committed files. The effective capabilities and the UID are in `capability-report.json` and `summary.json`; the stage counters are in `summary.json` and `run-summary.txt`. This includes run 3's killed first loader, whose capability report is committed.
- **Run 6.** The same applies. `file-net-delivery-check.sh` scans the whole run directory for the markers, `loader.log` included. Its other checks read committed files only.
- **Capacity sets.**
  - The analyses rest on `capacity-step.json` and the committed summaries.
  - The loader and step logs (local) and the event outputs (lab) support them, but no figure in evidence sections 1 and 2 is computed from them alone.
- **Check sets.** The verdicts are in the public `status.txt`; the full logs that support them are local.
- **TSan reproduction.** Evidence section 7.3 quotes the lines it relies on; the full logs are local.
- **Build equivalence.** The binaries are in the lab. Their digests are committed, so a rebuild at `a5898c1` with the lab's toolchain can be compared with them.

## 4. Content of the local-only files, and what publication would need

A scan of all 152 local-only files (about 3.4 MB) on 2026-12-18 found:

- **gitleaks** (`dir` mode): no findings.
- **No** private key, certificate, password or token.
- **No IPv4 address** other than loopback.
- **No e-mail address.** The 94 address-shaped strings are the systemd unit name `user@1000.service`.

| Content | Where | Already public elsewhere | Publication would need |
|---|---|---|---|
| The lab user's home path `/home/<lab user>/…` | 67 files: the 47 capacity step logs (the capacity loader logs have none), 18 check-run logs and 2 TSan logs | Yes. The path is in 4 pushed files (`rows.ndjson` and `sweep.json` of both capacity sweeps) and in 5 more committed locally (live-run evidence, for example `delivery/collector.json`). The user name alone is in public documents on `main` (for example ADR-0008) | A sanitized copy with `/home/<lab user>` replaced by `~`, and a derivation record: original digest, sanitized digest and the exact substitution. The original stays private |
| The lab host name `agentforge-lab` | 59 capacity logs: the 47 step logs and 12 loader logs | Yes: it is the lab's documented name in CLAUDE.md and the operations guide | Nothing beyond the above |
| UID 1000, effective capabilities, hook state, stage counters | The live-run loader logs (2 to 7 lines each) | Yes: the same facts are in committed JSON | No sanitization: these logs contain no path, user name, host name, address or cgroup path |

Under Daniel's instruction (DEC-1D-49), nothing here is published and no raw private log is committed. Publication of any local-only file, sanitized or not, needs his separate authorization.

## 5. Limits of reproduction from Git alone

1. **The runs cannot be re-executed from Git alone.** They need the lab (Ubuntu 24.04.5, `aarch64`, `6.8.0-155-generic`), the `a5898c1` build and a privileged loader that Daniel starts.
2. **The receiver's raw log is kept nowhere, by design.** After a successful export the harness removes the development PKI, the spool and the receiver's log. What remains of the receiver's store is the export report and the exported `events.ndjson` and `lifecycle.ndjson`, which are committed.
3. **Loader logs, check logs and TSan logs** exist only on the Mac and in the lab. Git holds their digests.
4. **Capacity event outputs and the build's binaries** exist only in the lab. Git holds their digests.
5. **Two copies, no backup.** The local-only and lab-only files are held in two places, the Mac and the lab VM. Neither is an independent backup, and the VM snapshot is not one either. If both were lost, only the digests would remain. The two copies also share one physical failure domain: the VM's disk is a file on the Mac's SSD. A private backup is Daniel's decision; nothing has been set up. A proposal is kept as a private record, not published (DEC-1D-53; DEC-1D-74, D2).

## 6. A recorded inconsistency

- **Phase 1B and 1C loader logs are tracked.** Twelve `.log` files were force-added despite `*.log`, and are public:
  - the loader logs of six Phase 1B runs and five Phase 1C runs;
  - the Phase 1C owner demonstration's `http.log`.
- **Phase 1D's are not tracked.** The loader logs hold the same kind of content (UID, capabilities, counters).
- **Nothing is changed.** Removing the earlier files from history would need a rewrite, which is not allowed. Whether to keep the Phase 1D practice, or to add the 1D loader logs as the earlier phases did, is a decision for Daniel.
