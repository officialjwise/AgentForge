#!/usr/bin/env bash
# Regression tests of the interval figures of a capacity step (capacity-health.jq; instrumentation
# proposal I-1 and I-2). Portable: needs bash (3.2 or later) and jq, nothing privileged, no lab.
# Run: bash native/forge-sensor/tests/lab/capacity-health.test.sh
#
# Fixtures are synthetic health streams with decimal-string counters, as the collector writes them:
# 1 no saturation, exact rates; 2 saturation in the middle; 3 a missing record; 4 a malformed
# counter (invalid, never zero); 5 a counter reset and an epoch change; 6 the optional delivery
# stage; 7 argument and input errors; 8 the counts at the stop; 9 leading records without kernel counters.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
filter="$here/capacity-health.jq"

command -v jq >/dev/null || {
  echo "jq not found" >&2
  exit 2
}

work="$(mktemp -d "${TMPDIR:-/tmp}/capacity-health-test.XXXXXX")"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init capacity-health.test.sh 1 2 3 4 5 6 7 8 9
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
  printf 'FAIL: %s\n' "$*" >&2
}

# rec <uptime_ms> <depth> <high_watermark> <seq_allocated> <pushed> <popped> <accepted> [acked]:
# one health record (only the members the filter reads), capacity 8, boot "b0", epoch "1".
rec() {
  jq -cn --arg up "$1" --arg depth "$2" --arg hw "$3" --arg seq "$4" --arg pushed "$5" \
    --arg popped "$6" --arg accepted "$7" --arg acked "${8-}" '
    {schema: "agentforge.sensor.health", boot_id: "b0", stream_epoch: "1",
     uptime_ns: (($up | tonumber) * 1000000 | tostring),
     counters: {queue: {capacity: "8", depth: $depth, high_watermark: $hw,
                        pushed: $pushed, popped: $popped, dropped_oldest: "0", block_timeouts: "0"},
                sink: {accepted: $accepted}},
     kernel_groups: {seq_allocated: $seq}}
    + (if $acked == "" then {} else {delivery: {batches_acked: $acked}} end)'
}

# figures <stream file> [interval_ms]: the filter's output.
figures() { jq -c -s --argjson interval_ms "${2:-1000}" -f "$filter" "$1"; }

# expect_jq <description> <jq predicate> <json>
expect_jq() {
  if jq -e "$2" >/dev/null 2>&1 <<<"$3"; then
    pass
  else
    fail "$1: $2 is not true of $3"
  fi
}

ledger_begin 1
# 1. No saturation: three records one second apart; rates are the exact differences per second.
s="$work/steady.ndjson"
{
  rec 1000 0 2 100 100 100 100
  rec 2000 1 3 1100 1100 1099 1099
  rec 3000 0 3 3100 3100 3100 3100
} >"$s"
f="$(figures "$s")"
expect_jq "steady: record counts" '.records == 3 and .valid_records == 3 and .gaps == 0' "$f"
expect_jq "steady: watermark copied as an exact string" \
  '.queue == {valid: true, label: "exact", high_watermark: "3", capacity: "8", dropped_oldest: "0", block_timeouts: "0", reached_capacity: false}' "$f"
expect_jq "steady: never at capacity" \
  '.time_at_capacity == {valid: true, label: "sampled", samples: 3, samples_at_capacity: 0, time_at_capacity_ms: 0}' "$f"
expect_jq "steady: kernel rate p50 and max" \
  '.rates.kernel_numbered == {valid: true, label: "sampled", status: "measured", intervals: 2, p50_per_second: 1000, max_per_second: 2000, skipped_leading: 0}' "$f"
expect_jq "steady: popped rate" '.rates.queue_popped.p50_per_second == 999 and .rates.queue_popped.max_per_second == 2001' "$f"
# Nearest rank over an odd number of intervals (1, 2 and 3 per second): p50 is the second, 2.
{
  rec 1000 0 1 0 0 0 0
  rec 2000 0 1 1 1 1 1
  rec 3000 0 1 3 3 3 3
  rec 4000 0 1 6 6 6 6
} >"$work/rank.ndjson"
expect_jq "nearest rank of three intervals" \
  '.rates.queue_pushed.p50_per_second == 2 and .rates.queue_pushed.max_per_second == 3' "$(figures "$work/rank.ndjson")"
expect_jq "steady: no sender, delivery not applicable" '.rates.batches_acked.status == "not_applicable"' "$f"
ledger_end 1

ledger_begin 2
# 2. Saturation in the middle: two of five samples at depth == capacity, at a 500 ms interval.
s="$work/saturated.ndjson"
{
  rec 500 1 1 10 10 10 10
  rec 1000 8 8 60 60 52 52
  rec 1500 8 8 110 110 102 102
  rec 2000 3 8 160 160 157 157
  rec 2500 0 8 210 210 210 210
} >"$s"
f="$(figures "$s" 500)"
expect_jq "saturated: watermark reached capacity" '.queue.reached_capacity == true and .queue.high_watermark == "8"' "$f"
expect_jq "saturated: two samples, 1000 ms" \
  '.time_at_capacity.samples_at_capacity == 2 and .time_at_capacity.time_at_capacity_ms == 1000 and .time_at_capacity.label == "sampled"' "$f"
expect_jq "saturated: pushed rate 100 per second" \
  '.rates.queue_pushed.p50_per_second == 100 and .rates.queue_pushed.max_per_second == 100' "$f"
ledger_end 2

ledger_begin 3
# 3. A missing record: a 2.0 s gap at a 1 s interval makes every interval figure invalid.
s="$work/gap.ndjson"
{
  rec 1000 0 1 10 10 10 10
  rec 2000 8 8 20 20 12 12
  rec 4000 0 8 40 40 40 40
} >"$s"
f="$(figures "$s")"
expect_jq "gap: counted" '.gaps == 1' "$f"
expect_jq "gap: time at capacity invalid, not zero" \
  '.time_at_capacity.valid == false and .time_at_capacity.time_at_capacity_ms == null and (.time_at_capacity.reason | test("missing sample"))' "$f"
expect_jq "gap: every rate invalid" \
  '[.rates[] | select(.status != "not_applicable") | .valid] | all(. == false)' "$f"
expect_jq "gap: watermark still exact" '.queue.valid == true and .queue.high_watermark == "8"' "$f"
# 1.4 intervals is within the tolerance: no gap.
{
  rec 1000 0 1 10 10 10 10
  rec 2400 0 1 24 24 24 24
} >"$s"
expect_jq "jitter within 1.5 intervals: no gap" '.gaps == 0 and .rates.queue_pushed.valid == true' "$(figures "$s")"
ledger_end 3

ledger_begin 4
# 4. A malformed counter: invalid with a reason, never read as zero.
s="$work/malformed.ndjson"
{
  rec 1000 0 1 10 10 10 10
  rec 2000 0 1 x20 20 20 20
  rec 3000 0 1 30 30 30 30
} >"$s"
f="$(figures "$s")"
expect_jq "malformed kernel counter: kernel series invalid" \
  '.rates.kernel_numbered == {valid: false, label: "sampled", status: "invalid", reason: "counter malformed", skipped_leading: 0}' "$f"
expect_jq "malformed kernel counter: other series measured" '.rates.queue_pushed.valid == true' "$f"
{
  rec 1000 0 1 10 10 10 10
  rec 2000 -1 1 20 20 20 20
} >"$s"
f="$(figures "$s")"
expect_jq "malformed depth: time at capacity invalid" \
  '.time_at_capacity.valid == false and .time_at_capacity.time_at_capacity_ms == null' "$f"
{
  rec 1000 0 1 10 10 10 10
  rec 2000 0 1.5 20 20 20 20
} >"$s"
expect_jq "malformed watermark in the last record: queue invalid" '.queue.valid == false' "$(figures "$s")"
# A number where the contract has a decimal string is malformed too.
rec 1000 0 1 10 10 10 10 >"$s"
jq -c '.counters.queue.pushed = 20 | .uptime_ns = "2000000000"' "$s" >>"$s.tmp"
cat "$s.tmp" >>"$s"
expect_jq "number instead of decimal string: invalid" '.rates.queue_pushed.status == "invalid"' "$(figures "$s")"
# A record that is not an object, or has no valid uptime_ns, invalidates every interval figure.
{
  rec 1000 0 1 10 10 10 10
  echo '"not a record"'
  rec 2000 0 1 20 20 20 20
} >"$s"
f="$(figures "$s")"
expect_jq "malformed record: counted, figures invalid" \
  '.records == 3 and .valid_records == 2 and .time_at_capacity.valid == false and .rates.sink_accepted.valid == false' "$f"
ledger_end 4

ledger_begin 5
# 5. A counter that goes down (a reset), and a change of stream epoch.
s="$work/reset.ndjson"
{
  rec 1000 0 1 10 10 10 10
  rec 2000 0 1 20 20 20 20
  rec 3000 0 1 5 5 5 5
} >"$s"
expect_jq "reset: counter decreased" '.rates.queue_pushed.reason == "counter decreased"' "$(figures "$s")"
{
  rec 1000 0 1 10 10 10 10
  rec 2000 0 1 10 10 9 10
} >"$s"
expect_jq "decrease by one: counter decreased" '.rates.queue_popped.reason == "counter decreased"' "$(figures "$s")"
{
  rec 1000 0 1 10 10 10 10
  rec 2000 0 1 20 20 20 20 | jq -c '.stream_epoch = "2"'
} >"$s"
f="$(figures "$s")"
expect_jq "epoch change: discontinuous" \
  '(.rates.queue_pushed.reason | test("epoch")) and .time_at_capacity.valid == false' "$f"
{
  rec 2000 0 1 10 10 10 10
  rec 2000 0 1 20 20 20 20
} >"$s"
expect_jq "time not advancing: discontinuous" '.rates.queue_pushed.reason | test("did not advance")' "$(figures "$s")"
ledger_end 5

ledger_begin 6
# 6. The optional delivery stage: measured when every record has it; invalid when some lack it.
s="$work/delivery.ndjson"
{
  rec 1000 0 1 10 10 10 10 0
  rec 2000 0 1 20 20 20 20 4
  rec 3000 0 1 30 30 30 30 10
} >"$s"
expect_jq "delivery: batches acknowledged per second" \
  '.rates.batches_acked.status == "measured" and .rates.batches_acked.p50_per_second == 4 and .rates.batches_acked.max_per_second == 6' \
  "$(figures "$s")"
{
  rec 1000 0 1 10 10 10 10 0
  rec 2000 0 1 20 20 20 20
} >"$s"
expect_jq "delivery missing in one record: invalid, not zero" \
  '.rates.batches_acked.status == "invalid" and .rates.batches_acked.reason == "counter malformed"' "$(figures "$s")"
ledger_end 6

ledger_begin 7
# 7. Argument and input errors.
s="$work/one.ndjson"
rec 1000 0 1 10 10 10 10 >"$s"
f="$(figures "$s")"
expect_jq "one record: rates invalid" '.rates.queue_pushed.reason == "fewer than two records"' "$f"
expect_jq "one record: time at capacity measured" '.time_at_capacity.valid == true and .time_at_capacity.samples == 1' "$f"
: >"$work/empty.ndjson"
expect_jq "empty stream" '.valid == false and .reason == "no health records"' "$(figures "$work/empty.ndjson")"
for bad in 0 -5 1.5 3600001; do
  expect_jq "interval $bad rejected" '.valid == false and (.reason | test("interval_ms"))' "$(figures "$s" "$bad")"
done
ledger_end 7

ledger_begin 8
# 8. at_stop (schema 1.1): the last valid record's state, identity and exact counters, copied.
stop_rec() { # stop_rec <uptime_ms> <state> <normalized> <sequenced> <exhausted> <generated>
  rec "$1" 0 1 10 10 10 10 | jq -c --arg st "$2" --arg n "$3" --arg q "$4" --arg x "$5" --arg g "$6" '
    . + {state: $st} | .counters += {normalizer: {normalized: $n},
      sequencer: {sequenced: $q, exhausted_drops: $x}, lifecycle: {generated: $g}}'
}
s="$work/stop.ndjson"
{ stop_rec 1000 running 5 7 0 2; stop_rec 2000 stopped 10023 10039 0 16; } >"$s"
f="$(figures "$s")"
expect_jq "schema 1.2" '.schema_version == "1.2"' "$f"
expect_jq "at_stop copied from the last record" '.at_stop == {valid: true, label: "exact", state: "stopped",
  boot_id: "b0", stream_epoch: "1", normalized: "10023", sequenced: "10039", exhausted_drops: "0",
  lifecycle_generated: "16"}' "$f"
{ stop_rec 1000 stopped 10023 10039 0 16; stop_rec 2000 running 5 7 0 2; } >"$s"
expect_jq "at_stop is the last record even when it is not stopped" \
  '.at_stop.state == "running" and .at_stop.lifecycle_generated == "2"' "$(figures "$s")"
{ stop_rec 1000 running 5 7 0 2; stop_rec 2000 stopped 10023 10039 0 16 | jq -c 'del(.uptime_ns)'; } >"$s"
expect_jq "a last record without a valid uptime_ns is skipped: the earlier record is taken" \
  '.at_stop.state == "running"' "$(figures "$s")"
stop_rec 1000 stopped 10023 10039 0 16 | jq -c '.counters.lifecycle.generated = 16' >"$s"
expect_jq "a counter that is not a decimal string becomes null, never zero" \
  '.at_stop.valid == true and .at_stop.lifecycle_generated == null and .at_stop.normalized == "10023"' "$(figures "$s")"
stop_rec 1000 stopped 10023 10039 0 16 | jq -c 'del(.counters.sequencer)' >"$s"
expect_jq "a missing counter becomes null" \
  '.at_stop.sequenced == null and .at_stop.exhausted_drops == null' "$(figures "$s")"
stop_rec 1000 stopped 10023 10039 0 16 | jq -c 'del(.state)' >"$s"
expect_jq "a missing state becomes null" '.at_stop.state == null' "$(figures "$s")"
rec 1000 0 1 10 10 10 10 | jq -c 'del(.uptime_ns)' >"$s"
expect_jq "no valid record: at_stop invalid" '.at_stop.valid == false' "$(figures "$s")"
ledger_end 8

ledger_begin 9
# 9. The kernel's counters are null until the hooks are attached: only leading records without them
# are left out, only of that series, and they are counted.
no_kernel() { jq -c '.kernel_groups = null'; }
{
  rec 1000 0 1 0 0 0 0 | no_kernel
  rec 2000 0 1 0 5 5 5 | no_kernel
  rec 3000 0 1 100 10 10 10
  rec 4000 0 1 300 20 20 20
} >"$s"
f="$(figures "$s")"
expect_jq "leading records without kernel counters: left out and counted" \
  '.rates.kernel_numbered == {valid: true, label: "sampled", status: "measured", intervals: 1, p50_per_second: 200, max_per_second: 200, skipped_leading: 2}' "$f"
expect_jq "leading records: the other series keep them" \
  '.rates.queue_pushed.intervals == 3 and (.rates.queue_pushed | has("skipped_leading") | not)' "$f"
{
  rec 1000 0 1 0 0 0 0 | no_kernel
  rec 2000 0 1 100 10 10 10
  rec 3000 0 1 200 20 20 20 | no_kernel
  rec 4000 0 1 300 30 30 30
} >"$s"
expect_jq "a later record without kernel counters: invalid" \
  '.rates.kernel_numbered.status == "invalid" and .rates.kernel_numbered.skipped_leading == 1' "$(figures "$s")"
{ rec 1000 0 1 0 0 0 0 | no_kernel; rec 2000 0 1 0 0 0 0 | no_kernel; } >"$s"
expect_jq "no record with kernel counters: invalid, not zero" \
  '.rates.kernel_numbered.valid == false and .rates.kernel_numbered.skipped_leading == 2' "$(figures "$s")"
{ rec 1000 0 1 0 0 0 0 | jq -c '.kernel_groups.seq_allocated = 0'; rec 2000 0 1 10 1 1 1; } >"$s"
expect_jq "a leading malformed counter is not a missing one" \
  '.rates.kernel_numbered.reason == "counter malformed" and .rates.kernel_numbered.skipped_leading == 0' "$(figures "$s")"
rec 1000 0 1 1 1 1 1 | jq -c '.counters.queue.dropped_oldest = "3" | .counters.queue.block_timeouts = 4' >"$s"
expect_jq "the queue's other counters: copied, malformed is null" \
  '.queue.dropped_oldest == "3" and .queue.block_timeouts == null' "$(figures "$s")"
ledger_end 9

printf 'capacity-health tests: %d passed, %d failed\n' "$passed" "$failed"
[[ "$failed" -eq 0 ]]
