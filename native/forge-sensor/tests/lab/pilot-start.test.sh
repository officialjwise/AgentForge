#!/usr/bin/env bash
# Tests of pilot-start.py and pilot-records.py (1D-P): pilot-start.test.py, one scenario per test class.
# Portable: needs bash (3.2 or later), jq and python3; no lab, nothing privileged.
# Run: bash native/forge-sensor/tests/lab/pilot-start.test.sh
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
scenarios=(Readings Conditions Quiet Rehearsal AfterFaults Records)
ledger_init pilot-start.test.sh "${scenarios[@]}"
failed=0
for scenario in "${scenarios[@]}"; do
  ledger_begin "$scenario"
  if ! python3 -I "$here/pilot-start.test.py" "$scenario"; then
    failed=$((failed + 1))
    ledger_failed 1
  fi
  ledger_end "$scenario"
done
printf 'pilot-start tests: %d of %d classes failed\n' "$failed" "${#scenarios[@]}"
[[ $failed -eq 0 ]]
