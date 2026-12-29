#!/usr/bin/env bash
# The bursts before the rehearsal of a pilot day: 100,000 opens as fast as possible with delivery, first
# with a ring of 4194304 bytes, then smaller, until one loses records and every loss is counted. The Mac
# judges each burst before anything else runs. Started by pilot-start.py in its terminal in the lab;
# privileged commands are those of run-file-net.sh, printed before sudo asks for the password.
#
# After each burst it prints one line
#   [pilot-burst] request ring=<bytes> exit=<status> run_dir=<dir> answer=<file>
# and waits up to --timeout-s (600) for the answer file, whose first line decides:
#   go     records were lost, and counted and scored as such: the bursts are done
#   next   nothing was lost: the next smaller ring; after 262144 the bursts have failed
#   stop   a fault: the bursts have failed
# Exit codes: 0 go; 1 failed or no answer; 2 usage.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
confirm_host="" build_dir="" timeout_s=600
while [[ $# -ge 2 ]]; do
  case "$1" in
    --confirm-host) confirm_host="$2" ;;
    --build-dir) build_dir="$2" ;;
    --timeout-s) timeout_s="$2" ;;
    *) break ;;
  esac
  shift 2
done
if [[ $# -ne 0 || -z "$confirm_host" || -z "$build_dir" || ! "$timeout_s" =~ ^[1-9][0-9]{0,3}$ ]]; then
  echo "usage: $0 --confirm-host <hostname> --build-dir <dir> [--timeout-s <1..9999>]" >&2
  exit 2
fi

log="$(mktemp "${TMPDIR:-/tmp}/pilot-burst.XXXXXX")"
trap 'rm -f -- "$log"' EXIT
for ring in 4194304 1048576 262144; do
  status=0
  bash "$here/run-file-net.sh" --confirm-host "$confirm_host" --mode file-net-capacity --delivery \
    --format json --burst-opens 100000 --ring-bytes "$ring" --build-dir "$build_dir" 2>&1 | tee "$log" || status=$?
  run_dir="$(sed -n 's/^\[harness\] run directory: //p' "$log" | head -n 1)"
  [[ -d "$run_dir" ]] || { echo "[pilot-burst] no run directory; exit $status"; exit 1; }
  answer="$run_dir/burst-judge.txt"
  echo "[pilot-burst] request ring=$ring exit=$status run_dir=$run_dir answer=$answer"
  end=$((SECONDS + timeout_s))
  until [[ -s "$answer" ]]; do
    [[ "$SECONDS" -lt "$end" ]] || { echo "[pilot-burst] no answer"; exit 1; }
    sleep 0.2
  done
  decision="$(head -n 1 "$answer")"
  echo "[pilot-burst] ring=$ring: $decision"
  case "$decision" in
    go) exit 0 ;;
    next) ;;
    *) exit 1 ;;
  esac
done
echo "[pilot-burst] no burst lost a record, not even with the smallest ring"
exit 1
