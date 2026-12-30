#!/usr/bin/env bash
# Regression tests of the capacity sweep's classification (capacity-classify.jq) and adaptive
# rate search (capacity-lib.sh). Portable: needs bash (3.2 or later) and jq, nothing privileged,
# no lab. Run: bash native/forge-sensor/tests/lab/capacity-lib.test.sh
#
# Covers the 422ac47 defect (decimal-string counters compared with the number 0, so every step
# was lossy and the search went downward), the 60fb75a defect (jq's `//` turned the generator's
# met flag false into null, then true), nonzero counters at each stage, malformed or missing
# counters, trailing kernel loss that is not visible as sequence gaps, the stage identities, the
# pacing decision (capacity-workload.jq, capacity-pacing.jq) and the search decisions. Fixtures are synthetic; the two burst shapes reproduce the counters of
# the 422ac47 baseline sweep (4 MiB JSON burst and 256 KiB pretty burst).
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=native/forge-sensor/tests/lab/capacity-lib.sh
. "$here/capacity-lib.sh"

command -v jq >/dev/null || {
  echo "jq not found" >&2
  exit 2
}

work="$(mktemp -d "${TMPDIR:-/tmp}/capacity-lib-test.XXXXXX")"
# The scenario ledger judges at exit that every section ran once, in order, to its end, with no
# failed check: a run that stops early with status 0 cannot pass (scripts/testing/scenario-ledger.sh).
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init capacity-lib.test.sh 1 2 3 4 5 6 7 8 9 10 11
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
  printf 'FAIL: %s\n' "$*" >&2
}

# A lossless 1000 per second step for 30 s (schema 1.1), counters as decimal strings.
base_json='{
  "schema": "agentforge.sensor.lab_capacity_step", "schema_version": "1.1",
  "requested_rate_per_second": 1000, "achieved_rate_per_second": 1000,
  "workload_met_requested_rate": true,
  "file_records_stored": "30020", "file_records_delivered": "30020",
  "file_records_emitted_by_kernel": "30020", "records_numbered_by_kernel": "30025",
  "records_accepted_by_sink": "30025", "file_records_lost_in_kernel": "0",
  "kernel_seq_gaps": "0", "queue_dropped": "0", "sink_rejected": "0", "received": "30025",
  "reconciliation_ok": true,
  "sensor_counters": {
    "kernel_groups": {
      "seq_allocated": "30025", "recursion_misses": "0",
      "file": {"stored": "30020", "store_failed": "0", "emitted": "30020",
               "rb_reserve_failed": "0"},
      "network": {"emitted": "0", "rb_reserve_failed": "0", "track_failed": "0"}
    },
    "kernel_counters": {"emitted": "5", "rb_reserve_failed": "0"},
    "source_counters": {"received": "30025", "dropped_at_source": "0", "malformed": "0"},
    "pipeline": {"parser_accepted": "30025", "parser_rejected": "0", "filtered": "0",
                 "dropped_by_policy": "0", "normalize_failed": "0", "sequenced": "30025",
                 "queue_dropped": "0", "sink_accepted": "30025", "sink_rejected": "0"},
    "undelivered_at_stop": "0", "kernel_seq_gaps": "0",
    "reconciliation": {"kernel": true, "file_group": true, "network_group": true,
                       "sequence_allocation": true, "kernel_to_userspace": true,
                       "pipeline": true},
    "degraded_reasons": []
  }
}'

# fixture <jq filter applied to the base>: writes a new step file and prints its path. It runs in
# a command substitution, so the name comes from mktemp, not from a counter.
fixture() {
  local file
  file="$(mktemp "$work/step.XXXXXX")"
  jq "$1" <<<"$base_json" >"$file"
  printf '%s\n' "$file"
}

# expect_class <name> <expected class> <step file> [reason substring]
expect_class() {
  local name="$1" want="$2" file="$3" reason="${4:-}" got class
  got="$(capacity_classify "$file")"
  class="$(jq -r .class <<<"$got")"
  if [[ "$class" != "$want" ]]; then
    fail "$name: class $class, expected $want ($got)"
    return 0
  fi
  if [[ -n "$reason" ]] && ! jq -e --arg r "$reason" '[.reasons[] | contains($r)] | any' \
    <<<"$got" >/dev/null; then
    fail "$name: no reason containing '$reason' ($got)"
    return 0
  fi
  pass
}

sc='.sensor_counters'

ledger_begin 1
# 1. The 422ac47 defect: decimal-string zero counters are loss-free.
expect_class "decimal-string zeros are loss-free" loss_free "$(fixture .)"
got="$(capacity_classify "$(fixture .)")"
if jq -e '.reasons == [] and .counters.queue_dropped == 0 and .counters.sink_accepted == 30025' \
  <<<"$got" >/dev/null; then pass; else fail "loss-free record has reasons or wrong counters: $got"; fi

ledger_end 1

ledger_begin 2
# 2. Nonzero counters at each stage, with the identities kept, are lossy with the stage named.
expect_class "file reservation failures" lossy "$(fixture "$sc.kernel_groups.seq_allocated = \"30030\" |
  $sc.kernel_groups.file.rb_reserve_failed = \"5\" | $sc.source_counters.dropped_at_source = \"5\" |
  $sc.kernel_seq_gaps = \"5\"")" "kernel reservation failures (file)"
expect_class "network reservation failures" lossy "$(fixture "$sc.kernel_groups.seq_allocated = \"30027\" |
  $sc.kernel_groups.network.rb_reserve_failed = \"2\" | $sc.source_counters.dropped_at_source = \"2\" |
  $sc.kernel_seq_gaps = \"2\"")" "kernel reservation failures (network)"
expect_class "process reservation failures" lossy "$(fixture "$sc.kernel_groups.seq_allocated = \"30026\" |
  $sc.kernel_counters.rb_reserve_failed = \"1\" | $sc.source_counters.dropped_at_source = \"1\" |
  $sc.kernel_seq_gaps = \"1\"")" "kernel reservation failures (process)"
expect_class "queue drops" lossy "$(fixture "$sc.pipeline.queue_dropped = \"7\" |
  $sc.pipeline.sink_accepted = \"30018\"")" "queue drops"
expect_class "sink rejections" lossy "$(fixture "$sc.pipeline.sink_rejected = \"3\" |
  $sc.pipeline.sink_accepted = \"30022\"")" "sink rejections"
expect_class "parser rejections" lossy "$(fixture "$sc.pipeline.parser_accepted = \"30024\" |
  $sc.pipeline.parser_rejected = \"1\" | $sc.pipeline.sequenced = \"30024\" |
  $sc.pipeline.sink_accepted = \"30024\"")" "parser rejections"
expect_class "undelivered at stop" lossy "$(fixture "$sc.kernel_groups.seq_allocated = \"30029\" |
  $sc.undelivered_at_stop = \"4\" | $sc.source_counters.dropped_at_source = \"4\"")" \
  "undelivered at stop"
expect_class "file calls not stored" lossy "$(fixture "$sc.kernel_groups.file.store_failed = \"2\"")" \
  "file calls not stored"
expect_class "recursion misses" lossy "$(fixture "$sc.kernel_groups.recursion_misses = \"1\"")" \
  "recursion misses"
expect_class "records filtered in the pipeline never reach the sink" lossy \
  "$(fixture "$sc.pipeline.filtered = \"5\" | $sc.pipeline.sequenced = \"30020\" |
  $sc.pipeline.sink_accepted = \"30020\"")" "sink accepted != records numbered by the kernel"

ledger_end 2

ledger_begin 3
# 3. Trailing kernel loss: lost after the last delivered record of its CPU, so not a gap. It
#    must be lossy from the reservation failures alone.
f="$(fixture "$sc.kernel_groups.seq_allocated = \"30028\" |
  $sc.kernel_groups.file.rb_reserve_failed = \"3\" | $sc.source_counters.dropped_at_source = \"3\" |
  $sc.kernel_seq_gaps = \"0\"")"
expect_class "trailing kernel loss without gaps" lossy "$f" \
  "trailing kernel loss not visible as sequence gaps"
got="$(capacity_classify "$f")"
if jq -e '.counters.trailing_kernel_loss_not_seen_as_gaps == 3' <<<"$got" >/dev/null; then pass; else
  fail "trailing loss not counted: $got"
fi

ledger_end 3

ledger_begin 4
# 4. The two burst shapes of the 422ac47 baseline.
f="$(fixture "
  $sc.kernel_groups.seq_allocated = \"20025\" | $sc.kernel_groups.file.stored = \"20020\" |
  $sc.kernel_groups.file.emitted = \"11800\" | $sc.kernel_groups.file.rb_reserve_failed = \"8220\" |
  $sc.source_counters.received = \"11805\" | $sc.source_counters.dropped_at_source = \"8220\" |
  $sc.kernel_seq_gaps = \"8220\" | $sc.pipeline.parser_accepted = \"11805\" |
  $sc.pipeline.sequenced = \"11805\" | $sc.pipeline.queue_dropped = \"4104\" |
  $sc.pipeline.sink_accepted = \"7701\"")"
expect_class "4 MiB JSON burst: kernel loss and queue drops" lossy "$f" "queue drops"
got="$(capacity_classify "$f")"
if jq -e '(.reasons | index("kernel reservation failures (file)")) != null and
  .counters.file_emitted == 11800 and .counters.sink_accepted == 7701' <<<"$got" >/dev/null; then
  pass
else
  fail "4 MiB burst: kernel emission and sink acceptance not kept apart: $got"
fi
f="$(fixture "
  $sc.kernel_groups.seq_allocated = \"20025\" | $sc.kernel_groups.file.stored = \"20020\" |
  $sc.kernel_groups.file.emitted = \"1815\" | $sc.kernel_groups.file.rb_reserve_failed = \"18205\" |
  $sc.kernel_counters.emitted = \"2\" | $sc.kernel_counters.rb_reserve_failed = \"3\" |
  $sc.source_counters.received = \"1817\" | $sc.source_counters.dropped_at_source = \"18208\" |
  $sc.kernel_seq_gaps = \"18192\" | $sc.pipeline.parser_accepted = \"1817\" |
  $sc.pipeline.sequenced = \"1817\" | $sc.pipeline.sink_accepted = \"1817\"")"
expect_class "256 KiB pretty burst: 16 trailing losses" lossy "$f" "trailing kernel loss"
got="$(capacity_classify "$f")"
if jq -e '.counters.trailing_kernel_loss_not_seen_as_gaps == 16 and
  .counters.kernel_reserve_failed_total == 18208' <<<"$got" >/dev/null; then pass; else
  fail "pretty burst: trailing loss or reservation total wrong: $got"
fi

ledger_end 4

ledger_begin 5
# 5. Malformed or missing counters are invalid, never loss-free.
for bad in '0' '-1' '"-1"' '"1e3"' '"01"' '""' 'null' '" 0"' '"0x0"' '"1.5"' \
  '"123456789012345678901"' '"abc"' 'true'; do
  expect_class "queue_dropped = $bad is invalid" invalid \
    "$(fixture "$sc.pipeline.queue_dropped = $bad")" "pipeline.queue_dropped"
done
expect_class "missing kernel reservation counter" invalid \
  "$(fixture "del($sc.kernel_groups.file.rb_reserve_failed)")" "file.rb_reserve_failed"
expect_class "missing process counters" invalid "$(fixture "del($sc.kernel_counters)")" \
  "kernel_counters.rb_reserve_failed"
expect_class "missing sensor counters (schema 1.0 record)" invalid "$(fixture "del($sc)")" \
  "missing or not a decimal string"
expect_class "reconciliation false" invalid \
  "$(fixture "$sc.reconciliation.kernel_to_userspace = false")" "reconciliation.kernel_to_userspace"
expect_class "reconciliation missing" invalid "$(fixture "del($sc.reconciliation)")" \
  "reconciliation missing"
expect_class "reconciliation empty" invalid "$(fixture "$sc.reconciliation = {}")" \
  "reconciliation missing"
printf 'not json' >"$work/garbage.json"
expect_class "record not JSON" invalid "$work/garbage.json" "not valid JSON"
: >"$work/empty.json"
expect_class "record empty" invalid "$work/empty.json" "not valid JSON"
expect_class "record absent" invalid "$work/absent.json" "not valid JSON"

ledger_end 5

ledger_begin 6
# 6. Broken stage identities are invalid, even when every loss counter is zero.
expect_class "numbered != received + dropped" invalid \
  "$(fixture "$sc.kernel_groups.seq_allocated = \"30030\"")" "kernel numbered"
expect_class "dropped != reservation failures + undelivered" invalid \
  "$(fixture "$sc.kernel_groups.seq_allocated = \"30027\" | $sc.source_counters.dropped_at_source = \"2\" |
  $sc.kernel_seq_gaps = \"2\"")" "dropped at source != kernel reservation failures"
expect_class "gaps exceed drops" invalid "$(fixture "$sc.kernel_seq_gaps = \"1\"")" \
  "sequence gaps exceed"
expect_class "sequenced != sink + queue + rejected" invalid \
  "$(fixture "$sc.pipeline.sink_accepted = \"30024\"")" "sequenced != sink accepted"

ledger_end 6

ledger_begin 7
# 7. The adaptive search, with simulated steps. outcome_* decide each simulated step.
outcome_loss_from=0   # rates at or above this are lossy (0: never)
outcome_unmet_from=0  # rates at or above this miss the requested rate (0: never)
outcome_invalid_at=0  # this rate gives an invalid record (0: never)
outcome_failed_at=0   # this rate fails its checks (0: never)
outcome_shortfall=0   # met steps achieve this much less than requested (within 5 %)
capacity_step() {
  local rate="$3"
  capacity_step_met=1
  capacity_step_achieved=$((rate - outcome_shortfall))
  if [[ "$outcome_unmet_from" -gt 0 && "$rate" -ge "$outcome_unmet_from" ]]; then
    capacity_step_met=0
    capacity_step_achieved=$((outcome_unmet_from - 1))
  fi
  if [[ "$rate" -eq "$outcome_failed_at" ]]; then
    capacity_step_class=failed
  elif [[ "$rate" -eq "$outcome_invalid_at" ]]; then
    capacity_step_class=invalid
  elif [[ "$outcome_loss_from" -gt 0 && "$rate" -ge "$outcome_loss_from" ]]; then
    capacity_step_class=lossy
  else
    capacity_step_class=loss_free
  fi
}

# expect_search <name> <status> <best> <first bad> <reason> <steps> [best achieved]
expect_search() {
  local name="$1"
  capacity_search 262144 json
  local got="status=$search_status best=$search_best first_bad=$search_first_bad reason=$search_first_bad_reason steps=[$search_steps]"
  local want="status=$2 best=$3 first_bad=$4 reason=$5 steps=[$6]"
  if [[ "$got" != "$want" ]]; then
    fail "$name: got $got, expected $want"
    return 0
  fi
  if [[ -n "${7:-}" && "$search_best_achieved" != "$7" ]]; then
    fail "$name: best achieved $search_best_achieved, expected $7"
    return 0
  fi
  pass
}
reset_outcomes() {
  outcome_shortfall=0
  outcome_loss_from=0
  outcome_unmet_from=0
  outcome_invalid_at=0
  outcome_failed_at=0
}

capacity_rates="1000 5000 20000 100000"
capacity_bisect=3

reset_outcomes
outcome_loss_from=7000
expect_search "rises until loss, then bisects upward from the best rate" bounded 6875 8750 lossy \
  "1000 5000 20000 12500 8750 6875" 6875

reset_outcomes
expect_search "no loss at any rate: no bisection" no_loss_up_to_highest_rate 100000 0 "" \
  "1000 5000 20000 100000" 100000

reset_outcomes
outcome_loss_from=600
expect_search "loss at the lowest rate: bisects below it" bounded 500 625 lossy "1000 500 750 625"

reset_outcomes
outcome_unmet_from=15000
expect_search "unmet rate stops the rise like loss" bounded 14375 16250 unmet_rate \
  "1000 5000 20000 12500 16250 14375" 14375

reset_outcomes
outcome_loss_from=15000
outcome_unmet_from=15000
expect_search "lossy and unmet" bounded 14375 16250 lossy_and_unmet \
  "1000 5000 20000 12500 16250 14375" 14375

# The achieved rate reported is the best step's own measurement, not its request.
reset_outcomes
outcome_unmet_from=13000
outcome_shortfall=3
expect_search "achieved rate of the best step" bounded 12500 14375 unmet_rate \
  "1000 5000 20000 12500 16250 14375" 12497
reset_outcomes
outcome_invalid_at=5000
expect_search "invalid record aborts the search" aborted 1000 0 "" "1000 5000"
if [[ "$search_abort_rate" == 5000 && "$search_abort_class" == invalid ]]; then pass; else
  fail "abort: rate $search_abort_rate class $search_abort_class"
fi

reset_outcomes
outcome_failed_at=1000
expect_search "failed first step aborts with no best rate" aborted 0 0 "" "1000"

reset_outcomes
outcome_loss_from=7000
outcome_invalid_at=12500
expect_search "invalid record during bisection aborts it" aborted 5000 20000 lossy "1000 5000 20000 12500"

reset_outcomes
outcome_loss_from=7000
capacity_bisect=0
expect_search "bisect 0: no bisection" bounded 5000 20000 lossy "1000 5000 20000"
capacity_bisect=3

# The search JSON carries achieved and requested rates.
reset_outcomes
outcome_unmet_from=15000
capacity_search 1048576 pretty
if capacity_search_json 1048576 pretty | jq -e '.ring_bytes == 1048576 and .format == "pretty" and
  .status == "bounded" and .highest_loss_free_requested_per_second == 14375 and
  .highest_loss_free_achieved_per_second == 14375 and
  .lowest_lossy_or_unmet_reason == "unmet_rate" and .aborted_at_requested_per_second == null and
  .requested_rates_in_order == [1000, 5000, 20000, 12500, 16250, 14375]' >/dev/null; then
  pass
else
  fail "search JSON: $(capacity_search_json 1048576 pretty)"
fi

ledger_end 7

ledger_begin 8
# 8. End to end: the search over real classifications of decimal-string records. At 422ac47
#    this went downward (1000, 500, 250, 125); it must now rise.
capacity_step() {
  local rate="$3" file="$work/e2e-$3.json"
  if [[ "$rate" -ge 20000 ]]; then
    jq "$sc.kernel_groups.seq_allocated = \"30030\" | $sc.kernel_groups.file.rb_reserve_failed = \"5\" |
      $sc.source_counters.dropped_at_source = \"5\" | $sc.kernel_seq_gaps = \"5\"" \
      <<<"$base_json" >"$file"
  else
    jq . <<<"$base_json" >"$file"
  fi
  capacity_step_class="$(capacity_classify "$file" | jq -r .class)"
  capacity_step_met=1
  capacity_step_achieved="$rate"
}
capacity_rates="1000 5000 20000 100000"
capacity_bisect=1
expect_search "decimal-string records: the search rises" bounded 12500 20000 lossy \
  "1000 5000 20000 12500"

ledger_end 8

ledger_begin 9
# 9. Defect #2 of the corrected 60fb75a sweep: jq's `//` replaced the generator's met flag false
#    with null when the step record was written, and run-capacity.sh read it with `// true`, so
#    every paced step counted as met. capacity-workload.jq copies the generator's fields as
#    reported; capacity_pacing decides pacing from the exact counts with a tolerance.

# expect_jq <name> <jq predicate> <JSON>
expect_jq() {
  if jq -e "$2" <<<"$3" >/dev/null 2>&1; then
    pass
  else
    fail "$1: $3"
  fi
}

# expect_eq <name> <expected> <actual>
expect_eq() {
  if [[ "$3" == "$2" ]]; then
    pass
  else
    fail "$1: got $3, expected $2"
  fi
}

# workload_fields <generator JSON> <kind> <rate> <seconds> <burst>
workload_fields() {
  jq -c --arg kind "$2" --arg rate "$3" --arg seconds "$4" --arg burst "$5" \
    -f "$here/capacity-workload.jq" <<<"$1"
}

# The 4 MiB JSON 8 750 per second step of the corrected sweep, as the generator printed it.
gen_8750='{"schema":"agentforge.sensor.lab_open_rate","schema_version":"1.0","requested_per_second":8750,"requested_seconds":30,"opens":262498,"failed":0,"elapsed_ns":30000346058,"achieved_per_second":8749,"max_backlog_opens":597,"met_requested_rate":false}'
expect_jq "the generator's met flag false stays false" \
  '.workload_met_requested_rate == false' "$(workload_fields "$gen_8750" rate 8750 30 0)"
expect_jq "workload counts copied, target and exact rate computed" \
  '.offered_opens == 262498 and .workload_target_opens == 262500 and
   .workload_elapsed_ns == 30000346058 and .achieved_rate_per_second == 8749 and
   .achieved_rate_per_second_exact == 8749.832 and .workload_max_backlog_opens == 597' \
  "$(workload_fields "$gen_8750" rate 8750 30 0)"
expect_jq "the generator's met flag true stays true" '.workload_met_requested_rate == true' \
  "$(workload_fields "$(jq -c '.met_requested_rate = true' <<<"$gen_8750")" rate 8750 30 0)"
expect_jq "a missing met flag is null, not true" '.workload_met_requested_rate == null' \
  "$(workload_fields "$(jq -c 'del(.met_requested_rate)' <<<"$gen_8750")" rate 8750 30 0)"
gen_burst='{"schema":"agentforge.sensor.lab_open_timing","schema_version":"1.0","opens":20000,"failed":0,"elapsed_ns":67304933,"ns_per_open_close":3365}'
expect_jq "burst: target is the burst size, no generator rate or flag" \
  '.workload_target_opens == 20000 and .offered_opens == 20000 and
   .achieved_rate_per_second == null and .workload_met_requested_rate == null and
   .achieved_rate_per_second_exact == 297155.039' "$(workload_fields "$gen_burst" burst 0 30 20000)"
expect_jq "zero elapsed time gives no exact rate" '.achieved_rate_per_second_exact == null' \
  "$(workload_fields "$(jq -c '.elapsed_ns = 0' <<<"$gen_8750")" rate 8750 30 0)"

# paced_step <opens> <elapsed ns> <rate> [generator met flag]: a schema 1.2 paced step record.
paced_step() {
  local file
  file="$(mktemp "$work/paced.XXXXXX")"
  jq --argjson opens "$1" --argjson elapsed "$2" --argjson rate "$3" --argjson met "${4:-false}" '
    .schema_version = "1.2" | .requested_rate_per_second = $rate | .requested_seconds = 30 |
    .burst_opens = 0 | .offered_opens = $opens | .workload_target_opens = ($rate * 30) |
    .workload_elapsed_ns = $elapsed | .workload_met_requested_rate = $met' <<<"$base_json" >"$file"
  printf '%s\n' "$file"
}

# The corrected sweep's largest shortfall: 57 of 375 000 opens (4 MiB JSON, 12 500 per second).
p="$(capacity_pacing "$(paced_step 374943 30001714156 12500)" 1000)"
expect_jq "deadline cut of 57 in 375 000 is within 1000 ppm, generator flag kept" \
  '.applicable == true and .met == true and .shortfall_opens == 57 and
   .generator_met_requested_rate == false and .tolerance_ppm == 1000 and
   .achieved_exact == 12497.386' "$p"
expect_eq "met mapping of a met step" 1 "$(capacity_pacing_met "$p")"
p="$(capacity_pacing "$(paced_step 374000 30000000000 12500)" 1000)"
expect_jq "1000 short of 375 000 (2 667 ppm) is not met" \
  '.met == false and .shortfall_opens == 1000 and (.reason | test("short of the target"))' "$p"
expect_eq "met mapping of an unmet step" 0 "$(capacity_pacing_met "$p")"
expect_jq "tolerance 0: one open short is not met" '.met == false' \
  "$(capacity_pacing "$(paced_step 374999 30000000000 12500)" 0)"
expect_jq "every open issued but over 31 s: rate below the request is not met" \
  '.met == false and .shortfall_opens == 0 and (.reason | test("achieved rate below"))' \
  "$(capacity_pacing "$(paced_step 375000 31000000000 12500)" 1000)"
expect_jq "generator flag true does not override a large shortfall" '.met == false' \
  "$(capacity_pacing "$(paced_step 300000 30000000000 12500 true)" 1000)"
expect_jq "burst: pacing does not apply" '.applicable == false and .met == true' \
  "$(capacity_pacing "$(fixture '.burst_opens = 20000 | .requested_rate_per_second = 0')" 1000)"
p="$(capacity_pacing "$(fixture '.burst_opens = 0 | del(.workload_elapsed_ns)')" 1000)"
expect_jq "paced step without the generator's counts: met unknown" '.met == null' "$p"
expect_eq "met mapping of unknown" unknown "$(capacity_pacing_met "$p")"
expect_jq "schema 1.1 record (no target or elapsed): met unknown" '.met == null' \
  "$(capacity_pacing "$(fixture '.burst_opens = 0 | .offered_opens = 30000')" 1000)"
expect_jq "record not JSON: met unknown" '.met == null' "$(capacity_pacing "$work/garbage.json" 1000)"
expect_jq "tolerance out of range: met unknown" '.met == null' \
  "$(capacity_pacing "$(paced_step 374943 30001714156 12500)" 50001)"
for bad in '{"met":null}' '{"met":"true"}' '{}' 'not json' '{"met":1}'; do
  expect_eq "met mapping of $bad" unknown "$(capacity_pacing_met "$bad")"
done

ledger_end 9

ledger_begin 10
# 10. Delivery steps (I2, step schema 1.5): the spool is the sink, and delivery losses count.
# The collector sequences 16 lifecycle records of its own besides the kernel's 30025 data events,
# as it does in delivery mode, and reports them in its last health record (section 11).
dl='.schema_version = "1.5" | .configuration = "I2" |
  .sensor_counters.pipeline.sequenced = "30041" | .sensor_counters.pipeline.sink_accepted = "30041" |
  .delivery = {
  drained: true, spool_loss: "0", transport_loss: "0", receiver_events: "30025",
  receiver_lifecycle_records: 16, stream: {boot_id: "boot-a", stream_epoch: "1"},
  sender: {pending_records: 0, quarantined_events: 0, unsendable_records: 0, settle_failures: 0}} |
  .health_figures.at_stop = {valid: true, label: "exact", state: "stopped", boot_id: "boot-a",
    stream_epoch: "1", normalized: "30025", sequenced: "30041", exhausted_drops: "0",
    lifecycle_generated: "16"}'
expect_class "I2 with every delivery count zero and the receiver complete" loss_free "$(fixture "$dl")"
expect_class "I1 step without a delivery member is unchanged" loss_free "$(fixture '.schema_version = "1.4" | .configuration = "I1"')"
expect_class "I2 spool loss" lossy "$(fixture "$dl | .delivery.spool_loss = \"3\"")" "spool loss"
expect_class "I2 transport loss" lossy "$(fixture "$dl | .delivery.transport_loss = \"1\"")" "transport loss"
expect_class "I2 spool not drained" lossy "$(fixture "$dl | .delivery.drained = false")" "not drained"
for k in pending_records quarantined_events unsendable_records settle_failures; do
  expect_class "I2 sender $k" lossy "$(fixture "$dl | .delivery.sender.$k = 2")"
done
expect_class "I2 receiver holds fewer records than the spool accepted" lossy \
  "$(fixture "$dl | .delivery.receiver_events = \"30024\"")" "receiver stored events"
expect_class "I2 receiver holds more records than the spool accepted" lossy \
  "$(fixture "$dl | .delivery.receiver_events = \"30026\"")" "receiver stored events"
expect_class "I2 spool loss unknown (null) is invalid, never zero" invalid \
  "$(fixture "$dl | .delivery.spool_loss = null")" "delivery.spool_loss"
expect_class "I2 transport loss as a number is invalid" invalid \
  "$(fixture "$dl | .delivery.transport_loss = 0")" "delivery.transport_loss"
expect_class "I2 receiver count missing is invalid" invalid \
  "$(fixture "$dl | del(.delivery.receiver_events)")" "delivery.receiver_events"
expect_class "I2 drained missing is invalid" invalid "$(fixture "$dl | del(.delivery.drained)")" "drained"
expect_class "I2 sender counts missing is invalid" invalid "$(fixture "$dl | del(.delivery.sender)")" "delivery.sender"
expect_class "I2 negative sender count is invalid" invalid \
  "$(fixture "$dl | .delivery.sender.pending_records = -1")" "pending_records"
expect_class "I2 fractional sender count is invalid" invalid \
  "$(fixture "$dl | .delivery.sender.settle_failures = 0.5")" "settle_failures"
expect_class "I2 delivery member not an object is invalid" invalid "$(fixture '.delivery = "yes"')" "not an object"
expect_class "I2 kernel loss still counts with delivery complete" lossy \
  "$(fixture "$dl | $sc.pipeline.queue_dropped = \"5\" | $sc.pipeline.sequenced = \"30046\" |
     $sc.kernel_groups.seq_allocated = \"30030\" | $sc.source_counters.received = \"30030\" |
     $sc.pipeline.parser_accepted = \"30030\" | .health_figures.at_stop.normalized = \"30030\" |
     .health_figures.at_stop.sequenced = \"30046\"")" "queue drops"
# A normalizer failure or a policy drop is a loss of data handed to the sequencer, not a broken
# identity: it must stay lossy, never become invalid (which would repeat the repetition).
for k in normalize_failed:normalization dropped_by_policy:policy; do
  expect_class "I2 ${k%%:*} is a loss, not an invalid step" lossy \
    "$(fixture "$dl | $sc.pipeline.${k%%:*} = \"3\" | $sc.pipeline.parser_accepted = \"30028\" |
       $sc.source_counters.received = \"30028\" | $sc.kernel_groups.seq_allocated = \"30028\"")" "${k#*:}"
done

ledger_end 10

ledger_begin 11
# 11. Lifecycle records in delivery steps (correction of 2026-12-25, before any pilot repetition).
# The first lab run of P-f, run 20261225T143720Z at 28f14892, lost nothing: the kernel numbered
# 10,023 data events, the collector sequenced 16 lifecycle records besides them (sink accepted
# 10,039), and the receiver stored 10,023 events and 16 lifecycle records. The classifier of
# 28f14892 called it lossy because it compared the receiver's events and the kernel's count with
# sink_accepted, which includes the lifecycle records. Both kinds are now counted on both sides,
# and the lifecycle side from the collector's own count in its last health record (step schema
# 1.5). The published step file is the run's original record (schema 1.4, kept unchanged with its
# checksum): it has no such count, so it is invalid now. The derived record is that file with the
# health figures computed by this commit's capacity-health.jq from the run's published
# health.ndjson; it is what the corrected harness would have written for the same run.
evidence="$here/../../../../docs/evidence/phase-1d-p/lab-runs"
pf_dir="$evidence/20261225T143720Z-file-net-capacity-delivery"
pf_original="$pf_dir/capacity-step.json"
[[ -s "$pf_original" ]] || fail "the P-f step file is missing: $pf_original"
[[ -s "$pf_dir/health.ndjson" ]] || fail "the P-f health stream is missing: $pf_dir/health.ndjson"
expect_class "P-f original record (schema 1.4, no lifecycle count at stop) is invalid" invalid \
  "$pf_original" "no lifecycle count at stop"
pf="$work/pf-derived.json"
jq -c -s --argjson interval_ms 1000 -f "$here/capacity-health.jq" "$pf_dir/health.ndjson" >"$work/pf-health.json"
jq --slurpfile hf "$work/pf-health.json" '.schema_version = "1.5" | .health_figures = $hf[0]' \
  "$pf_original" >"$pf"
expect_jq "P-f health stream: the last record is the stop record" \
  '.health_figures.at_stop.valid == true and .health_figures.at_stop.state == "stopped"' "$(cat "$pf")"
expect_eq "P-f health stream: lifecycle records the collector generated" 16 \
  "$(jq -r .health_figures.at_stop.lifecycle_generated "$pf")"
pf_variant() {
  local file
  file="$(mktemp "$work/pf.XXXXXX")"
  jq "$1" "$pf" >"$file"
  printf '%s\n' "$file"
}
expect_class "P-f run 20261225T143720Z (real, I2, 16 lifecycle records, derived) is loss-free" loss_free "$pf"
got="$(capacity_classify "$pf")"
expect_eq "P-f run: lifecycle records the collector sequenced" 16 \
  "$(jq -r .counters.lifecycle_sequenced <<<"$got")"
expect_eq "P-f run: data events the sink accepted" 10023 \
  "$(jq -r .counters.data_accepted_by_sink <<<"$got")"
expect_class "P-f run with one event lost at the receiver" lossy \
  "$(pf_variant '.delivery.receiver_events = "10022"')" "receiver stored events"
expect_class "P-f run with one lifecycle record lost at the receiver" lossy \
  "$(pf_variant '.delivery.receiver_lifecycle_records = 15')" "receiver stored lifecycle records"
expect_class "P-f run with one event lost and hidden by one extra lifecycle record (total unchanged)" lossy \
  "$(pf_variant '.delivery.receiver_events = "10022" | .delivery.receiver_lifecycle_records = 17')" \
  "receiver stored events"
expect_class "the hidden loss is also seen on the lifecycle side" lossy \
  "$(pf_variant '.delivery.receiver_events = "10022" | .delivery.receiver_lifecycle_records = 17')" \
  "receiver stored lifecycle records"
expect_class "P-f run with one more lifecycle record at the receiver than the collector generated" lossy \
  "$(pf_variant '.delivery.receiver_lifecycle_records = 17')" "receiver stored lifecycle records"
expect_class "P-f run whose summary disagrees with the collector's counts at stop is invalid" invalid \
  "$(pf_variant '.delivery.receiver_lifecycle_records = 15 | .sensor_counters.pipeline.sequenced = "10038" |
     .sensor_counters.pipeline.sink_accepted = "10038" | .health_figures.at_stop.sequenced = "10038"')" \
  "normalized + lifecycle generated != sequenced"
expect_class "P-f run with sequence numbers exhausted" lossy \
  "$(pf_variant '.health_figures.at_stop.exhausted_drops = "1" | .health_figures.at_stop.lifecycle_generated = "17"')" \
  "exhausted"
# The receiver's lifecycle records are compared with the collector's own count, not with the
# count derived from the summary: they differ only when sequence numbers ran out (17 generated, 16
# sequenced, 16 stored), and that lost record must be named on the lifecycle side as well.
expect_class "P-f run with a lifecycle record lost to exhaustion is short on the lifecycle side" lossy \
  "$(pf_variant '.health_figures.at_stop.exhausted_drops = "1" | .health_figures.at_stop.lifecycle_generated = "17"')" \
  "receiver stored lifecycle records != lifecycle records the collector generated"
# The count at stop is taken only from the run's own stop record.
expect_class "P-f run without the count at stop is invalid" invalid \
  "$(pf_variant 'del(.health_figures.at_stop)')" "at_stop missing"
expect_class "P-f run whose count at stop is not valid is invalid" invalid \
  "$(pf_variant '.health_figures.at_stop = {valid: false}')" "at_stop missing or not valid"
expect_class "P-f run whose last health record is not the stop record is invalid" invalid \
  "$(pf_variant '.health_figures.at_stop.state = "running"')" "not in state stopped"
expect_class "P-f run whose last health record is of another boot is invalid" invalid \
  "$(pf_variant '.health_figures.at_stop.boot_id = "other"')" "not of the delivered stream"
expect_class "P-f run whose last health record is of another stream epoch is invalid" invalid \
  "$(pf_variant '.health_figures.at_stop.stream_epoch = "2"')" "not of the delivered stream"
expect_class "P-f run without the delivered stream's identity is invalid" invalid \
  "$(pf_variant 'del(.delivery.stream)')" "not of the delivered stream"
expect_class "P-f run whose count at stop disagrees with the summary's sequenced is invalid" invalid \
  "$(pf_variant '.health_figures.at_stop.sequenced = "10040"')" "the summary's sequenced"
expect_class "P-f run with a malformed lifecycle count at stop is invalid" invalid \
  "$(pf_variant '.health_figures.at_stop.lifecycle_generated = null')" "at_stop.lifecycle_generated"
expect_class "P-f run whose normalized count differs from the data handed to the sequencer is invalid" invalid \
  "$(pf_variant '.health_figures.at_stop.normalized = "10022"')" "normalized at stop"
expect_class "P-f run as a schema 1.4 record with a count at stop is still invalid" invalid \
  "$(pf_variant '.schema_version = "1.4"')" "needs 1.5"
expect_class "P-f run as a schema 1.6 record keeps its class" loss_free "$(pf_variant '.schema_version = "1.6"')"
expect_class "P-f run as a schema 1.7 record keeps its class" loss_free "$(pf_variant '.schema_version = "1.7"')"
expect_class "P-f run as a schema 1.8 record is invalid" invalid "$(pf_variant '.schema_version = "1.8"')" "needs 1.5"
expect_class "P-f run whose sink accepted one data event fewer than the kernel numbered" lossy \
  "$(pf_variant '.sensor_counters.pipeline.sink_accepted = "10038" | .sensor_counters.pipeline.sink_rejected = "1"')" \
  "sink accepted != records numbered by the kernel"
expect_class "P-f run without the receiver's lifecycle count is invalid, never loss-free" invalid \
  "$(pf_variant 'del(.delivery.receiver_lifecycle_records)')" "receiver_lifecycle_records"
expect_class "P-f run with the lifecycle count as a string is invalid" invalid \
  "$(pf_variant '.delivery.receiver_lifecycle_records = "16"')" "receiver_lifecycle_records"
expect_class "P-f run with fewer records sequenced than data handed to the sequencer is invalid" invalid \
  "$(pf_variant '.sensor_counters.pipeline.sequenced = "10022" | .sensor_counters.pipeline.sink_accepted = "10022" |
     .health_figures.at_stop.sequenced = "10022"')" \
  "sequenced < data records"
# I1: a step without delivery has no lifecycle records; any it has is unexplained.
expect_class "I1 step with records sequenced beyond its data records is invalid" invalid \
  "$(fixture "$sc.pipeline.sequenced = \"30026\" | $sc.pipeline.sink_accepted = \"30026\"")" "unexplained"
expect_class "I1 step with a userspace filter drop is still lossy, as before" lossy \
  "$(fixture "$sc.pipeline.filtered = \"1\" | $sc.pipeline.sequenced = \"30024\" | $sc.pipeline.sink_accepted = \"30024\"")" \
  "sink accepted != records numbered by the kernel"
# I1: every real step of the 60fb75a sweep keeps the class of its independent classification.
real="$here/../../../../docs/evidence/phase-1d/lab-runs/capacity-corrected-60fb75a"
real_count=0
while IFS= read -r line; do
  run="$(jq -r .run_dir <<<"$line")"
  want="$(jq -r .independent_class <<<"$line")"
  expect_class "real I1 step $run keeps its independent class" "$want" "$real/$run/capacity-step.json"
  real_count=$((real_count + 1))
done <"$real/independent-classification.ndjson"
expect_eq "real I1 steps checked" 27 "$real_count"

ledger_end 11

printf 'capacity-lib tests: %d passed, %d failed\n' "$passed" "$failed"
[[ "$failed" -eq 0 ]]
