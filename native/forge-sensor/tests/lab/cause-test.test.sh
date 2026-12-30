#!/usr/bin/env bash
# Tests of cause-test.py (1D-P baseline): cause-test.test.py, one scenario per test class.
# Portable: needs bash (3.2 or later) and python3; no lab, nothing privileged.
# Run: bash native/forge-sensor/tests/lab/cause-test.test.sh
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
scenarios=(Calculation Loop Groups Check Figures)
ledger_init cause-test.test.sh "${scenarios[@]}"
failed=0
for scenario in "${scenarios[@]}"; do
  ledger_begin "$scenario"
  if ! python3 -I "$here/cause-test.test.py" "$scenario"; then
    failed=$((failed + 1))
    ledger_failed 1
  fi
  ledger_end "$scenario"
done
printf 'cause-test tests: %d of %d classes failed\n' "$failed" "${#scenarios[@]}"
[[ $failed -eq 0 ]]
