#!/usr/bin/env bash
# Tests of run-baseline.py (1D-P baseline): run-baseline.test.py, one scenario per test class.
# Portable: needs bash (3.2 or later), python3 and jq; no lab, nothing privileged.
# Run: bash native/forge-sensor/tests/lab/run-baseline.test.sh
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
scenarios=(Whole Questions Judgement Copy Ends Refusals)
ledger_init run-baseline.test.sh "${scenarios[@]}"
failed=0
for scenario in "${scenarios[@]}"; do
  ledger_begin "$scenario"
  if ! python3 -I "$here/run-baseline.test.py" "$scenario"; then
    failed=$((failed + 1))
    ledger_failed 1
  fi
  ledger_end "$scenario"
done
printf 'run-baseline tests: %d of %d classes failed\n' "$failed" "${#scenarios[@]}"
[[ $failed -eq 0 ]]
