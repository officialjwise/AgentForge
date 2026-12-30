#!/usr/bin/env bash
# Tests of the repeated measurement (1D-P.1): h0-repeat.test.py, one scenario per test class.
# Portable: needs bash (3.2 or later) and python3; no lab, nothing privileged.
# Run: bash native/forge-sensor/tests/lab/h0-repeat.test.sh
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
scenarios=(Order Verdict Records Series Build Mac Final)
ledger_init h0-repeat.test.sh "${scenarios[@]}"
failed=0
for scenario in "${scenarios[@]}"; do
  ledger_begin "$scenario"
  if ! python3 -I "$here/h0-repeat.test.py" "$scenario"; then
    failed=$((failed + 1))
    ledger_failed 1
  fi
  ledger_end "$scenario"
done
printf 'h0-repeat tests: %d of %d classes failed\n' "$failed" "${#scenarios[@]}"
[[ $failed -eq 0 ]]
