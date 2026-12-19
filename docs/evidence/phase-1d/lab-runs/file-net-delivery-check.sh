#!/usr/bin/env bash
# Independent check of Phase 1D live run 6: `run-file-net.sh --mode file-net --delivery` at
# a5898c1. Not part of the lab harness. Written on 2026-12-18, before run 6's output was seen, and
# committed before the run.
#
# Reads a run directory (on the lab or a copy on the Mac; no privilege; writes nothing) and prints
# one PASS or FAIL line per check, INFO lines, then "VERDICT PASS" or "VERDICT FAIL":
#   - the inputs exist and are not empty;
#   - file-net-delivery-check.jq on the summary, export report, r1's summary, health, lifecycle,
#     events, both manifests, capability report and redaction policy;
#   - privacy: none of the five marker prefixes the harness plants (af-lab-argv-, af-lab-env-,
#     af-lab-name-, af-lab-content-, af-lab-payload-) in any file of the run directory, as text
#     or as hexadecimal (the raw capture holds record bytes in hexadecimal);
#   - the development PKI, the spool and the receiver's log are gone, and no key file remains;
#   - from the harness's run-summary.txt: commit a5898c1, a clean checkout, the mode, loader exit
#     status 0, the markers planted (carried, not re-evaluated), and the detach counts.
# The verdict is PASS only when the jq checker ran to completion, printed at least one PASS line
# and no FAIL line, and every check made here passed. A checker that prints nothing fails.
#
# Usage: bash file-net-delivery-check.sh <run-dir>
# Exit codes: 0 every check passed; 1 a check failed or an input could not be read; 2 usage.
# FILE_NET_DELIVERY_CHECK_JQ may name another jq program; only the self-test uses it.
set -u -o pipefail

expected_commit=a5898c1176852c2d174f8ea4e71c6a61b8ebb0bd
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
program="${FILE_NET_DELIVERY_CHECK_JQ:-$here/file-net-delivery-check.jq}"

if [[ $# -ne 1 || ! -d "$1" ]]; then
  echo "usage: $0 <run-dir>" >&2
  exit 2
fi
run="$1"
failed=0

check() {
  # check NAME STATUS: STATUS 0 prints PASS, anything else FAIL.
  if [[ "$2" -eq 0 ]]; then
    echo "PASS $1"
  else
    echo "FAIL $1"
    failed=1
  fi
}

inputs=(summary.json export-report.json delivery/r1-summary.json health.ndjson lifecycle.ndjson
  events.ndjson workload.manifest.json control.manifest.json capability-report.json
  redaction-policy.json run-summary.txt)
missing=""
for input in "${inputs[@]}"; do
  [[ -f "$run/$input" && -s "$run/$input" ]] || missing+=" $input"
done
if [[ -z "$missing" ]]; then
  check "inputs: the ${#inputs[@]} files exist and are not empty" 0
else
  check "inputs: the ${#inputs[@]} files exist and are not empty (missing or empty:$missing)" 1
fi

# The jq checks. Its output is kept only when jq ran to completion; then it must hold at least one
# PASS line and no FAIL line.
jq_status=0
jq_out=""
if [[ -z "$missing" ]]; then
  jq_out="$(jq -n -r --slurpfile c "$run/summary.json" --slurpfile x "$run/export-report.json" \
    --slurpfile r1 "$run/delivery/r1-summary.json" --slurpfile h "$run/health.ndjson" \
    --slurpfile l "$run/lifecycle.ndjson" --slurpfile e "$run/events.ndjson" \
    --slurpfile m "$run/workload.manifest.json" --slurpfile cm "$run/control.manifest.json" \
    --slurpfile cap "$run/capability-report.json" --slurpfile pol "$run/redaction-policy.json" \
    -f "$program")" || jq_status=$?
else
  jq_status=1
fi
if [[ $jq_status -eq 0 ]]; then
  [[ -z "$jq_out" ]] || printf '%s\n' "$jq_out"
  if ! grep -q '^PASS ' <<<"$jq_out"; then
    check "the jq checker printed at least one PASS line" 1
  fi
  if grep -q '^FAIL ' <<<"$jq_out"; then
    failed=1
  fi
else
  check "the jq checker ran to completion (jq exit $jq_status)" 1
fi

# Privacy markers, as text and as hexadecimal, in every file of the run directory.
patterns=()
for prefix in af-lab-argv- af-lab-env- af-lab-name- af-lab-content- af-lab-payload-; do
  patterns+=(-e "$prefix" -e "$(printf '%s' "$prefix" | od -An -tx1 | tr -d ' \n')")
done
hits="$(grep -rliF "${patterns[@]}" -- "$run")"
scan_status=$?
if [[ $scan_status -eq 1 ]]; then
  check "privacy: none of the five marker prefixes in any file of the run directory, as text or hexadecimal" 0
elif [[ $scan_status -eq 0 ]]; then
  check "privacy: none of the five marker prefixes in any file of the run directory, as text or hexadecimal (found in: $(tr '\n' ' ' <<<"$hits"))" 1
else
  check "privacy: the marker scan ran (grep exit $scan_status)" 1
fi

# The keys and the stores were removed after the export.
keys="$(find "$run" \( -name '*.key' -o -name '*.pem' -o -name '*.p12' \) -print)"
find_status=$?
if [[ $find_status -eq 0 && -z "$keys" && ! -e "$run/delivery/pki" && ! -e "$run/delivery/spool" &&
  ! -e "$run/delivery/receiver" ]]; then
  check "the development PKI, the spool and the receiver's log are gone; no key file remains" 0
else
  check "the development PKI, the spool and the receiver's log are gone; no key file remains (found:$([[ -e "$run/delivery/pki" ]] && printf ' pki')$([[ -e "$run/delivery/spool" ]] && printf ' spool')$([[ -e "$run/delivery/receiver" ]] && printf ' receiver') $(tr '\n' ' ' <<<"$keys"))" 1
fi

# The harness's own record. These values are the harness's; the detach line recomputes its
# verdict from the counts the harness recorded from bpftool.
summary_txt="$run/run-summary.txt"
field() { sed -n "s/^$1=//p" "$summary_txt" 2>/dev/null | head -n 1; }
status=1
if [[ "$(field mode)" == "file-net" && "$(field delivery)" == "1" &&
  "$(field commit)" == "$expected_commit" && "$(field uncommitted_paths)" == "0" &&
  "$(field loader_exit)" == "0 expected=0" && "$(field markers_planted_by_workload)" == "1" ]]; then
  status=0
fi
check "harness record (carried): mode file-net with delivery, commit a5898c1 with a clean checkout, loader exit 0, markers planted by the workload" "$status"
before="$(sed -n 's/^detach before: af_programs=\([0-9]*\) af_maps=\([0-9]*\) links=\([0-9]*\)$/\1 \2 \3/p' "$summary_txt" 2>/dev/null)"
after="$(sed -n 's/^detach after:  af_programs=\([0-9]*\) af_maps=\([0-9]*\) links=\([0-9]*\)$/\1 \2 \3/p' "$summary_txt" 2>/dev/null)"
status=1
if [[ -n "$before" && -n "$after" ]]; then
  read -r _ _ before_links <<<"$before"
  read -r after_progs after_maps after_links <<<"$after"
  if [[ "$after_progs" == 0 && "$after_maps" == 0 && "$after_links" == "$before_links" ]]; then
    status=0
  fi
fi
check "detach, from the harness's bpftool counts: no af_ program or map after the run, and the link count back to the baseline" "$status"
echo "INFO harness: $(grep -E '^(result|checker_exit|delivery_checks_exit|detach_ok)=' "$summary_txt" 2>/dev/null | tr '\n' ' ')"

if [[ $failed -eq 0 && $jq_status -eq 0 ]] && grep -q '^PASS ' <<<"$jq_out"; then
  echo "VERDICT PASS"
  exit 0
fi
echo "VERDICT FAIL"
exit 1
