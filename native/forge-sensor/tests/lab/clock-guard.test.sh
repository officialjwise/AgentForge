#!/usr/bin/env bash
# Regression tests of the lab's pause and clock guard (clock-guard.py; DC-SEN-049, gate decision
# report section 4, test 6). Portable: needs bash (3.2 or later), python3 and jq, no lab, no VM,
# nothing privileged. Fake VBoxManage and ssh commands stand in for the real ones; the snapshots
# are synthetic. Run: bash native/forge-sensor/tests/lab/clock-guard.test.sh
#
# Scenarios: 1 duration parsing; 2 snapshots through the fakes (and refusals); 3 a clean pair
# passes; 4 a VM state change fails; 5 a pause invisible to VirtualBox (guest monotonic behind the
# Mac's) fails; 6 a guest suspend or reboot fails; 7 the UTC guard (unsynchronized, clock step,
# offset bound), required or reported; 8 the stated uncertainty against the measured offset;
# 9 input errors.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
guard="$here/clock-guard.py"

for tool in python3 jq; do
  command -v "$tool" >/dev/null || {
    echo "$tool not found" >&2
    exit 2
  }
done

work="$(mktemp -d "${TMPDIR:-/tmp}/clock-guard-test.XXXXXX")"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init clock-guard.test.sh 1 2 3 4 5 6 7 8 9
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
  printf 'FAIL: %s\n' "$*" >&2
}

# expect_exit <expected status> <description> <command...>: runs it, output in $work/out.
expect_exit() {
  local expected=$1 description=$2 status=0
  shift 2
  "$@" >"$work/out" 2>&1 || status=$?
  if [[ $status -eq $expected ]]; then
    pass
  else
    fail "$description: exit $status, expected $expected"
    sed 's/^/  | /' "$work/out" >&2
  fi
}

# expect_line <pattern> <description>: the last command's output has a line matching it.
expect_line() {
  if grep -qE -- "$1" "$work/out"; then
    pass
  else
    fail "$2: no line matching '$1'"
    sed 's/^/  | /' "$work/out" >&2
  fi
}

judge() { python3 -I "$guard" judge "$@"; }

# A clean snapshot pair, 60 s apart, the guest 400 ms ahead of the Mac, read with a 300 us round
# trip. Every clock is a decimal string, as the guard writes them.
snapshot_json() { # <mac wall ns> <mac monotonic ns> <guest realtime ns> <guest monotonic ns>
  cat <<EOF
{"schema": "agentforge.lab.clock_snapshot", "schema_version": "1.0",
 "label": "synthetic test snapshot", "vm_name": "agentforge-lab",
 "vm_first": {"state": "running", "state_change_time": "2026-12-21T00:07:11.585000000"},
 "vm_second": {"state": "running", "state_change_time": "2026-12-21T00:07:11.585000000"},
 "exchanges": 8, "round_trips_ns": ["300000"],
 "mac_before": {"wall_ns": "$1", "monotonic_ns": "$2"},
 "mac_after": {"wall_ns": "$(($1 + 300000))", "monotonic_ns": "$(($2 + 300000))"},
 "guest": {"hostname": "agentforge-lab", "boot_id": "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6",
           "realtime_ns": "$3", "monotonic_ns": "$4", "boottime_ns": "$(($4 + 1500))",
           "adjtimex": {"clock_state": 0, "status": 8193, "unsynchronized": false,
                        "offset_ns": "-32004", "maxerror_us": "876000", "esterror_us": "0"},
           "ntp_synchronized": true, "timesyncd_offset": "-983us"}}
EOF
}
# Mac wall and guest realtime are epoch nanoseconds (above 2^53: compared exactly, as strings).
snapshot_json 1797861346000000000 274317000000000 1797861346400150000 89609000150000 \
  >"$work/before.json"
snapshot_json 1797861406000000000 274377000000000 1797861406400150000 89669000150000 \
  >"$work/after.json"

# variant <name> <file> <jq filter>: a copy of the snapshot with the filter applied.
variant() {
  jq "$3" "$2" >"$work/$1.json"
}

ledger_begin 1
for case in "-983us:-983000" "+1.25ms:1250000" "2s:2000000000" "0.5s:500000000" \
  "-1min:-60000000000" "17ns:17"; do
  text=${case%:*}
  want=${case##*:}
  got=$(python3 -I "$guard" parse-duration -- "$text" || true)
  if [[ "$got" == "$want" ]]; then pass; else fail "parse-duration $text: $got, expected $want"; fi
done
for text in "1min 2s" "abc" "1.2.3ms" ""; do
  expect_exit 1 "parse-duration '$text' is unknown" python3 -I "$guard" parse-duration -- "$text"
done
ledger_end 1

ledger_begin 2
# Fakes: VBoxManage prints a running state; ssh answers each "t" with fixed clocks and prints
# the facts on "done", as the guest script does. FAKE_HOSTNAME and FAKE_SSH_EXIT vary them.
cat >"$work/VBoxManage" <<'EOF'
#!/usr/bin/env bash
echo 'name="agentforge-lab"'
echo 'VMState="running"'
echo 'VMStateChangeTime="2026-12-21T00:07:11.585000000"'
EOF
cat >"$work/ssh" <<'EOF'
#!/usr/bin/env python3
import json, os, sys
if os.environ.get("FAKE_SSH_EXIT"):
    sys.exit(int(os.environ["FAKE_SSH_EXIT"]))
clock = 89609000000000
for line in sys.stdin:
    if line.strip() != "t":
        break
    clock += 1000
    print(json.dumps({"realtime_ns": str(1797861346000000000 + clock), "monotonic_ns": str(clock),
                      "boottime_ns": str(clock + 1500)}), flush=True)
print(json.dumps({"hostname": os.environ.get("FAKE_HOSTNAME", "agentforge-lab"),
                  "boot_id": "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6",
                  "adjtimex": {"clock_state": 0, "status": 8193, "unsynchronized": False,
                               "offset_ns": "-32004", "maxerror_us": "876000",
                               "esterror_us": "0"},
                  "ntp_synchronized": True, "timesyncd_offset": "-983us"}))
EOF
chmod +x "$work/VBoxManage" "$work/ssh"
snap() { python3 -I "$guard" snapshot --vboxmanage "$work/VBoxManage" --ssh "$work/ssh" "$@"; }
expect_exit 0 "a snapshot through the fakes" snap --out "$work/s1.json"
if jq -e '.schema == "agentforge.lab.clock_snapshot" and .exchanges == 8 and
  (.round_trips_ns | length) == 8 and .guest.monotonic_ns != null and
  .guest.hostname == "agentforge-lab" and (.mac_before.wall_ns | test("^[0-9]+$"))' \
  "$work/s1.json" >/dev/null; then
  pass
else
  fail "the snapshot's fields"
fi
if jq -e '[paths | map(tostring) | join(".") | test("(?i)server|address")] | any | not' \
  "$work/s1.json" >/dev/null; then
  pass
else
  fail "the snapshot names no time server"
fi
expect_exit 2 "an existing snapshot is never overwritten" snap --out "$work/s1.json"
export FAKE_HOSTNAME=elsewhere
expect_exit 2 "another host is refused" snap --out "$work/s2.json"
unset FAKE_HOSTNAME
if [[ ! -e "$work/s2.json" ]]; then pass; else fail "no snapshot is written for another host"; fi
export FAKE_SSH_EXIT=255
expect_exit 2 "a failed guest read is no snapshot" snap --out "$work/s3.json"
unset FAKE_SSH_EXIT
if [[ ! -e "$work/s3.json" ]]; then pass; else fail "no snapshot is written after a failed read"; fi
ledger_end 2

ledger_begin 3
expect_exit 0 "a clean pair passes" judge --before "$work/before.json" --after "$work/after.json" \
  --require-utc --stated-uncertainty-ns 876000000 --json-out "$work/judgement.json"
expect_line '^clock guard PASS' "the verdict line"
if jq -e '.verdict == "PASS" and ([.checks[] | select(.status != "PASS")] | length) == 0 and
  ([.checks[] | .name] | length) == 12' "$work/judgement.json" >/dev/null; then
  pass
else
  fail "the judgement file"
fi
expect_exit 2 "an existing judgement is never overwritten" judge --before "$work/before.json" \
  --after "$work/after.json" --json-out "$work/judgement.json"
ledger_end 3

ledger_begin 4
variant resumed "$work/after.json" \
  '.vm_first.state_change_time = "2026-12-21T13:00:00.000000000" |
   .vm_second.state_change_time = "2026-12-21T13:00:00.000000000"'
expect_exit 1 "a VM state change between the snapshots fails" judge --before "$work/before.json" \
  --after "$work/resumed.json"
expect_line '^FAIL pause/vm_state_unchanged' "the state change is named"
variant paused "$work/after.json" '.vm_second.state = "paused"'
expect_exit 1 "a VM not running at a snapshot fails" judge --before "$work/before.json" \
  --after "$work/paused.json"
expect_line '^FAIL pause/vm_running_after' "the paused state is named"
ledger_end 4

ledger_begin 5
# The guest's monotonic clock advanced 32 min less than the Mac's (run 2's case: a host sleep
# with no VirtualBox state change). Its UTC was also behind, so the offset changed too.
variant slept "$work/after.json" \
  '.guest.monotonic_ns = "87689000150000" | .guest.boottime_ns = "87689000151500" |
   .guest.realtime_ns = "1797859486400150000"'
expect_exit 1 "a pause invisible to VirtualBox fails the pause guard" judge \
  --before "$work/before.json" --after "$work/slept.json"
expect_line '^FAIL pause/guest_kept_time_with_the_mac' "the lost time is named"
# Within the tolerance (250 ms and 500 ppm of 60 s): 200 ms behind passes.
variant lagged "$work/after.json" '.guest.monotonic_ns = "89668800150000" |
  .guest.boottime_ns = "89668800151500" | .guest.realtime_ns = "1797861406200150000"'
expect_exit 0 "a lag within the tolerance passes" judge --before "$work/before.json" \
  --after "$work/lagged.json"
ledger_end 5

ledger_begin 6
variant suspended "$work/after.json" '.guest.boottime_ns = "89679000150000"'
expect_exit 1 "a guest suspend fails" judge --before "$work/before.json" \
  --after "$work/suspended.json"
expect_line '^FAIL pause/no_guest_suspend' "the suspend is named"
variant rebooted "$work/after.json" '.guest.boot_id = "11111111-2222-4333-8444-555555555555"'
expect_exit 1 "a reboot fails" judge --before "$work/before.json" --after "$work/rebooted.json"
expect_line '^FAIL pause/same_guest_boot' "the reboot is named"
ledger_end 6

ledger_begin 7
variant unsynced "$work/after.json" '.guest.ntp_synchronized = false |
  .guest.adjtimex.unsynchronized = true | .guest.adjtimex.clock_state = 5'
expect_exit 1 "an unsynchronized guest fails the required UTC guard" judge --require-utc \
  --before "$work/before.json" --after "$work/unsynced.json"
expect_line '^FAIL utc/guest_synchronized_after' "the sync state is named"
expect_exit 0 "without --require-utc the UTC guard is reported only" judge \
  --before "$work/before.json" --after "$work/unsynced.json"
expect_line '^NOTE utc/guest_synchronized_after' "reported as a note"
expect_line 'UTC guard reported only' "the verdict says so"
# A 2 s step of the guest's clock (monotonic unchanged): the offset changed.
variant stepped "$work/after.json" '.guest.realtime_ns = "1797861408400150000"'
expect_exit 1 "a clock step fails the required UTC guard" judge --require-utc \
  --before "$work/before.json" --after "$work/stepped.json"
expect_line '^FAIL utc/mac_guest_offset_stable' "the step is named"
expect_line '^FAIL utc/mac_guest_offset_bounded_after' "the offset bound is exceeded too"
variant noadj "$work/after.json" '.guest.adjtimex = null'
expect_exit 1 "an unreadable sync state is not verified" judge --require-utc \
  --before "$work/before.json" --after "$work/noadj.json"
expect_line '^NOT_VERIFIED utc/guest_synchronized_after' "named as not verified"
ledger_end 7

ledger_begin 8
expect_exit 1 "a stated uncertainty below the measured offset fails" judge --require-utc \
  --before "$work/before.json" --after "$work/after.json" --stated-uncertainty-ns 500000
expect_line '^FAIL utc/stated_uncertainty_covers_measured_offset' "the coverage is named"
expect_exit 0 "exactly the measured offset is covered" judge --require-utc \
  --before "$work/before.json" --after "$work/after.json" --stated-uncertainty-ns 983000
variant nooffset "$work/before.json" '.guest.timesyncd_offset = null | .guest.adjtimex = null'
variant nooffset2 "$work/after.json" '.guest.timesyncd_offset = null | .guest.adjtimex = null'
expect_exit 1 "no measured offset is not verified" judge --require-utc \
  --before "$work/nooffset.json" --after "$work/nooffset2.json" --stated-uncertainty-ns 983000
expect_line '^NOT_VERIFIED utc/stated_uncertainty_covers_measured_offset' "named as not verified"
ledger_end 8

ledger_begin 9
variant wrong "$work/before.json" '.schema_version = "2.0"'
expect_exit 2 "another snapshot version is an input error" judge --before "$work/wrong.json" \
  --after "$work/after.json"
expect_exit 2 "a negative stated uncertainty is an input error" judge \
  --before "$work/before.json" --after "$work/after.json" --stated-uncertainty-ns -5
expect_exit 2 "a missing file is an input error" judge --before "$work/missing.json" \
  --after "$work/after.json"
expect_exit 2 "a missing option is a usage error" judge --before "$work/before.json"
ledger_end 9

printf 'clock-guard.test.sh: %d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
