#!/usr/bin/env bash
# Runs a test script that uses the scenario ledger (scenario-ledger.sh) and accepts it only with
# positive evidence that every scenario declared HERE ran and passed. CTest and CI call scripts
# through it, so that the expected scenarios are declared twice, independently: in the script's
# ledger_init and where the test is registered. A script that drops a scenario from both its body
# and its own list still fails here.
#
#   run-with-ledger.sh [--may-skip] 'SCENARIO ...' -- COMMAND [ARG...]
#
# It passes (exit 0) only when all of these hold:
#   - the command exits 0;
#   - the last non-empty line of its output is the ledger's OK line, and its list of scenarios is
#     exactly the declared list, in order (an OK line printed earlier, by a nested script, does
#     not count);
#   - no line reports a ledger failure;
#   - bash printed no warning about a here-document closed by the end of the file (the failure
#     that let scenarios D to H of delivery-lib.test.sh go unrun once, 2026-12-18). Bash 4 and
#     later print that warning; bash 3.2 (macOS /bin/bash) prints nothing, and there the ledger's
#     own verdict is the only evidence.
# Otherwise it prints why and exits 1; 2 on a usage error. The command's output (standard output
# and standard error together) is passed through as it is written.
#
# Skips. A test that reads private evidence (DEC-1D-78: kept out of the public repository) may be
# registered with --may-skip. Exit status 77 is then passed through, as CTest's SKIP_RETURN_CODE,
# only when all of these hold:
#   - no scenario began (no "ledger: begin" line) and the ledger printed no verdict;
#   - the last non-empty line is "SKIPPED: private evidence not available (REASON)", REASON not
#     empty, and no other line starts with "SKIPPED:".
# Any other exit 77, and every exit 77 without --may-skip, is a failure: a test cannot skip after
# it began, nor without saying why. CI checks separately that the tests skipped are exactly the
# approved ones (scripts/testing/check-ctest-skips.sh).
#
# Written for bash 3.2 (macOS /bin/bash) as well as bash 5.
set -u

may_skip=0
if [ "$#" -gt 0 ] && [ "$1" = "--may-skip" ]; then
  may_skip=1
  shift
fi
if [ "$#" -lt 3 ] || [ "$2" != "--" ]; then
  echo "usage: run-with-ledger.sh [--may-skip] 'SCENARIO ...' -- COMMAND [ARG...]" >&2
  exit 2
fi
read -r -a names <<<"$1"
if [ "${#names[@]}" -eq 0 ]; then
  echo "run-with-ledger.sh: no scenario declared" >&2
  exit 2
fi
declared="${names[*]}"
count=${#names[@]}
shift 2

output=$(mktemp "${TMPDIR:-/tmp}/run-with-ledger.XXXXXX") || exit 2
trap 'rm -f -- "$output"' EXIT

"$@" 2>&1 | tee "$output"
status=${PIPESTATUS[0]}

verdict() {
  echo "run-with-ledger: FAIL: $*"
  exit 1
}

last=$(grep -v '^[[:space:]]*$' "$output" | tail -n 1)
if [ "$status" -eq 77 ] && [ "$may_skip" -eq 1 ]; then
  grep -q '^ledger: begin ' "$output" && verdict "the command exited 77 (skip) after a scenario began"
  grep -q '^SCENARIO LEDGER' "$output" && verdict "the command exited 77 (skip) after the ledger's verdict"
  [ "$(grep -c '^SKIPPED:' "$output")" -eq 1 ] ||
    verdict "the command exited 77 (skip) without exactly one SKIPPED line"
  case "$last" in
    "SKIPPED: private evidence not available ("?*")") ;;
    *) verdict "the command exited 77 (skip) without a reason as its last line (last line: $last)" ;;
  esac
  echo "run-with-ledger: skipped, no scenario ran: $last"
  exit 77
fi
[ "$status" -eq 0 ] || verdict "the command exited $status"
if grep -q 'here-document at line [0-9]* delimited by end-of-file' "$output"; then
  verdict "bash reports a here-document closed by the end of the file: the rest of the script did not run"
fi
if grep -q '^SCENARIO LEDGER FAIL' "$output"; then
  verdict "the scenario ledger reports a failure"
fi
case "$last" in
  "SCENARIO LEDGER OK ("*"): $count of $count scenarios ran once, in order, to their end and passed: $declared") ;;
  "SCENARIO LEDGER OK ("*) verdict "the ledger's scenarios are not the declared ones ($declared): $last" ;;
  *) verdict "the output does not end with the scenario ledger's OK line (last line: $last)" ;;
esac
echo "run-with-ledger: verified: $count declared scenarios ran once, in order, and passed: $declared"
exit 0
