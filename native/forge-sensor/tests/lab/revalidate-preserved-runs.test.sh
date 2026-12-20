#!/usr/bin/env bash
# Tests of the corrected harness (revalidate-preserved-run.sh) against preserved Phase 1D live runs
# and against synthetic runs (pre-merge validation plan, section 2.3; DEC-1D-59, DEC-1D-78).
# Portable: macOS and Linux, no privileges, no lab. Registered twice as a CTest test
# (native/forge-sensor/collector/CMakeLists.txt):
#
#   revalidate-preserved-runs.test.sh LAB_CHECK_BIN --private
#     forge_sensor_lab_revalidate_preserved_runs_test. The six preserved live runs, which are
#     private (DEC-1D-78, option A: the raw run records are not in the public repository). They are
#     read from AGENTFORGE_PRIVATE_EVIDENCE, the directory that holds the run directories and their
#     SHA256SUMS.lab-originals files (on the Mac and in the lab, outside the repository).
#   revalidate-preserved-runs.test.sh LAB_CHECK_BIN --fixtures
#     forge_sensor_lab_revalidate_fixture_runs_test. Synthetic smoke, signal and restart runs that
#     synthetic-run.py generates at test time in a temporary directory: the same checking code,
#     public, with no recorded data. They are labeled as fixtures (collector fixture-collector,
#     configuration version synthetic-fixture), and nothing generated is kept.
#
# Private evidence, strictly. When AGENTFORGE_PRIVATE_EVIDENCE is set, every file that a run's
# SHA256SUMS.lab-originals lists must be present and match, the local-only loader logs included,
# and their number must be the expected one; missing, altered or malformed evidence fails the
# test. When it is not set, --private prints "SKIPPED: private evidence not available (...)" and
# exits 77 before any scenario begins, which CTest reports as Skipped, never as Passed; with
# AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1 it fails instead (the Mac and lab runs before a push use it).
# CI accepts exactly the approved skips (scripts/testing/check-ctest-skips.sh).
#
#   Positive fixtures: a copy of each run, judged against its own profile, must pass every check.
#   Negative fixtures: mutated copies. Each must fail, with the FAIL line of the check that the
#   mutation breaks: an extra ERROR code, an ERROR sent, a reset in a run that injects none,
#   session counts that do not add up, a stop_drain_timeout, a loader exit other than 0, a missing
#   sensor_stop, a duplicate batch, a loss in a run without loss, a killed run that did not die of
#   SIGKILL, an unattributable reset and a summary whose 64-bit values have the wrong form for its
#   version; with the private runs also a missing crash marker or a wrong exit status of the
#   crashed receiver, a summary of the crashed receiver, a spool loss not covered exactly by its
#   markers and a recovery other than what r1 stored (receiver-outage and spool-full runs, which
#   have no synthetic counterpart).
#   Workload defects (DC-SEN-043): copies of the signal run and of the restart run (judged in the
#   lab check's killed mode) with a workload event missing, incorrect, duplicated, misattributed or
#   unexpected. Each must fail the lab check's line for that defect.
#
# The positive fixtures of the signal and restart runs must also show that the workload checks
# ran: a PASS line for each true child and for "nothing incidental", and for the restart run the
# killed mode's verdict. The scenario ledger (scripts/testing/scenario-ledger.sh) judges at exit
# that every part ran once, in order, to its end.
#
# The runs are read only, through copies in a temporary directory; their integrity is checked
# against their SHA256SUMS.lab-originals files before and after (for the synthetic runs, against
# digests taken when they were generated).
#
# Exit codes: 0 pass, 1 a check failed, 2 usage or environment error, 77 skipped (--private only,
# private evidence not configured).
set -euo pipefail

if [[ $# -ne 2 || ($2 != --private && $2 != --fixtures) ]]; then
  echo "usage: revalidate-preserved-runs.test.sh LAB_CHECK_BIN --private|--fixtures" >&2
  exit 2
fi
check_bin=$1
mode=${2#--}
if [[ $mode == private ]]; then
  evidence=${AGENTFORGE_PRIVATE_EVIDENCE:-}
  if [[ -z $evidence ]]; then
    if [[ ${AGENTFORGE_REQUIRE_LOCAL_EVIDENCE:-0} == 1 ]]; then
      echo "revalidate-preserved-runs.test: FAIL: AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1, but AGENTFORGE_PRIVATE_EVIDENCE is not set" >&2
      exit 1
    fi
    echo "SKIPPED: private evidence not available (AGENTFORGE_PRIVATE_EVIDENCE is not set; the preserved Phase 1D runs are private, DEC-1D-78)"
    exit 77
  fi
  if [[ ! -d $evidence ]]; then
    echo "revalidate-preserved-runs.test: FAIL: AGENTFORGE_PRIVATE_EVIDENCE is not a directory: $evidence" >&2
    exit 1
  fi
fi
command -v jq >/dev/null || {
  echo "revalidate-preserved-runs.test: jq is required" >&2
  exit 2
}
command -v python3 >/dev/null || {
  echo "revalidate-preserved-runs.test: python3 is required" >&2
  exit 2
}
if command -v sha256sum >/dev/null; then
  sha_check() { sha256sum -c --quiet "$@"; }
  sha_sum() { sha256sum "$@"; }
elif command -v shasum >/dev/null; then
  sha_check() { shasum -a 256 -c --quiet "$@"; }
  sha_sum() { shasum -a 256 "$@"; }
else
  echo "revalidate-preserved-runs.test: sha256sum or shasum is required" >&2
  exit 2
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
revalidate="$here/revalidate-preserved-run.sh"
temporary_root=${TMPDIR:-/tmp}
work=$(mktemp -d "${temporary_root%/}/agentforge-revalidate-XXXXXX")
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init revalidate-preserved-runs.test.sh \
  originals-before positive negative workload-defects wrong-profile local-only originals-after

fail() {
  echo "revalidate-preserved-runs.test: FAIL: $*" >&2
  exit 1
}
pass() { echo "revalidate-preserved-runs.test: ok: $*"; }

if [[ $mode == private ]]; then
  # The six runs and their profiles, in the order they were executed.
  runs="20261217T194259Z-smoke-delivery:smoke
20261217T200839Z-signal-delivery:signal
20261217T203223Z-restart-delivery:restart
20261217T214942Z-smoke-outage:receiver-outage
20261218T094947Z-smoke-spoolfull:spool-full
20261218T124646Z-file-net-delivery:file-net"
  run_count=6
  what="the six preserved runs"
  # loader.log of each run and loader-2.log of the restart run.
  expected_logs=7
else
  # Synthetic runs, generated here; each gets a synthetic loader log (and the restart run a second
  # one) so that the logs' verification and scan are exercised as with the private runs.
  evidence="$work/fixtures"
  mkdir -p -- "$evidence"
  runs="fixture-smoke:smoke
fixture-signal:signal
fixture-restart:restart"
  run_count=3
  what="the three synthetic runs"
  expected_logs=4
  for pair in $runs; do
    run=${pair%%:*}
    python3 -I "$here/synthetic-run.py" "${pair##*:}" "$evidence/$run" ||
      fail "synthetic-run.py could not generate $run"
    echo "synthetic fixture loader log: not a recorded run" >"$evidence/$run/loader.log"
    [[ ${pair##*:} == restart ]] &&
      echo "synthetic fixture loader log: not a recorded run" >"$evidence/$run/loader-2.log"
    (cd -- "$evidence/$run" && find . -type f | LC_ALL=C sort | while IFS= read -r file; do
      sha_sum "$file"
    done) >"$evidence/$run.SHA256SUMS.lab-originals"
    # Every record names the fixture's collector, and every configuration version is the fixture's.
    jq -e -s 'all(.[] | .. | objects | select(has("collector_id")) | .collector_id; . == "fixture-collector")
        and all(.[] | .. | objects | select(has("config_version")) | .config_version;
                . == null or . == "synthetic-fixture")' \
      "$evidence/$run"/*.json "$evidence/$run"/*.ndjson "$evidence/$run"/delivery/*.json >/dev/null ||
      fail "$run: a record of the synthetic run is not labeled as a fixture"
  done
fi

# verify_run DIR MANIFEST: DIR matches MANIFEST, whose lines are "<sha256>  ./<path>". Every listed
# file must be present and match, the local-only loader logs included. Prints the number of loader
# logs (./loader.log, ./loader-<n>.log) it verified; returns 1 on any mismatch, any absent file,
# an empty manifest or a line of another form.
verify_run() {
  local dir=$1 manifest=$2 logs=0 lines=0 line path
  while IFS= read -r line; do
    [[ $line =~ ^[0-9a-f]{64}\ \ (\./[^[:space:]]+)$ ]] || return 1
    path=${BASH_REMATCH[1]}
    [[ -f "$dir/$path" ]] || return 1
    [[ $path =~ ^\./loader(-[0-9]+)?\.log$ ]] && logs=$((logs + 1))
    lines=$((lines + 1))
  done <"$manifest"
  [[ $lines -gt 0 ]] || return 1
  (cd -- "$dir" && sha_check "$manifest") >/dev/null 2>&1 || return 1
  echo "$logs"
}

# verify_originals WHEN: every run still matches its SHA256SUMS.lab-originals, and the manifests
# list, and the runs hold, the expected number of loader logs.
verify_originals() {
  local pair run logs total=0
  for pair in $runs; do
    run=${pair%%:*}
    [[ -d "$evidence/$run" && -r "$evidence/$run.SHA256SUMS.lab-originals" ]] ||
      fail "$1: the run $run or its SHA256SUMS.lab-originals is missing from $evidence"
    logs=$(verify_run "$evidence/$run" "$evidence/$run.SHA256SUMS.lab-originals") ||
      fail "$1: $run does not match its SHA256SUMS.lab-originals (a file is absent, altered, or the manifest is malformed)"
    total=$((total + logs))
  done
  [[ $total -eq $expected_logs ]] ||
    fail "$1: $total loader logs listed and verified, expected $expected_logs"
  pass "$1: $what match their SHA256SUMS.lab-originals, every listed file present, the $total of $expected_logs loader logs included"
}
ledger_begin originals-before
verify_originals "before the test"
ledger_end originals-before

# --- Positive fixtures -------------------------------------------------------------------------
ledger_begin positive
positives=0
for pair in $runs; do
  run=${pair%%:*}
  profile=${pair##*:}
  cp -Rp -- "$evidence/$run" "$work/$run"
  if ! bash "$revalidate" "$check_bin" "$work/$run" "$profile" >"$work/$run.out" 2>&1; then
    fail "$run ($profile) did not pass: $(grep -E '^(FAIL|revalidate)' "$work/$run.out" || cat "$work/$run.out")"
  fi
  grep -q '^# revalidation result: PASS$' "$work/$run.out" ||
    fail "$run ($profile): no PASS result line"
  # The workload checks of DC-SEN-043 ran on the signal and restart runs.
  case $profile in
    signal | restart)
      for line in "PASS each true child" "PASS the exit-code child is observed with status 7" \
        "PASS every event has the workload's UID and cgroup" \
        "PASS exactly the expected events, nothing incidental"; do
        grep -qF -- "$line" "$work/$run.out" || fail "$run ($profile): the workload check '$line' did not run"
      done
      ;;
  esac
  if [[ $profile == restart ]]; then
    grep -qE '^LAB CHECK PASSED \([0-9]+ passed, 0 failed, [0-9]+ notes, mode killed\)$' "$work/$run.out" ||
      fail "$run ($profile): the lab check's killed mode did not pass"
  fi
  # A loader log is scanned when it is present and named in a NOTE when it is not.
  for log in loader.log loader-2.log; do
    [[ $log == loader-2.log && $profile != restart ]] && continue
    if [[ -e "$evidence/$run/$log" ]]; then
      ! grep -qF -- "NOTE $log is not in this checkout" "$work/$run.out" ||
        fail "$run ($profile): $log is present but the harness says it is not"
    else
      grep -qF -- "NOTE $log is not in this checkout" "$work/$run.out" ||
        fail "$run ($profile): $log is absent but the harness does not say so"
    fi
  done
  pass "$run ($profile): $(grep -c '^PASS' "$work/$run.out") checks pass"
  positives=$((positives + 1))
done
[[ $positives -eq $run_count ]] || fail "$positives of the $run_count runs were judged"
ledger_end positive

# --- Negative fixtures -------------------------------------------------------------------------
ledger_begin negative
# mutated RUN PROFILE WHAT EXPECTED_FAIL MUTATION...: a fresh copy of RUN, changed by the command
# MUTATION (run in the copy's directory), must fail its revalidation with a FAIL line that starts
# with EXPECTED_FAIL.
count=0
mutated() {
  local run=$1 profile=$2 what=$3 expected=$4 copy
  shift 4
  copy="$work/mutated-$count"
  count=$((count + 1))
  rm -rf -- "$copy"
  cp -Rp -- "$evidence/$run" "$copy"
  (cd -- "$copy" && "$@") || fail "$what: the mutation could not be applied"
  if bash "$revalidate" "$check_bin" "$copy" "$profile" >"$copy.out" 2>&1; then
    fail "$what: the mutated copy of $run passed"
  fi
  grep -qF -- "FAIL $expected" "$copy.out" ||
    fail "$what: expected a FAIL line '$expected', got: $(grep '^FAIL' "$copy.out" || cat "$copy.out")"
  pass "$what fails ($expected)"
}
# jq_edit FILE FILTER: rewrites FILE (in the current directory) with FILTER.
jq_edit() {
  jq -c "$2" "$1" >"$1.edited"
  mv -- "$1.edited" "$1"
}
remove_lines() { # FILE PATTERN: removes the lines of FILE that contain PATTERN.
  grep -v -- "$2" "$1" >"$1.edited" || true
  mv -- "$1.edited" "$1"
}
replace_text() { # FILE OLD NEW: replaces a fixed string on every line of FILE.
  python3 -I -c 'import sys; p, old, new = sys.argv[1:4]; s = open(p).read(); open(p, "w").write(s.replace(old, new))' "$@"
}

if [[ $mode == private ]]; then
  smoke=20261217T194259Z-smoke-delivery
  signal=20261217T200839Z-signal-delivery
  restart=20261217T203223Z-restart-delivery
  outage=20261217T214942Z-smoke-outage
  spoolfull=20261218T094947Z-smoke-spoolfull
  filenet=20261218T124646Z-file-net-delivery
else
  smoke=fixture-smoke
  signal=fixture-signal
  restart=fixture-restart
fi

mutated "$smoke" smoke "an extra ERROR code received" "(2) receiver r1" \
  jq_edit delivery/r1-summary.json '.errors_received.unknown_collector = 1'
mutated "$smoke" smoke "a reset (connection_failed) in a run that injects none" "(1) receiver r1" \
  jq_edit delivery/r1-summary.json '.sessions.started = 2 | .sessions.established = 2
    | .sessions.connections_accepted = 2 | .sessions.ended.connection_failed = 1
    | .sessions.connection_failures = 1'
mutated "$signal" signal "session counts that do not add up" "receiver r1: a receiver summary" \
  jq_edit delivery/r1-summary.json '.sessions.started += 1'
mutated "$signal" signal "a stop_drain_timeout" "(6) collector run loader" \
  jq_edit summary.json '.delivery.degraded_reasons += ["stop_drain_timeout"]'
mutated "$smoke" smoke "a loader exit other than 0" "(6) collector run loader" \
  replace_text run-summary.txt "loader_exit=0 expected=0" "loader_exit=1 expected=0"
mutated "$smoke" smoke "a missing sensor_stop" "the stream opens with sensor_start and config_loaded and closes" \
  remove_lines lifecycle.ndjson '"sensor_stop"'
mutated "$smoke" smoke "a duplicate batch" "the receiver's log holds no duplicated" \
  jq_edit delivery/export-report.json '.batches.duplicate = 1'
mutated "$restart" restart "a killed run that did not die of SIGKILL" "(7) collector run loader: killed by SIGKILL" \
  replace_text run-summary.txt "loader_exit=137 expected=137" "loader_exit=0 expected=137"
mutated "$restart" restart "a reset that a receiver summary of version 1 cannot attribute" "(8) restart (DEC-1D-57)" \
  jq_edit delivery/r1-summary.json '.sessions.ended.peer_closed -= 1 | .sessions.ended.connection_failed += 1
    | .sessions.connection_failures += 1'
# Summary 1.2 writes the 64-bit values as decimal strings: a 1.2 summary with the numbers of 1.1
# is refused (DC-SEN-038), not read as if it were 1.1.
mutated "$restart" restart "a summary 1.2 with 64-bit values as numbers" \
  "the receiver holds the stream contiguous" \
  jq_edit summary-2.json '.schema_version = "1.2"'
if [[ $mode == private ]]; then
  mutated "$filenet" file-net "an ERROR sent by the receiver" "(3) receiver r1" \
    jq_edit delivery/r1-summary.json '.errors_sent.protocol_violation = 1 | .sessions.ended.error_sent = 1
      | .sessions.ended.error_received = 0'
  mutated "$filenet" file-net "a loss in a run without loss" "the collector reports no spool or transport loss" \
    jq_edit summary.json '.delivery.spool_loss = 1'
  mutated "$outage" receiver-outage "a missing crash marker" "(7) receiver r1: exited through its crash hook" \
    rm -- delivery/r1.crashed
  mutated "$outage" receiver-outage "a wrong exit status of the crashed receiver" \
    "the receiver crashed after storing the first batch" \
    replace_text delivery-check.txt "before its ACK (exit 86)" "before its ACK (exit 1)"
  mutated "$outage" receiver-outage "a summary of the crashed receiver" "(7) receiver r1: exited through its crash hook" \
    cp -- delivery/r2-summary.json delivery/r1-summary.json
  mutated "$spoolfull" spool-full "a spool loss not covered exactly by its markers" \
    "the loss marked in the stream is the spool's" \
    jq_edit summary.json '.delivery.spool_loss += 1'
  mutated "$spoolfull" spool-full "r2 recovering other than what r1 stored" "(8) spool-full: r1 started from an empty log" \
    jq_edit delivery/r2-summary.json '.store.recovery.entries += 1'
else
  # The same two mutations as on the private file-net run, on the synthetic smoke run.
  mutated "$smoke" smoke "an ERROR sent by the receiver" "(3) receiver r1" \
    jq_edit delivery/r1-summary.json '.errors_sent.protocol_violation = 1 | .sessions.ended.error_sent = 1
      | .sessions.ended.error_received = 0'
  mutated "$smoke" smoke "a loss in a run without loss" "the collector reports no spool or transport loss" \
    jq_edit summary.json '.delivery.spool_loss = 1'
fi
expected_mutations=17
[[ $mode == fixtures ]] && expected_mutations=12
[[ $count -eq $expected_mutations ]] || fail "$count mutations were judged, expected $expected_mutations"
ledger_end negative

# --- Workload defects (DC-SEN-043) ---------------------------------------------------------------
# workload_defect DEFECT: changes the workload events of events.ndjson (in the current directory)
# against its workload.manifest: the second true child's exec removed (missing), duplicated, or
# given another cgroup (misattributed); the exit-code child's status 7 made 5 (incorrect); or an
# exec of a process the workload never started added before the last event (unexpected).
workload_defect() {
  python3 -I -c '
import json, sys
defect = sys.argv[1]
manifest = [line.split("=", 1) for line in open("workload.manifest").read().splitlines() if "=" in line]
true_pids = [int(v) for k, v in manifest if k == "true_pid"]
exit_child = [int(v) for k, v in manifest if k == "exit_child_pid"][0]
lines = open("events.ndjson").read().splitlines()
events = [json.loads(line) for line in lines]
def find(kind, pid):
    return [i for i, e in enumerate(events) if e["event_type"] == kind and e["process"]["pid"] == pid][0]
def dump(event):
    return json.dumps(event, separators=(",", ":"))
i = find("process_exec", true_pids[1])
if defect == "missing":
    del lines[i]
elif defect == "duplicated":
    lines.insert(i + 1, lines[i])
elif defect == "misattributed":
    events[i]["cgroup_id"] = "77"
    lines[i] = dump(events[i])
elif defect == "incorrect":
    j = find("process_exit", exit_child)
    assert events[j]["exit_code"] == 7 << 8, events[j]["exit_code"]
    events[j]["exit_code"] = 5 << 8
    lines[j] = dump(events[j])
elif defect == "unexpected":
    extra = dict(events[i], process=dict(events[i]["process"], pid=777))
    lines.insert(len(lines) - 1, dump(extra))
else:
    sys.exit("unknown defect " + defect)
open("events.ndjson", "w").write("\n".join(lines) + "\n")
' "$1"
}

ledger_begin workload-defects
for target in "$signal:signal" "$restart:restart"; do
  run=${target%%:*}
  profile=${target##*:}
  mutated "$run" "$profile" "$profile run: a true child's exec missing" "each true child" \
    workload_defect missing
  mutated "$run" "$profile" "$profile run: a true child's exec duplicated" "each true child" \
    workload_defect duplicated
  mutated "$run" "$profile" "$profile run: the exit-code child's status incorrect" \
    "the exit-code child is observed with status 7" workload_defect incorrect
  mutated "$run" "$profile" "$profile run: a workload event misattributed to another cgroup" \
    "every event has the workload's UID and cgroup" workload_defect misattributed
  mutated "$run" "$profile" "$profile run: an event the workload never caused" \
    "exactly the expected events, nothing incidental" workload_defect unexpected
done
ledger_end workload-defects

ledger_begin wrong-profile
# A run judged against another scenario's profile is refused as a usage error.
cp -Rp -- "$evidence/$smoke" "$work/wrong-profile"
status=0
bash "$revalidate" "$check_bin" "$work/wrong-profile" restart >/dev/null 2>&1 || status=$?
[[ $status -eq 2 ]] || fail "a run judged against another profile: expected exit 2, got $status"
pass "a run judged against another profile is refused"
ledger_end wrong-profile

# --- Local-only loader logs ----------------------------------------------------------------------
# The Phase 1D loader logs are local-only (.gitignore excludes *.log). The integrity check requires
# them: a run without them, with one altered, or with a manifest that lists none does not verify.
# The harness itself still judges a run without them, and names each absent log in a NOTE line.
ledger_begin local-only
restart_manifest="$evidence/$restart.SHA256SUMS.lab-originals"
copy="$work/local-only-absent"
cp -Rp -- "$evidence/$restart" "$copy"
rm -f -- "$copy/loader.log" "$copy/loader-2.log"
if verify_run "$copy" "$restart_manifest" >/dev/null; then
  fail "a copy of the restart run without its loader logs verifies"
fi
pass "a copy without its loader logs fails the integrity check"
if bash "$revalidate" "$check_bin" "$copy" restart >"$copy.out" 2>&1; then
  for log in loader.log loader-2.log; do
    grep -qF -- "NOTE $log is not in this checkout" "$copy.out" ||
      fail "the harness does not say that $log is absent"
  done
  pass "the harness judges the restart run without its loader logs and names both in NOTE lines"
else
  fail "the harness fails the restart run without its loader logs: $(grep -E '^(FAIL|forge_sensor)' "$copy.out" || cat "$copy.out")"
fi
copy="$work/local-only-tracked-missing"
cp -Rp -- "$evidence/$restart" "$copy"
rm -f -- "$copy/summary-2.json"
if verify_run "$copy" "$restart_manifest" >/dev/null; then
  fail "a copy without summary-2.json verifies"
fi
pass "any other absent file fails the integrity check (summary-2.json)"
copy="$work/local-only-altered"
cp -Rp -- "$evidence/$restart" "$copy"
echo "not the original loader log" >"$copy/loader.log"
if verify_run "$copy" "$restart_manifest" >/dev/null; then
  fail "a copy with an altered loader.log verifies"
fi
pass "a loader log that does not match fails the integrity check"
grep -vE '  \./loader(-[0-9]+)?\.log$' "$restart_manifest" >"$work/no-logs.manifest"
logs=$(verify_run "$evidence/$restart" "$work/no-logs.manifest") ||
  fail "the restart run does not verify against its manifest without the loader-log lines"
[[ $logs -eq 0 ]] || fail "a manifest without loader-log lines counted $logs logs"
pass "a manifest that lists no loader log verifies no log, which the expected count refuses"
copy="$work/local-only-form"
printf '%s\n' "not a checksum line" >"$copy.manifest"
mkdir -p -- "$copy"
if verify_run "$copy" "$copy.manifest" >/dev/null; then
  fail "a manifest line of another form verifies"
fi
pass "a manifest line of another form fails the integrity check"
: >"$copy.empty-manifest"
if verify_run "$copy" "$copy.empty-manifest" >/dev/null; then
  fail "an empty manifest verifies"
fi
pass "an empty manifest fails the integrity check"
ledger_end local-only

ledger_begin originals-after
verify_originals "after the test"
ledger_end originals-after
echo "revalidate-preserved-runs.test: PASS"
