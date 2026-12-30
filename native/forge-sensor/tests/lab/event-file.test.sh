#!/usr/bin/env bash
# Tests of event-file.py (1D-P baseline): event-file.test.py, one scenario per test class.
# Portable: needs bash (3.2 or later) and python3; no lab, nothing privileged.
# Run: bash native/forge-sensor/tests/lab/event-file.test.sh
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
scenarios=(Pack Export Scan Watch Remove Manifest)
ledger_init event-file.test.sh "${scenarios[@]}"
failed=0
for scenario in "${scenarios[@]}"; do
  ledger_begin "$scenario"
  if ! python3 -I "$here/event-file.test.py" "$scenario"; then
    failed=$((failed + 1))
    ledger_failed 1
  fi
  ledger_end "$scenario"
done
printf 'event-file tests: %d of %d classes failed\n' "$failed" "${#scenarios[@]}"
[[ $failed -eq 0 ]]
