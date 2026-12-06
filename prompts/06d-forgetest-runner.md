# 6D: ForgeTest

| Field | Value |
|---|---|
| ID | 6D |
| Title | ForgeTest: framework-aware test discovery, execution through the build/test connector, parsing of genuine reports, exit-status reconciliation, coverage summaries, failure artifacts, fail-fix-retest comparison and test-weakening detection |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 6 overview and exit gate](06-forgecore-ai-agents.md) |
| Prerequisites | 6B merged (harness, verification phase, tool registry); 5C build server merged (declared targets, real exit status, report artifacts); 4B merged (jobs, artifacts). 6C recommended but not required. |
| Estimated sessions | 2 (1: status taxonomy, adapters and parsers for Python, TypeScript/JavaScript and Go, reconciliation, fixtures; 2: C++ (CTest and GoogleTest), coverage summaries, comparison, weakening detection, harness integration) |
| Environment class | Local macOS with the ForgeRuntime local backend; hosted CI. No Linux lab required (C++ fixtures build with the portable toolchain from Phase 0B). |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment, real secrets in Git or fabricated results.
- Report only genuine results: a test status comes from an actual run's exit status and parsed report. Never infer success from model statements, never treat zero collected tests as success, and never weaken or delete tests to obtain a pass.
- Recorded report fixtures used in parser tests are either produced by actually running the framework on synthetic fixtures (labeled with tool versions) or hand-written malformed inputs (labeled synthetic).

## 1. Objective and outcome

When 6D is done:

- `forge_test` (Python, inside `services/agent-orchestrator`) discovers test frameworks in a workspace, proposes test targets, and runs declared targets through the 5C build server (never arbitrary commands), collecting report files as artifacts.
- Adapters parse genuine reports for Python (pytest JUnit XML), TypeScript and JavaScript (Vitest and Jest via JUnit XML or JSON reporters, Playwright JSON reporter), Go (`go test -json`) and C++ (CTest JUnit output and GoogleTest XML), into one normalized result model with per-case statuses.
- Each run result reconciles the process exit status with the parsed report and distinguishes `passed`, `failed`, `error`, `no_tests`, `timeout`, `cancelled`, `unavailable` and `inconclusive`. A run is `passed` only when both agree and at least one test executed.
- Coverage summaries (line and branch percentages when the framework produces Cobertura, lcov or Go cover profiles) are parsed and reported as measured values for the run, never as quality claims.
- Failure artifacts (assertion messages, stack traces, captured output) are bounded and redacted for model context, with full reports stored as digested artifacts.
- A comparison between a baseline run and a later run reports newly passing, still failing, newly failing and missing tests, supporting fail-fix-retest.
- Test-weakening detection flags deleted tests, added skips or focus markers, lowered thresholds, and changed test configuration, and the harness requires human approval before completing a run with such findings unless the task explicitly authorizes test changes.
- The 6B verification phase uses ForgeTest results instead of exit status alone.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  B6["6B harness and verification phase"] --> T1["6D.1 Result model and status taxonomy"]
  C5["5C build server targets and report artifacts"] --> T2
  T1 --> T2["6D.2 Adapters: pytest, Vitest/Jest, go test"]
  T2 --> T3["6D.3 Adapters: CTest and GoogleTest, Playwright JSON"]
  T2 --> T4["6D.4 Reconciliation, coverage, failure artifacts"]
  T3 --> T4
  T4 --> T5["6D.5 Baseline comparison and weakening detection"]
  T5 --> T6["6D.6 Harness integration and tools"]
  T6 --> N6F["6F end to end"]
```

Verify before starting (inspect, do not assume):

- 5C build server: target declaration in the project manifest (`reports` field), detection rules for pnpm/npm, pytest, `go test`, CTest; how report files are returned (artifact references and digests); exit status, signal and termination cause fields from 4B.
- 6B: verification phase interface, tool registry, how check results are recorded and emitted (`check.result` events).
- Toolchains available locally for fixtures: Python with pytest (via uv), Node with Vitest (website workspace already uses Vitest) and Playwright, Go, and the Phase 0B C++ toolchain (CMake, Ninja, compiler, GoogleTest via vcpkg if established). If a toolchain is missing, mark that adapter's live fixture tests BLOCKED and rely on recorded fixtures only after they are produced in an environment that has the toolchain.
- Current documentation for each framework's report formats and exit codes (pytest, Vitest, Jest, Playwright, `go test -json` via `test2json`, CTest `--output-junit`, GoogleTest `--gtest_output=xml`). Record versions and the documented exit code semantics in the ADR; do not rely on memory.
- Safe XML parser choice (for example `defusedxml`, PSF license; verify) and JSON size-limited parsing.

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 (ForgeTest row; tools paragraph "Never weaken tests to pass, invent results or confuse a command's exit status with complete coverage"; persistent scratchpad paragraph "Support real test discovery for TypeScript/JS, Python, C++, Go and extensible languages; parse native results and distinguish failed, skipped, unavailable and passed tests"; release gate), section 12 (test strategy, definition of done); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 6 overview](06-forgecore-ai-agents.md); [06b](06b-forgeharness-state-machine.md); [05c](05c-build-database-evidence-connectors.md); [04b](04b-forgeterminal-execution.md); [docs/security/threat-model.md](../docs/security/threat-model.md); SRS TST and SEC sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `sonnet` |
| Effort | `high` |
| Reason | Mostly well-specified parsing and adapter work with clear fixtures; correctness matters but the design space is narrow. |
| Lower-cost alternative | `sonnet` at `medium` for additional fixtures once adapters are merged. |
| Escalation triggers | Reconciliation ambiguities that could report a false pass, weakening heuristics with frequent false negatives on fixtures, or parser safety concerns: switch to `opus` at `high`. |
| Start | `claude --model sonnet --effort high` or `/model sonnet`, `/effort high`. |

`sonnet` needs Claude Code v2.1.284+; `opus` needs v2.1.280+. Confirm in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | Environment | Verify at implementation time |
|---|---|---|
| Python, uv, pytest | macOS, CI | From the workspace lockfile |
| Node 22, pnpm, Vitest, Jest (fixture only), Playwright | macOS, CI | Versions from lockfiles; Jest only inside a fixture repository if used |
| Go toolchain | macOS, CI | Supported version; `go test -json` |
| CMake, Ninja, C++ compiler, GoogleTest | macOS, CI | From Phase 0B presets and vcpkg manifest; CTest `--output-junit` availability depends on CMake version (verify) |
| Coverage tools | macOS, CI | coverage.py (Cobertura XML), Vitest coverage provider (lcov or Cobertura), Go cover profile, gcovr or llvm-cov for C++ (license check) |
| XML parsing | macOS, CI | `defusedxml` or equivalent hardened parser |
| Linux lab | Not used | Not applicable |

## 6. Scope and explicit exclusions

In scope: normalized result model and JSON Schema; adapter interface and six adapters (pytest, Vitest, Jest, Playwright JSON, `go test -json`, CTest/GoogleTest); discovery proposals; reconciliation rules; coverage summary parsing; failure extraction with bounds and redaction; baseline comparison; weakening detection on diffs; harness tools `tests_list`, `tests_run`, `tests_compare`; 6B verification integration; fixture repositories with seeded failures and known fixes; parser fuzzing.

Excluded: executing undeclared commands (5C rule stands; discovery only proposes); mutation testing; flaky-test quarantine policies beyond reporting framework-provided retry results; test generation by agents (Phase 7 QA agent); UI for results (Phase 11); coverage thresholds as gates (projects may declare them later; ForgeTest only reports).

## 7. Architecture and module boundaries

```text
services/agent-orchestrator/src/forge_test/
  model.py                    # TestRunResult, TestCaseResult, statuses, CoverageSummary, FailureDetail
  adapters/
    base.py                   # TestAdapter protocol: detect, propose_targets, report_globs, parse, exit_semantics
    pytest_adapter.py         # JUnit XML from --junitxml
    vitest_adapter.py         # JUnit XML or JSON reporter
    jest_adapter.py           # JUnit XML (reporter package) or --json
    playwright_adapter.py     # JSON reporter
    gotest_adapter.py         # go test -json event stream
    ctest_adapter.py          # CTest JUnit output; GoogleTest XML per binary when declared
  reconcile.py                # exit status + parsed report -> run status
  coverage.py                 # Cobertura, lcov, Go cover profile summaries
  failures.py                 # bounded extraction, redaction, stack trimming
  compare.py                  # baseline vs current comparison
  integrity.py                # test-weakening detection over diffs
  tools.py                    # tests_list, tests_run, tests_compare for the harness registry
packages/contracts/test/
  test-run-result.v1.schema.json
tests/fixtures/synthetic-repos/
  py-inventory/               # pytest; seeded failing test and known fix (patch file)
  ts-inventory/               # Vitest; seeded failure and fix
  go-inventory/               # go test; seeded failure and fix
  cpp-inventory/              # CMake + GoogleTest via the Phase 0B toolchain; seeded failure and fix
  reports/                    # recorded real reports (with tool versions) and synthetic malformed reports
```

Execution path: harness tool `tests_run(target)` -> 5C `run_tests` through the MCP gateway (policy-gated, declared target only) -> runtime job (4B) -> returns exit status, termination cause, output artifacts and report file artifacts -> `forge_test` fetches report artifacts by digest (size-limited), parses with the adapter selected from the target's declared or detected framework -> reconciles -> returns `TestRunResult` and stores it with digests.

Dependency direction: `forge_test` depends on contracts and artifact access; the harness depends on `forge_test`. Adapters do not execute processes.

## 8. Requirements

Map to FR-TST-*, NFR-TST-*, FR-SEC-*, FR-EVD-*.

Functional:

| Local ID | Requirement |
|---|---|
| 6D-F01 | Case statuses: `passed`, `failed` (assertion), `error` (setup, teardown or collection error), `skipped`, `xfailed`, `xpassed`, `flaky` (only when the framework reports a pass after retry), `not_run`, `unknown`. Each case records ID (stable: file, suite path, name, parameters), duration if reported and failure detail reference. |
| 6D-F02 | Run statuses: `passed`, `failed`, `error`, `no_tests`, `timeout`, `cancelled`, `unavailable` (framework or tool missing, detected before or during execution), `inconclusive` (exit status and report disagree in a way the adapter's documented semantics cannot explain). |
| 6D-F03 | Reconciliation rules (per adapter, with documented exit semantics): `passed` only if the exit status indicates success, the report exists and parses, at least one case executed, and no case is `failed` or `error`; `no_tests` when the framework reports none collected (for example pytest's documented "no tests collected" exit status) or the report has zero executed cases; missing or unparsable report with a success exit status yields `inconclusive` (never `passed`); failures in the report with a success exit status yield `inconclusive`; a failing exit status with an all-passing report yields `failed` with reason `NONZERO_EXIT_WITH_PASSING_REPORT` (for example coverage threshold or teardown errors), and the raw values are preserved. Termination causes from 4B (`timeout`, `cancel_*`, `oom_killed`, `worker_shutdown`) override to `timeout`, `cancelled` or `error`. |
| 6D-F04 | Discovery: detect frameworks from repository files (for example `pyproject.toml` or `pytest.ini` pytest configuration, `package.json` scripts and Vitest or Jest configs, `playwright.config.*`, `go.mod` with `_test.go` files, `CMakeLists.txt` with `enable_testing` or `add_test`) and propose manifest targets with report flags. Proposals are suggestions returned to the user or agent; running them requires declaration in the manifest or a policy-approved ad hoc target through 5C. |
| 6D-F05 | Report handling: report files are fetched as artifacts with SHA-256; size limit 20 MiB per report (configurable); XML parsed with a hardened parser (no external entities, no DTD expansion); JSON parsed with size and depth limits; `go test -json` parsed as a bounded line stream. |
| 6D-F06 | Coverage summaries: when declared report paths include coverage outputs, parse totals (lines covered and valid, branches covered and valid where present) and per-file totals for changed files only; output is labeled `measured_coverage` with tool and version; absence is `not_measured`. |
| 6D-F07 | Failure details: for each failed or errored case, extract message, type, a trimmed stack (default 40 frames, project frames first), and captured stdout and stderr excerpts; each detail bounded (default 4 KiB) and the total for model context bounded (default 50 failures, 64 KiB); redaction applied; full content remains in the artifact. |
| 6D-F08 | Comparison: `compare(baseline, current)` keyed by stable case ID returns `newly_passing`, `still_failing`, `newly_failing`, `missing_in_current`, `new_in_current`, and summary counts; renamed cases appear as missing plus new (no guessing). |
| 6D-F09 | Weakening detection over the run's diff relative to the task's base revision: deleted test files or test functions; added skip markers (for example `pytest.mark.skip`, `pytest.skip(`, `it.skip`, `describe.skip`, `test.skip`, `xit`, `t.Skip(`, `GTEST_SKIP`, `DISABLED_` test name prefix); added focus markers (`it.only`, `describe.only`, `test.only`, `fit`, `fdescribe`); changes to test selection configuration (pytest `addopts`, `testpaths`, `--deselect`, `-k` in scripts, Vitest or Jest include and exclude patterns, `testPathIgnorePatterns`, CTest labels or exclusions, Go build tags on test files); lowered coverage thresholds; removed test steps in CI workflow files; executed case count decreased between baseline and current runs of the same target. |
| 6D-F10 | Weakening findings have kind, file, line, evidence snippet (bounded) and severity (`block_completion` for deletions, skips, focus and selection changes; `review` for assertion value changes detected as edits in test files alongside implementation edits). Findings with `block_completion` move verification to `needs_attention` with `TEST_INTEGRITY_REVIEW` unless the task's declared scope authorizes test modifications, and even then they are listed in the PR body. |
| 6D-F11 | Harness tools: `tests_list()` (declared targets and discovery proposals), `tests_run(target, filter?)` (filters only if the adapter supports a safe argv filter form; filtered runs are labeled partial and cannot satisfy verification), `tests_compare(baseline_run_id, current_run_id)`. |
| 6D-F12 | Verification integration: 6B verification requires a full, unfiltered run of each declared check target with run status `passed`; `inconclusive`, `no_tests`, `unavailable` and filtered runs never satisfy verification. |
| 6D-F13 | Results storage: `TestRunResult` persisted (harness or a `test` schema, per ADR) with tenant scope, linked to the step, job ID, report artifact digests, adapter name and version, tool versions if reported, and reconciliation reason. |
| 6D-F14 | Extensibility: adding a language requires an adapter implementing the protocol plus fixtures; unsupported frameworks yield `unavailable` with a reason, not a guess. |

Nonfunctional:

| Local ID | Target |
|---|---|
| 6D-N01 | Parser correctness: 100 percent of recorded real report fixtures (at least 3 per adapter, including pass, fail, error and skip cases) parse to the expected normalized results. |
| 6D-N02 | Reconciliation matrix: every combination of exit category (success, test failure, internal error, usage error, no tests, signal, timeout) and report state (absent, malformed, empty, all pass, some fail) per adapter maps to the documented status; no combination yields `passed` unless rule 6D-F03 holds (table-driven test). |
| 6D-N03 | Parser safety: XML bombs, external entity references, oversized files, deeply nested JSON and invalid UTF-8 are rejected within 2 s and 200 MiB memory, without crashing the harness (fuzz and adversarial corpus). |
| 6D-N04 | Fail-fix-retest on each synthetic fixture: baseline run shows the seeded failing case `failed`; after applying the known fix patch, the case is `passed` and comparison lists it in `newly_passing`; results from real executions on the local backend. |
| 6D-N05 | Weakening detection: on a corpus of at least 30 labeled diffs (weakening and benign), 100 percent of weakening cases in the deletion, skip, focus and selection categories are flagged; false positives on benign cases are reported (not hidden) with counts. |
| 6D-N06 | Parsing throughput: a 10,000-case JUnit report parses within 3 s on the Mac (measured). |

## 9. Contracts, domain model, serialization and versioning

```python
class TestRunResult(BaseModel):
    schema_version: Literal[1] = 1
    run_id: UUID                 # harness run
    step_id: UUID
    job_id: UUID                 # 4B job
    target: str                  # manifest target name
    filtered: bool
    adapter: str                 # e.g. "pytest-junit/1"
    framework_version: str | None
    status: RunStatus
    reconciliation_reason: str   # stable code, e.g. "EXIT_OK_REPORT_OK"
    exit: ExitInfo               # exit_code | signal, termination_cause from 4B
    counts: Counts               # executed, passed, failed, error, skipped, xfailed, xpassed, flaky, not_run
    cases_ref: ArtifactRef       # full normalized case list stored as an artifact
    failures: list[FailureDetail]  # bounded
    coverage: CoverageSummary | Literal["not_measured"]
    report_artifacts: list[ArtifactRef]   # with sha256
    started_at: datetime
    ended_at: datetime
```

Stable case ID: `<adapter>:<file or package>::<suite path>::<name>[<params>]`, normalized for path separators; adapters document their construction. Contract versioning: `test-run-result.v1.schema.json`; additive fields only; new statuses require v2 because consumers branch on them.

Exit semantics are recorded per adapter in a table in the ADR, populated from current documentation at implementation time (for example pytest documents distinct exit statuses for failures, interruption, internal error, usage error and no tests collected; other frameworks differ). Adapters whose frameworks do not distinguish categories by exit status rely on the report and mark ambiguous cases `inconclusive`.

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control |
|---|---|---|
| Spoofing | Test code writes a fake passing report | Reconciliation with exit status; report path declared in the manifest and fetched by digest from the job's artifacts; weakening detection on report-path or reporter configuration changes; residual risk documented (code under test can lie to its own framework) |
| Tampering | Agent edits tests to pass | Weakening detection, approval before completion, PR body disclosure |
| Repudiation | Unclear which run proved a fix | Results linked to job, step, artifacts and digests; comparisons recorded |
| Information disclosure | Secrets in test output sent to the model | Redaction in failure extraction; full output only in access-controlled artifacts |
| Denial of service | Report bombs | Hardened parsers, size and time limits (6D-N03) |
| Elevation | Discovery proposals executed without approval | Proposals never run directly; 5C rejects undeclared targets |

Residual risk statement for docs: a test suite controlled by untrusted code can be manipulated to report false results; ForgeTest reduces but cannot remove this risk, and reviews plus independent CI remain necessary.

## 11. Evidence, audit and forensic impacts

Each test run yields an evidence-relevant record (`source_type = forge_test`) linking job ID (runtime record with exit status and output digests), report artifact digests, adapter version, reconciliation reason, counts and comparison results. Weakening findings and their approval or override decisions are recorded. These records support the Phase 6 gate item "actual fail-fix-retest" with digests rather than narrative.

## 12. Ordered implementation steps

1. Inspect prerequisites; read framework docs; record versions and exit semantics; plan.
2. ADRs: status taxonomy and reconciliation rules; results storage location; weakening detection policy and approval rule.
3. Implement the result model, schema and contract tests.
4. Create the synthetic fixture repositories (Python, TypeScript, Go first), each with a seeded failing test, a known fix patch and a project manifest declaring report outputs.
5. Generate recorded real reports by running the fixtures locally; commit them with tool versions; write malformed synthetic reports.
6. Implement pytest, Vitest, Jest, Playwright and Go adapters; reconciliation; failure extraction; coverage parsing.
7. Add the C++ fixture with the Phase 0B toolchain and implement the CTest and GoogleTest adapter (mark BLOCKED if the toolchain is unavailable and record why).
8. Implement comparison and weakening detection with the labeled diff corpus.
9. Integrate tools and the 6B verification phase; scenario tests with mock provider scripts performing fail-fix-retest.
10. Measure NFRs; docs, traceability, notices, changelog; open PR.

## 13. Error handling, retries, idempotency, concurrency, performance and recovery

- Test runs change only workspace files (reports, caches) and no external state; they are classified `idempotent_write` in the 6B registry and may be re-run after a crash with the same step key. Every execution is recorded separately, so a re-run is visible.
- Missing report files after a run: status per 6D-F03; the harness surfaces the reason to the model (for example misconfigured reporter) instead of guessing.
- Parser exceptions are caught per report; one bad report does not discard other reports of the same run; the run becomes `inconclusive` when any declared report fails to parse.
- Concurrency: test runs in one workspace are serialized by default (shared files); parallel runs only for targets declared independent in the manifest.

## 14. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | Each adapter on recorded real reports (6D-N01); reconciliation table (6D-N02); failure extraction bounds and redaction; coverage parsers; comparison | macOS, CI |
| Security and fuzz | 6D-N03 corpus; property-based generation of JUnit-like XML and `go test -json` streams | macOS, CI |
| Integration | Fixture repositories executed through 5C build server and local backend; baseline, apply fix patch, rerun, compare (6D-N04) | Local backend (trusted execution), real framework runs |
| Integrity | 6D-N05 labeled diff corpus; harness scenario where the scripted model adds a skip marker and completion is blocked pending approval | Mock provider, local backend |
| Performance | 6D-N06 | macOS, recorded |

C++ fixture results are labeled with the toolchain and platform used (macOS portable build). If GoogleTest or the C++ toolchain is unavailable, those rows are BLOCKED with the reason.

## 15. Reproducible commands (placeholders until code exists)

```bash
uv sync --frozen
uv run pytest services/agent-orchestrator/tests/forge_test -m "not live_provider"
# Regenerate recorded real reports (developer action, results committed with versions):
uv run --directory tests/fixtures/synthetic-repos/py-inventory pytest --junitxml=reports/junit.xml || true
pnpm --dir tests/fixtures/synthetic-repos/ts-inventory exec vitest run --reporter=junit --outputFile=reports/junit.xml || true
(cd tests/fixtures/synthetic-repos/go-inventory && go test -json ./... > reports/go-test.json) || true
(cd tests/fixtures/synthetic-repos/cpp-inventory && cmake --preset dev && cmake --build --preset dev --parallel 1 && ctest --preset dev --output-junit ctest-junit.xml) || true
uv run pytest services/agent-orchestrator/tests/integration -k forge_test
```

The `|| true` suffixes only allow capturing reports from intentionally failing fixtures; the real exit status must still be recorded alongside each generated report.

## 16. CI, documentation and traceability updates

CI: ForgeTest unit, fuzz and integration jobs; fixture jobs for Python, TypeScript and Go; C++ fixture job where the toolchain exists in CI (otherwise NOT RUN with reason). Docs: `docs/architecture/module-map.md`, `docs/security/threat-model.md` (report spoofing, test weakening), `docs/api/conventions.md` (result contract), `DEVELOPMENT.md` (fixtures and report regeneration), `docs/traceability/matrix.md` (FR-TST-*), `THIRD_PARTY_NOTICES.md` (parsers, coverage tools), `CHANGELOG.md`, ADRs, planning records.

## 17. Acceptance criteria and definition of done

- [ ] 6D-F01 to 6D-F14 implemented with tests; 6D-N01 to 6D-N06 measured and recorded.
- [ ] No path yields `passed` without agreement of exit status and parsed report with at least one executed case.
- [ ] Fail-fix-retest demonstrated on each available fixture language with real runs; C++ status recorded (PASS or BLOCKED with reason).
- [ ] Weakening detection blocks completion pending approval in the scenario test.
- [ ] 6B verification uses ForgeTest results; filtered runs cannot satisfy verification.
- [ ] Docs, traceability, changelog updated; CI green; PR merged or blocker reported.

## 18. Review, rollback and known limitations

Review focus: reconciliation table completeness, stable case IDs, hardened parsing, weakening patterns per language, approval rule integration. Rollback: revert the PR; 6B falls back to exit-status verification labeled as such. Known limitations: heuristic weakening detection (pattern-based, may miss obfuscated changes); coverage is reported only as provided by tools; frameworks beyond the six adapters are `unavailable`; a malicious test suite can still misreport its own results.

## 19. Owner decisions to surface

Whether tasks may ever authorize test modifications without per-run approval (proposal: only with explicit scope in the task and disclosure in the PR); whether coverage drops should block completion when a project declares thresholds (proposal: report only in Phase 6); preferred C++ coverage tool after license review (to be decided, owner).

## 20. Git delivery

Branch `feat/forgetest`. PR template with requirement IDs and labeled results. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 6D boundary.

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-6d-forgetest.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record framework and tool versions, exit semantics table location, fixture fail-fix-retest results per language, weakening corpus results with false-positive counts, measured NFRs, owner decisions, PR URL, merge SHA and the next prompt ([6E](06e-forgebrowser-web-tools.md) if not done, otherwise [6F](06f-cli-alpha-end-to-end.md)).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/06-forgecore-ai-agents.md and prompts/06d-forgetest-runner.md completely. Execute only 6D (ForgeTest result model and status taxonomy, adapters for pytest, Vitest, Jest, Playwright, go test and CTest/GoogleTest parsing genuine reports, exit-status reconciliation where nothing passes without agreement, bounded redacted failure details, coverage summaries, baseline comparison for fail-fix-retest, test-weakening detection with approval before completion, and 6B verification integration), validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 6D boundary. No Coolify VPS access, paid resources, public deployment or real secrets.
