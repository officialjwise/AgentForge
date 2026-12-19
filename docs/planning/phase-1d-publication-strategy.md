# Phase 1D clean publication candidate: strategy for approval

| Field | Value |
| --- | --- |
| For | Daniel's approval (DEC-1D-75). As written, nothing here was implemented. **Since implemented locally (section 16):** the branches, the candidate commits P1 to P9 and, under DEC-1D-87 and DEC-1D-88, P10. Nothing has been pushed |
| Date | 2026-12-19 |
| Remote | `origin/feat/forgesensor-transport-spool` at `a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd`, PR #17's head. The repository stays public (DEC-1D-73) |
| Private original | Local `feat/forgesensor-transport-spool`: the 28 reviewed commits from `39897f1` to `e0b4f29`, plus the records commits of 2026-12-19. They are not pushed as they stand (DEC-1D-75) |
| Tested engineering candidate | `fc23fa2a3727a17ab4ca616042dc261bac11b74c`: lab checks without privileges 869 of 869 (evidence section 18.6); targeted live run accepted (DEC-1D-72, evidence section 19) |
| Decisions applied | D1 to D5 (DEC-1D-74) |
| Status | Approved with option A and implemented locally on 2026-12-19 (DEC-1D-78 to DEC-1D-80): section 16 records what was done and where it departs from this strategy. Not pushed |
| Manifest | [phase-1d-publication-manifest.tsv](phase-1d-publication-manifest.tsv): every file changed in the private range, with its disposition under options A and B |

## 1. Summary

- **A new public branch, built from `a5898c1`.** It carries the approved engineering changes, tests, documentation and a public subset of the evidence, in new commits. It is a fast-forward of the remote head, so pushing it needs no force and no rewrite of public history.
- **The private branch stays as it is.** It is renamed and loses its upstream first, so a plain `git push` can no longer publish it by accident.
- **Engineering code identical to `fc23fa2`.** Everything outside the documentation, the evidence and an enumerated set of test files is identical to `fc23fa2`, file for file. The changes in that set only make the evidence-dependent tests work in a clean public checkout. They add no product behaviour.
- **Evidence, option A (recommended under D5).** The raw run records of the seven live delivery runs stay private. The public branch gets the harness verdicts, the independent checkers and their outputs, the build and check digests, and the SHA-256 digests of every private original.
- **Evidence, option B.** If Daniel classifies the seven runs' raw records as engineering evidence of synthetic workloads, not restricted research data, they are published too. Only the home path is replaced, with a documented derivation.
- **Tests: none is dropped.** The two tests that read the private evidence run where it exists (the Mac and the lab) and are reported as Skipped in a clean checkout, never as Passed. CI checks that exactly those two are skipped. Public tests on fixtures generated at test time cover the same checking code.
- **Revalidation.** Mac and lab checks, an artifact-digest comparison with `fc23fa2`'s lab build, and CI on the pushed head. No new live run, provided every lab artifact is byte-identical.

## 2. Branches

| Branch | Base | Purpose | Upstream |
| --- | --- | --- | --- |
| `local-only/phase-1d-original` | unchanged | The private original: the current local `feat/forgesensor-transport-spool`, renamed, every commit and object kept | None (`git branch --unset-upstream`). Never pushed |
| `publish/phase-1d` | `a5898c1` | The clean public candidate | None while it is built. Pushed only with an explicit refspec, `publish/phase-1d:feat/forgesensor-transport-spool`, after authorization |

**Order of the first steps** (all local; each is reversible):

1. `git branch -m feat/forgesensor-transport-spool local-only/phase-1d-original`, then `git branch --unset-upstream local-only/phase-1d-original`.
2. Check: `git for-each-ref --format='%(refname:short) %(upstream)' refs/heads/local-only/` shows no upstream. `git config --get-regexp '^branch\.local-only'` shows no `remote` or `merge` key.
3. `git switch -c publish/phase-1d a5898c1`.

The existing local-only branches, the `worktree-agent-*` branches and `stash@{0}` are untouched.

## 3. Commit structure of the public candidate

New commits, author name as today and the GitHub no-reply address as e-mail (D3, section 10). Each message ends with the usual trailer.

| # | Commit | Content | Source |
| --- | --- | --- | --- |
| P1 | DC-SEN-039 harness flag fix | Code, tests and build files in the state of private `991cc67` | Path-limited: `git checkout 991cc67 -- <its code, test and build paths>` |
| P2 | Harness correction before the merge | As private `8f12c3a`: session-end checks, decimal 64-bit summaries (DC-SEN-038), receiver session records (I-1), scenario C1 with the spool audit, the revalidation scripts | Path-limited from `8f12c3a` |
| P3 | Scenario ledger | As private `df407ff` | Path-limited from `df407ff` |
| P4 | DC-SEN-043 | As private `395700a` | Path-limited from `395700a` |
| P5 | C1 mapping print | As private `310b948` | Path-limited from `310b948` |
| P6 | Clean-checkout handling of the loader logs | As private `fc23fa2`. After P6 the code tree equals `fc23fa2`'s outside `docs/` | Path-limited from `fc23fa2` |
| P7 | Tests that read private evidence | New: explicit skip, public fixtures, the strict local mode, the CI skip-set check (section 6). The only engineering change against `fc23fa2` | New |
| P8 | Phase 1D live-run evidence, public subset | Option A or B (section 4) | Copied from the private branch; derivations where needed |
| P9 | Phase 1D records, public versions | Decisions, register, readiness, current state, changelog, traceability, ADR-0023, operations guide, plans, reviews, evidence README sections 9 to 19 (section 11) | Derived from the private versions, with marked changes |
| P10 | Visibility-exception amendment and log row | Section 9, after Daniel approves the wording and the push | New |

**Message of each replayed commit.** The original subject, then "Replays the code, test and build files of private commit `<sha>` without its documentation and evidence; those files are identical to that commit." The private SHAs appear only as text.

## 4. Files included and excluded

The manifest lists every one of the 314 files: the 284 files changed in `a5898c1..e0b4f29`, the 28 files of the targeted run (its 25 committed files and 3 companion files), this strategy and the manifest itself. Records changed again before the build are added to it then. Summary:

| Group | Files | Option A (recommended) | Option B |
| --- | --- | --- | --- |
| Code, tests, build (identical to `fc23fa2`) | 41 | Included, identical | Same |
| Test and CI files changed by P7 | 7, plus new fixture generators | Included, changed (section 6) | Changed less: no skip needed; the manifests account for the derived `collector.json` |
| Documentation identical to the private version, this strategy and the manifest included | 24 | Included | Same |
| Documentation in a public version | 8 | Included with marked changes (D2, links) | Same |
| Backup proposal, publication review | 2 | **Excluded, private (D2)** | Same |
| Raw run records of the seven runs: events, health, lifecycle, raw capture, export reports, loader and receiver summaries, capability reports, workload and control manifests and outputs, receiver files, `collector.json` | 150 | **Excluded, private (D5; D1 for `collector.json`)** | Included unchanged; the seven `collector.json` as sanitized derivatives (D1) |
| Harness verdicts per run: `check.txt`, `delivery-check.txt`, `run-summary.txt` | 21 | Included (validation summaries) | Same |
| Per-run companion files: lab-originals digests, independent check outputs, revalidations, fact summaries | 31 | Included | Same |
| Independent checkers (`*.jq`, `file-net-delivery-check.*`) | 8 | Included (engineering code) | Same |
| Build equivalence and lab check directories | 22 | Included (digests, status, sanitized `env.txt`) | Same |
| Loader logs, check logs, `env` originals | not in Git | Private, as today | Same |

**Read before inclusion.** Each included evidence file is read in full before P8: the fact summaries, the revalidation outputs and the harness verdicts. Any home path, address other than loopback, key material or privacy marker stops the commit. The scans of section 12 repeat this check mechanically.

**Option A or B: your classification.**

- The seven runs used synthetic workloads only, and Phase 1B and 1C published records of the same kinds.
- Whether these Phase 1D live runs are restricted research material is a D5 question only you can answer.
- Until you classify them, option A applies.

## 5. Private evidence and original digests

- **Where the originals stay.**
  - The private branch (every committed file, every version);
  - the lab (`~/agentforge-lab-runs/`, the lab checkout at `fc23fa2` and the check directories);
  - the Mac's ignored files (the loader logs, the check logs, the `env` originals).
- **A private evidence directory outside the repository (made 2026-12-19, DEC-1D-78).**
  - A private directory on the Mac (and one in the lab), filled from the private branch and verified against every `SHA256SUMS.lab-originals`.
  - The private-evidence tests read it through `AGENTFORGE_PRIVATE_EVIDENCE` (section 6).
  - It adds no independent copy: the backup decisions stay open (evidence-backup proposal, unchanged).
- **Digests published.**
  - Every run's `SHA256SUMS.lab-originals`, plus a public `SHA256SUMS` over the included files.
  - Anyone holding the originals can check them against the public digests.
- **Limit of publishing digests.** A digest of a file whose content is guessable reveals that content: an empty file, a port number, a configuration whose only unknown part is a user name already public. The seven runs' files of that kind carry nothing sensitive. Under option A, the digest of each `collector.json` is published, and the path it would confirm is the lab home path. D1 asks only to avoid introducing such paths "where practical". The other way is to leave those seven lines out of the published manifests, with a note. **Your choice; the default is to leave them out.**
- **The sanitized `env.txt` files.** They stay as committed in the private branch: derived, with `DERIVATION.txt` giving both digests and the reproducing command.

## 6. CI fixtures and regression tests

**The tests that read preserved live evidence today:**

| Test | What it reads | Scenarios |
| --- | --- | --- |
| `forge_sensor_lab_revalidate_preserved_runs_test` | All six runs at `a5898c1` and their lab-originals manifests | originals-before, positive, negative, workload-defects, wrong-profile, local-only, originals-after |
| `forge_sensor_lab_delivery_health_test`, scenario C | Run 5's `health.ndjson` | C, with seven mutations |

No other CTest test, CI step or fixture reads `docs/evidence/` (checked with `git grep` over code, scripts, CMake and workflows).

**Proposed under option A (P7):**

1. **Private-evidence tests, run where the evidence is.**
   - `forge_sensor_lab_revalidate_preserved_runs_test` and a new `forge_sensor_lab_delivery_health_run5_test` (scenario C, split out) read `AGENTFORGE_PRIVATE_EVIDENCE`.
   - When the variable is unset or the directory lacks a run, the test prints `SKIPPED: private evidence not available (<what is missing>)` and exits 77, which CTest reports as Skipped (`SKIP_RETURN_CODE 77`).
   - They run on the Mac and in the lab before every push, and the result is recorded in the evidence.
2. **The ledger wrapper's skip rule.**
   - `run-with-ledger.sh` passes exit 77 through only when the command began no scenario and printed a SKIPPED line with a reason.
   - A skip after any scenario began, or without a reason, is a failure.
   - Negative tests for both cases are added to `scenario-ledger.test.sh`.
3. **Public fixture tests of the same checking code.**
   - `forge_sensor_lab_revalidate_fixture_test` generates synthetic run directories at test time (smoke, signal, restart) into a temporary directory and runs `revalidate-preserved-run.sh` on them, with the positive, negative, workload-defect, wrong-profile and local-only scenarios.
   - Scenario C of `forge_sensor_lab_delivery_health_test` uses a generated spool-full health stream with the same seven mutations.
   - The generators label every record as a fixture (collector `fixture-collector`, configuration version `synthetic-fixture`).
   - Nothing generated is committed. A file that looks like live evidence therefore never enters the repository. This follows the in-memory records of `lab_check_test.cpp`.
4. **CI skip-set check.**
   - Each CTest job writes a JUnit report.
   - A step fails unless the skipped tests are exactly the two private-evidence tests, each with its SKIPPED reason. Any other skip, or a missing one, fails the job.
   - A skip is visible in the job log and can never count as a pass.
5. **Strict local mode** (section 14.5). With `AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1`, an absent loader log fails instead of being counted. The Mac and lab runs before a push use it.

**Under option B,** points 1 to 4 are not needed. The six runs are public, and the revalidation test keeps running in CI as today. Two changes remain: the manifests account for the derived `collector.json` (the test verifies the derivation, not the lab digest, for that one file), and point 5.

## 7. Equivalence with the tested candidate

Checks on the built candidate, before any push:

1. `git diff --stat fc23fa2 publish/phase-1d -- . ':!docs' ':!*.md'` lists exactly the files of P7 and nothing else.
2. For every directory that holds no P7 file (for example `native/forge-sensor/linux`, `receiver`, `spool`, `transport`, `sender`, `tls`, `delivery`, `ebpf`, `src`, `include`, `tools`, and `cmake/`, `packages/`): `git rev-parse fc23fa2:<dir>` equals `git rev-parse publish/phase-1d:<dir>`. Tree identity means byte identity of every file below. For the directories that hold a P7 file (`native/forge-sensor/collector`, `native/forge-sensor/tests/lab`, `scripts/testing`, `.github/workflows`), every other file is compared by blob ID.
3. Lab, without privileges, one build job, in a separate build directory (`build/linux-integration-publish`, so the `fc23fa2` build stays for rollback). All 37 artifacts are compared with `linux-integration-fc23fa2.sha256`.
   - **Expected:** all 37 identical, since P7 changes shell scripts, CMake test registration and CI files only.
   - **If any artifact differs,** the candidate is not equivalent: the difference is analysed, and a new targeted live run is needed before the merge (the precedent of evidence section 9 applies only to byte-identical builds).

## 8. Revalidation required by the changes

| Where | What | Why |
| --- | --- | --- |
| Mac | shellcheck on the changed scripts; full CTest twice: without `AGENTFORGE_PRIVATE_EVIDENCE` (exactly two Skipped) and with it plus strict mode (none skipped, all pass) | P7 changes tests |
| Mac | A clean export of the candidate (`git archive`), configured, built and tested: the CI situation | Proves the clean public checkout |
| Mac | The ledger self-test with the new skip cases; the fixture tests' own negative cases | New test logic |
| Mac | Prettier; a local link check over the changed Markdown; gitleaks and the blob scan over `a5898c1..publish/phase-1d` | P9, publication |
| Lab | Non-root build, the 37-artifact comparison, CTest in both modes | Equivalence and Linux |
| Lab | ASan and UBSan and TSan builds | Not needed if the comparison holds: no compiled test or product code changes. If C++ changes, they are needed |
| CI | All 13 jobs on the exact pushed head (DEC-OPS-03), with the skip-set check | Merge gate |
| Live | None, provided the 37 artifacts are identical | Section 7 |

## 9. Visibility exception: proposed amendment (D4)

**Not applied.** Daniel approves the exact wording first. It is applied in P10, with the push.

**Rule 2 today:**

> Evidence is committed only when it comes from synthetic workloads in `agentforge-lab` and has been read: no file content, payload, argument, environment value or real credential; lab run records stay limited to the fields already published for Phase 1B.

**Proposed rule 2, option A:**

> Evidence is committed only when it comes from synthetic workloads in `agentforge-lab` and has been read: no file content, payload, argument, environment value or real credential; lab run records stay limited to the fields already published for Phase 1B. For the Phase 1D delivery runs (DEC-1D-74, D4), the published validation summaries may also hold these fields of the synthetic delivery path, and no others: the stream identity (collector ID, boot ID, stream epoch, stream nonce); sequence numbers and ranges, loss-marked sequences included; counts of records, batches, acknowledgments, sessions, connections and errors; session end reasons and protocol ERROR codes; process exit statuses; and SHA-256 digests of the preserved originals. Raw record streams, home paths, key or certificate material and development PKI file paths stay out, and no address other than loopback is published.

**Proposed rule 2, option B:** the option A text, plus this sentence:

> The raw records of these runs may be published as committed in the lab, except that home paths are replaced by `~` in derived copies whose derivation and digests are recorded.

**Proposed log row (P10),** filled in at the push:

> | `<date>` | Phase 1D clean publication candidate `publish/phase-1d` (`<first>` to `<head>`) pushed to `feat/forgesensor-transport-spool` while public, as a fast-forward of `a5898c1`, for pull-request CI (DEC-1D-75): the engineering changes identical to `fc23fa2`, the private-evidence test gating, the public subset of the Phase 1D live-run evidence under option `<A or B>`, the public records, and this amendment of rule 2 (D4). Checks before the push: gitleaks over the range, no finding; the blob scan; the reachability checks of the publication strategy, section 12. The private original branch was not pushed. No change of visibility |

## 10. Commit e-mail (D3)

- **The candidate's commits.** P1 to P10 use GitHub's no-reply address for the account, the form `<id>+<user>@users.noreply.github.com` that already appears once in the public history, through `git -c user.email=… commit`. The existing public history is not changed.
- **Future commits (proposed, not applied).**
  - Set the repository-local `user.email` to that address.
  - In GitHub, turn on "Block command line pushes that expose my email" (exception section 5).
  - Both are Daniel's to approve. The GitHub setting is his to change.

## 11. Documentation links and traceability

- **Links to private documents.** The public versions have 16 links to the backup proposal or the publication review: 6 in the readiness report, 5 in the decisions, 2 each in the current state and the retention inventory, 1 in the register. Each becomes plain text: "(private record, not published: D2)". A link check over the changed Markdown confirms that no link points to a file absent from the candidate.
- **References to raw run files.** The evidence README and the records name run files in code spans, not links. Under option A, each section that cites a raw file adds once: "raw records private (D5); digests in `<run>.SHA256SUMS.lab-originals`".
- **Decisions.**
  - DEC-1D-56 (backup destinations), DEC-1D-68 and the evidence-retention open item keep their decisions, without destination or custody details.
  - Each changed entry carries a visible marker: "[Destination and custody details are kept in the private record (D2, DEC-1D-74).]".
  - Nothing is reworded silently. The private branch keeps the full entries.
- **Traceability.** The matrix rows for FR-SEN-011, FR-SEN-012 and the DC entries keep their evidence references. They point to the public summaries and the evidence README sections, which stay public.
- **A generic public document (D2, proposal).** `docs/operations/evidence-retention-requirements.md`, holding requirements only:
  - client-side authenticated encryption before transfer;
  - SHA-256 manifests with independently protected integrity;
  - at least two independent destinations, one offline;
  - recovery tests on each supported system;
  - credential separation and version retention.

  It names no destination, tool choice, schedule or custody. It is offered for your approval and is not part of P9 unless you approve it.

## 12. Private commits and objects stay unreachable from the public branch

A push sends the objects reachable from the pushed commit and absent from the remote. The checks, run on the built candidate before any push:

1. `git rev-list a5898c1..publish/phase-1d` lists only P1 to P10.
2. For each private commit from `39897f1` onwards, `git merge-base --is-ancestor <sha> publish/phase-1d` is false.
3. `git rev-list --objects publish/phase-1d --not a5898c1`: every blob's path is in the manifest's include set, and no path is in the exclude set.
4. **Blob identity.** A set is built of every blob SHA, all versions in the private range, of every excluded file. Its intersection with the candidate's new objects must be empty. Where it is not, the blob must also belong to a file the manifest includes, or must already be on the remote; an empty file is the typical case. Each exception is listed by SHA and path.
5. gitleaks over `a5898c1..publish/phase-1d`: no finding. The blob scan of the publication review, section 2, over the candidate's new blobs:
   - no home path, except in the derived copies under option B, and those carry `~`;
   - none of the D2 terms;
   - no key or token.
6. **Push.** `git push origin publish/phase-1d:feat/forgesensor-transport-spool`: one explicit refspec, no `--force`, `--all`, `--mirror` or `--tags`. The remote refuses anything other than a fast-forward of `a5898c1`.
7. **After the push.** `git ls-remote` gives the candidate's head. PR #17 lists only P1 to P10.

Objects of the private branch that are not reachable from the pushed commit are never sent: Git transfers by reachability, and GitHub cannot fetch from the Mac.

## 13. Rollback

| Stage | Rollback |
| --- | --- |
| While building, before any push | Delete `publish/phase-1d`. Rename `local-only/phase-1d-original` back and restore its upstream if wanted. In the lab, `git checkout --detach fc23fa2` and remove the separate build directory (Daniel removes it; Claude removes nothing built from variables). Nothing public has changed |
| After the push, before the merge | PR #17 stays a draft. A defect is fixed by a new commit. **Content found to be unsuitable after the push is already public:** a later commit can remove the file, but the history keeps it. Removal from history needs a force-push and GitHub's help, which is not authorized. This is why sections 7 and 12 are gates, not reports |
| After the merge | A revert commit on `main` through a new pull request; nothing is force-pushed |
| The private record | Never changes, so the state before the strategy can always be restored locally |

## 14. The clean-checkout loader-log exception at `fc23fa2`

### 14.1 Why it exists

- Since DEC-1D-49, the Phase 1D loader logs are local only: `*.log` is ignored. They are `loader.log` for runs 1 to 6 and `loader-2.log` for run 3, 7 files.
- Their digests are in each run's committed `SHA256SUMS.lab-originals`.
- At `77b715e` the revalidation test verified every manifest line, so it failed in a clean checkout, where the 7 logs are missing. The lab found this at `77b715e`. CI would have failed too.

### 14.2 How it works

| Place | Mechanism |
| --- | --- |
| `revalidate-preserved-runs.test.sh`, `verify_run DIR MANIFEST` | Each manifest line must have the form `<64 hex>  ./<path>`, or the run fails. A line naming `./loader.log` or `./loader-<n>.log` is skipped **only if that file is absent**, and is counted. Every other line goes to a filtered manifest checked with `sha256sum -c` (`shasum -a 256 -c` on macOS). An empty filtered manifest fails. Any other absent file fails, and so does any present file that differs, a present loader log included |
| The same script, `originals-before` and `originals-after` | Prints "the six preserved runs match … local-only loader logs absent from this checkout, so not verified here: N of 7" |
| `revalidate-preserved-run.sh`, `local_only_scan NAME` | Only for `loader.log` and `loader-2.log`, and only where the script names them: a present log is added to the lab check's `--scan` list; an absent one produces a NOTE line, "not scanned here; its digest is in the run's SHA256SUMS.lab-originals" |
| The scenario `local-only` | Proves the narrowness: run 3 without its logs verifies, with 2 counted, and the harness names both in NOTE lines. A missing `summary-2.json` fails, an altered `loader.log` fails, and a malformed manifest line fails |

### 14.3 Full local verification against a clean public checkout

| Check | Mac or lab (full) | Clean checkout at `fc23fa2` |
| --- | --- | --- |
| Digests of every preserved file | All 7 logs and all other files, e.g. 0 of 7 absent | All other files; the 7 logs counted as absent, not verified |
| The lab check's privacy-marker scan with a fresh marker | Over every output, loader logs included | Over every output except the 7 logs (NOTE lines) |
| Every other revalidation check (lab check, delivery checks, session-end and workload checks, mutations) | Run | Run, identical: none reads a loader log |

### 14.4 What is omitted, and why that is a narrow loss

- **Omitted artifacts.** The 7 loader logs, no other file.
- **Affected checks.** Two only: their digest check, and their inclusion in the fresh-marker scan. That scan uses a marker the run never saw, so it shows that the scanner works, not that the run was private. The execution-time privacy result is the original `check.txt`, which is public and verified.
- **Could missing required evidence give a false PASS?** Not for any committed file. Every committed file is verified, and the tolerance names two file names that must be absent and at the top of a run directory. A present log must match its digest.
- **The weakness.** On the Mac, where all 7 logs should exist, an accidentally deleted log is also counted, not failed. The only signal is the printed "N of 7". CTest reports Passed either way, so the scope of the pass has to be read from the PASS line.

### 14.5 Proposed correction (part of P7)

- `AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1` makes an absent loader log a failure.
- The Mac and lab runs that record evidence before a push set it.
- A new negative case shows that, in strict mode, the copy without logs fails.
- This is the only engineering change this review finds necessary in the test itself. It affects no product code.

## 15. Decisions requested

1. Approve the strategy, or name changes: the branches of section 2 and the commits of section 3.
2. Option A or B for the raw run records (D5, section 4).
3. Whether the digests of the seven `collector.json` files are published (section 5; default: left out).
4. The wording of the rule 2 amendment and its log row (section 9).
5. The no-reply address for the candidate's commits and for future commits (section 10).
6. Whether the generic retention-requirements document is added (section 11).
7. Then: authorization to implement locally (sections 2, 3, 6 to 8), with the push authorized separately afterwards.

## 16. As implemented, 2026-12-19 (DEC-1D-78 to DEC-1D-80)

Daniel approved option A and local preparation (DEC-1D-78, DEC-1D-79), strict private verification (DEC-1D-80) and the no-reply address for new commits (DEC-1D-82). He did not authorize the push. The sections above are kept as they were approved; this section records what was done and where it departs from them.

### 16.1 Branches

- `local-only/phase-1d-original`: the private original, renamed, head `7b77ab6`, 30 commits after `a5898c1`, no upstream. A repository-local `pre-push` hook (not versioned, `.git/hooks/`) refuses any ref under `local-only/` and any commit reachable from the local-only branches or the stash that is not already on a remote.
- A private recovery copy of every ref and of the ignored evidence files is kept outside the repository, with digests; it is local only and is not described further here (D2).
- `publish/phase-1d`: the candidate, built from `a5898c1`, no upstream.

### 16.2 Commits

| # | Commit | Content |
| --- | --- | --- |
| P1 | `64be495` | Code, test and build files as private `991cc67` |
| P2 | `1700502` | As private `8f12c3a` |
| P3 | `4d6c62c` | As private `df407ff` |
| P4 | `1e1fb7f` | As private `395700a` |
| P5 | `c257b5e` | As private `310b948` |
| P6 | `4a7137c` | As private `fc23fa2`. Outside `docs/` and Markdown files, the tree equals `fc23fa2`'s |
| P7 | `75e413f` | Test gating (section 16.4) |
| P8 | `da0c3bd` | The public evidence subset under option A: 82 files (section 16.3) |
| P9 | this commit | The public records (section 16.5) |
| P10 | not made | The rule 2 amendment and the log row, after Daniel approves the exact text (section 16.7) and the push |

Every commit uses the account's GitHub no-reply address as author and committer e-mail, set per command with `git -c user.email=…`; no Git configuration was changed. The existing public history is unchanged.

### 16.3 Evidence (option A)

- **Included:** the 82 files whose manifest disposition is an include: harness verdicts, independent checkers and their outputs, revalidation outputs, facts files, build-equivalence and check records, and the `SHA256SUMS.lab-originals` of every run.
- **Kept private:** the 150 raw run records, the loader logs and the two private documents (D2). The manifest's last column gives each file's final disposition.
- **Digests withheld (DEC-1D-79).** Nine lines are removed from the public copies of 13 files:
  - the `delivery/collector.json` line of each of the seven runs' `SHA256SUMS.lab-originals`;
  - in `checks-77b715e` and `checks-fc23fa2`: the `env.txt` line of `SHA256SUMS.lab-originals` and the `env.original.log` line of `SHA256SUMS`. With the published derivation, those digests would confirm a guessed home directory.

  Each check directory's `DERIVATION.txt` says that its digest of the original is withheld, and the `SHA256SUMS` lines of the two changed files are recomputed. A private record lists every removed line, with the original and public digest of each of the 13 files.
- No digest elsewhere in the repository quotes a withheld one (checked with `git grep` over every commit of the range).

### 16.4 Test gating as built (P7)

As section 6 proposed, with these names and details:

| Test | Mode | Where it runs |
| --- | --- | --- |
| `forge_sensor_lab_revalidate_preserved_runs_test` | `--private`: the seven runs from `AGENTFORGE_PRIVATE_EVIDENCE`, every listed original present and matching, 7 loader logs, 17 mutations | Mac and lab; Skipped elsewhere |
| `forge_sensor_lab_revalidate_fixture_runs_test` | `--fixtures`: synthetic smoke, signal and restart runs generated at test time by `synthetic-run.py`, 12 mutations | Everywhere |
| `forge_sensor_lab_delivery_health_run5_test` | `--preserved-run5`: scenario C on run 5's private `health.ndjson`, strictly verified against its lab digests | Mac and lab; Skipped elsewhere |
| `forge_sensor_lab_delivery_health_test` | Scenario C on a generated spool-full health stream of run 5's shape; scenario D on a synthetic smoke run | Everywhere |

- A skip is exit 77 with `SKIPPED: private evidence not available (<reason>)` as the only output, before any scenario begins. `run-with-ledger.sh --may-skip` passes it through only then; nine negative cases are in `scenario-ledger.test.sh` (scenario `skip`).
- With `AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1`, an unset variable, a missing directory, a missing loader log or any mismatch fails.
- `scripts/testing/check-ctest-skips.py` reads every CTest job's JUnit report in CI. It fails unless the skipped tests are exactly the two private-evidence tests, each skipped with exit 77 and its reason, and their public counterparts passed; with `--private-evidence` it fails on any skip. It reports public and private coverage separately. Its self-test is `scripts_check_ctest_skips_test`.
- The generators write only labelled fixtures (collector `fixture-collector`, configuration `synthetic-fixture`, kernel `0.0.0-synthetic-fixture`) and take nothing from the private records; nothing generated is committed.
- No C++ source, header or eBPF program changed.

### 16.5 Records (P9)

- The records of the private range, in their public versions: the 12 links to the two private documents (section 11 estimated 16) became plain references, and one sentence of the retention inventory names the proposal as a private record; DEC-1D-56, DEC-1D-68 and the evidence-retention open item are public versions without destination or custody details, each marked; the readiness report's Windows backup sentence points to the private record.
- New: DEC-1D-78 to DEC-1D-85; DC-SEN-045 (register 0.25); the priority sequence after Phase 1D in the roadmap; evidence README section 20 and its scope notice, with the lab records `lab-runs/checks-da0c3bd/` (12 files, none naming a home path); a note on build comparisons in linux-validation.md section 11.9; this section; the final disposition column of the manifest (`published (DEC-1D-79)`, computed from the index against the private branch, blob by blob).
- A link check over every tracked Markdown file found one broken relative link, in a file of the public history before `a5898c1` (`docs/planning/handoffs/website/website-backport.md`, to a script that is not in this repository); none points to an excluded file.

### 16.6 Departures from sections 6 to 8

- **Test name.** The fixture test is `forge_sensor_lab_revalidate_fixture_runs_test`, not `…_fixture_test`.
- **Lab private store.** The lab's private evidence directory is a copy of the Mac's, transferred as one archive and checked against its digest. The lab checkout at `fc23fa2` lacks the targeted run, so a store built from it would hold six runs, not seven.
- **Lab build directory.** Section 7 proposed a separate build directory. Absolute build paths are embedded in the Debug artifacts, so a comparison needs the same path. The recorded `fc23fa2` build was therefore kept as a copy, checked against its 37 digests, and put back afterwards.
- **The lab equivalence check did not hold as planned.** See evidence section 20. The lab's operating system upgraded its compiler, binutils and libbpf automatically on 2026-12-19, after the targeted run, so no rebuild can now reproduce the 2026-12-18 artifacts. Equivalence was established instead with two fresh builds under the same toolchain (section 20.3). The lab tests of the candidate were not run, pending Daniel's decision (section 20.5). They ran later the same day and pass in both modes (section 20.8).

### 16.7 Rule 2: the text proposed for approval (DEC-1D-81), approved with amendments (DEC-1D-87)

**Approved on 2026-12-19 with amendments (a) and (b) below and applied locally in P10 (DEC-1D-87).** The quotation below is the text as proposed, kept unchanged; the approved text is rule 2 in section 6 of the [visibility exception](../security/repository-visibility-exception.md). Section 9's option A text, refined to what option A actually publishes. Rule 2 today is quoted in section 9.

> 2. Evidence is committed only when it comes from synthetic workloads in `agentforge-lab` and has been read: no file content, payload, argument, environment value or real credential; lab run records stay limited to the fields already published for Phase 1B. For the Phase 1D delivery runs and their checks (DEC-1D-74, D4 and D5; DEC-1D-79, option A), the raw run records stay private, and the published summaries, harness verdicts, independent checkers and their outputs may also hold these fields, and no others:
>    - the stream identity: collector ID, boot ID, stream epoch and stream nonce;
>    - sequence numbers and ranges, loss-marked sequences included;
>    - counts of records, batches, acknowledgments, sessions, connections, errors and loss, and the sensor's kernel and stage counters;
>    - session end reasons, protocol ERROR codes and process exit statuses;
>    - the lab host name, kernel release and architecture; the hooks attached and the loader's effective capabilities, as the capability report states them; the counts of programs, maps and links before and after detach;
>    - the commit, the toolchain versions, the build settings and the memory and disk figures of a build or check, in a derived copy with the home directory replaced by `~` and a published derivation;
>    - SHA-256 digests of the preserved originals and of the build artifacts.
>
>    A digest is left out of the published manifests when, together with public information, it would confirm the content of its file, for example a configuration file or an environment record whose derivation is published; the private evidence manifest keeps it, and the public copy says that a line is withheld. Raw record streams, home paths, key or certificate material and development PKI file paths stay out, and no address other than loopback is published. A summary of private evidence does not present that evidence as publicly reproducible: it says which originals are private and that only their holder can check them against the published digests.

**Changes against section 9's option A text:**

1. **The raw records stay private**, stated in the rule. Section 9 left this implicit.
2. **"Summaries, harness verdicts, independent checkers and their outputs"** names what may hold the fields. Section 9 said only "validation summaries".
3. **Counts of loss, and the kernel and stage counters**, which the verdicts and facts files hold.
4. **Host, kernel, architecture, hooks, effective capabilities and detach counts**, which every `run-summary.txt` and `check.txt` holds.
5. **The build and check environment.** The commit, toolchain versions, build settings, memory and disk, only in derived copies with `~`.
6. **Digests of build artifacts**, besides those of the originals.
7. **The digest-withholding rule.** It generalizes DEC-1D-79's nine withheld lines.
8. **The reproducibility statement.** It follows the instruction not to present private evidence as publicly reproducible.

The exclusions (raw streams, home paths, key material, PKI paths, non-loopback addresses) are as in section 9.

**Amendments approved with the text (DEC-1D-87):**

- **(a) The Phase 1B fields.** "may also hold these fields, and no others:" became "may hold, besides the fields already published for Phase 1B (among them the synthetic workload's guest PIDs, cgroup IDs, UIDs and command names), these fields, and no others:". The file-net run-facts file publishes guest PIDs, a cgroup ID and the workload's command name, which the proposed wording read as excluding.
- **(b) Predictable digests.** "it would confirm the content of its file" became "it would confirm sensitive content of its file", and "Digests of files whose content is not sensitive, such as loopback port numbers and empty marker files, may stay." follows "a line is withheld."

**Scope (DEC-1D-87):** "This exception remains limited to the approved synthetic laboratory evidence and Phase 1D scope. It does not extend to future customer data, customer repositories, real production telemetry, credentials, private AI prompts, real-world investigations or unpublished restricted research evidence." The scope is recorded beside the rule in the visibility exception, not inside its text.

**Proposed log row (P10),** filled in at the push. As applied in P10, the log has two rows instead: the amendment, dated 2026-12-19, and the push, marked Pending until it occurs (DEC-1D-88). The proposal:

> | `<date>` | Phase 1D clean publication candidate `publish/phase-1d` (`64be495` to `<head>`) pushed to `feat/forgesensor-transport-spool` while public, as a fast-forward of `a5898c1`, for pull-request CI (DEC-1D-75, DEC-1D-78): code identical to `fc23fa2` outside the test gating of `75e413f`; the private-evidence test gating; the public subset of the Phase 1D live-run evidence under option A (DEC-1D-79), with nine digest lines withheld; the public records; and this amendment of rule 2 (D4, DEC-1D-81). Checks before the push: gitleaks over `a5898c1..<head>`, no finding; the blob and privacy scans; the reachability checks of section 12. The private original branch was not pushed. No change of visibility |
