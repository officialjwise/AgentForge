#!/usr/bin/env bash
# Self-test of check-ctest-skips.py (DEC-1D-78): on small synthetic CTest JUnit reports, the
# approved private-evidence skips pass and every other skip, a missing private-evidence test, a
# missing or skipped public counterpart, a skip without its reason, a failed test, an empty or
# unreadable report fail; with --private-evidence, any skip fails.
#
#   check-ctest-skips.test.sh
#
# Written for bash 3.2 (macOS /bin/bash) as well as bash 5; needs python3. Exit 0 when every check
# passes.
set -u

here=$(cd "$(dirname "$0")" && pwd)
checker="$here/check-ctest-skips.py"
command -v python3 >/dev/null || {
  echo "check-ctest-skips.test: python3 is required" >&2
  exit 2
}
work=$(mktemp -d "${TMPDIR:-/tmp}/check-ctest-skips-test.XXXXXX") || exit 2
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init check-ctest-skips.test.sh public private unreadable

failures=0
check() {
  # check DESCRIPTION EXPECTED_STATUS REPORT [OPTION]: the checker exits EXPECTED_STATUS.
  local description=$1 expected=$2 report=$3 status
  shift 3
  python3 -I "$checker" "$@" "$work/$report.xml" >"$work/$report.out" 2>&1
  status=$?
  if [ "$status" -eq "$expected" ]; then
    echo "ok: $description"
  else
    echo "FAILED: $description: exit $status, expected $expected"
    sed 's/^/  | /' "$work/$report.out"
    failures=$((failures + 1))
    ledger_failed 1
  fi
}

reason='SKIPPED: private evidence not available (AGENTFORGE_PRIVATE_EVIDENCE is not set)'
private1=forge_sensor_lab_revalidate_preserved_runs_test
private2=forge_sensor_lab_delivery_health_run5_test
public1=forge_sensor_lab_revalidate_fixture_runs_test
public2=forge_sensor_lab_delivery_health_test

passed_case() { printf '<testcase name="%s" status="run"><system-out>ok</system-out></testcase>\n' "$1"; }
skipped_case() {
  printf '<testcase name="%s" status="notrun"><skipped message="%s"/><system-out>%s</system-out></testcase>\n' \
    "$1" "${2:-SKIP_RETURN_CODE=77}" "${3:-$reason}"
}
failed_case() { printf '<testcase name="%s" status="fail"><failure message="Failed"/></testcase>\n' "$1"; }
# report NAME CASE...: writes a report whose test cases are the lines given.
report() {
  local name=$1
  shift
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<testsuite name="synthetic">'
    printf '%s\n' "$@"
    echo '</testsuite>'
  } >"$work/$name.xml"
}

ledger_begin public
report approved "$(passed_case other_test)" "$(skipped_case $private1)" "$(skipped_case $private2)" \
  "$(passed_case $public1)" "$(passed_case $public2)"
check "the two approved skips, with their counterparts passed, pass" 0 approved
grep -qF "public coverage: 3 tests passed" "$work/approved.out" || {
  echo "FAILED: the public coverage is not reported"
  failures=$((failures + 1))
  ledger_failed 1
}
report extra-skip "$(skipped_case other_test)" "$(skipped_case $private1)" "$(skipped_case $private2)" \
  "$(passed_case $public1)" "$(passed_case $public2)"
check "any other skipped test fails" 1 extra-skip
report missing-private "$(skipped_case $private1)" "$(passed_case $public1)" "$(passed_case $public2)"
check "a private-evidence test missing from the report fails" 1 missing-private
report missing-public "$(skipped_case $private1)" "$(skipped_case $private2)" "$(passed_case $public1)"
check "a public counterpart missing from the report fails" 1 missing-public
report skipped-public "$(skipped_case $private1)" "$(skipped_case $private2)" "$(passed_case $public1)" \
  "$(skipped_case $public2)"
check "a skipped public counterpart fails" 1 skipped-public
report no-reason "$(skipped_case $private1 SKIP_RETURN_CODE=77 'no reason here')" \
  "$(skipped_case $private2)" "$(passed_case $public1)" "$(passed_case $public2)"
check "a private-evidence skip without its reason line fails" 1 no-reason
report other-skip "$(skipped_case $private1 'Disabled')" "$(skipped_case $private2)" \
  "$(passed_case $public1)" "$(passed_case $public2)"
check "a private-evidence test not run for another cause fails" 1 other-skip
report failed "$(failed_case other_test)" "$(skipped_case $private1)" "$(skipped_case $private2)" \
  "$(passed_case $public1)" "$(passed_case $public2)"
check "a failed test fails" 1 failed
report duplicate "$(skipped_case $private1)" "$(skipped_case $private1)" "$(skipped_case $private2)" \
  "$(passed_case $public1)" "$(passed_case $public2)"
check "a test that appears twice fails" 1 duplicate
ledger_end public

ledger_begin private
report all-run "$(passed_case other_test)" "$(passed_case $private1)" "$(passed_case $private2)" \
  "$(passed_case $public1)" "$(passed_case $public2)"
check "with the private evidence, all four run and pass" 0 all-run --private-evidence
check "with the private evidence, the approved skips fail" 1 approved --private-evidence
report private-failed "$(failed_case $private1)" "$(passed_case $private2)" "$(passed_case $public1)" \
  "$(passed_case $public2)"
check "with the private evidence, a failed private test fails" 1 private-failed --private-evidence
report private-missing "$(passed_case $private2)" "$(passed_case $public1)" "$(passed_case $public2)"
check "with the private evidence, a missing private test fails" 1 private-missing --private-evidence
ledger_end private

ledger_begin unreadable
report empty
check "a report with no test fails" 1 empty
printf '<testsuite><testcase name="x"' >"$work/torn.xml"
check "a torn report is unreadable" 2 torn
check "an absent report is unreadable" 2 absent
ledger_end unreadable

if [ "$failures" -ne 0 ]; then
  echo "check-ctest-skips.test: $failures checks FAILED"
  exit 1
fi
echo "check-ctest-skips.test: PASS"
