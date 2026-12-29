# Interval figures of one capacity step from its health stream (1D-P.2, instrumentation proposal
# I-1 and I-2, docs/operations/capacity-instrumentation-proposal.md).
# Input: the step's health.ndjson, slurped (jq -s): one health record per interval, in file order.
# Argument: --argjson interval_ms <the collector's --health-interval-ms, 1..3600000>.
# Output: {schema, interval_ms, records, valid_records, gaps, queue, time_at_capacity, rates}.
#
# These are measurements, not capture criteria. Losses come only from the exact totals of the step
# summary (capacity-classify.jq). Everything derived from interval samples is labelled "sampled":
# a sample shows the state at one instant, so saturation or a burst between two samples is not seen.
#
# - at_stop (schema 1.1, correction of 2026-12-25 before any pilot repetition): the last valid
#   record's state, boot ID, stream epoch and its exact counters normalizer.normalized,
#   sequencer.sequenced, sequencer.exhausted_drops and lifecycle.generated, copied as they are (a
#   malformed counter becomes null). The collector writes its last record after the stop, so these
#   are the run's totals only when its state is "stopped"; capacity-classify.jq checks that, and
#   that the boot ID and epoch are the delivered stream's and sequenced equals the summary's.
# - queue.high_watermark and queue.capacity are copied from the last valid record. The watermark
#   is the collector's own maximum since start, so it is labelled "exact"; it stays a decimal
#   string, as in the health contract (DEC-0B-09).
# - time_at_capacity_ms = the number of records with depth == capacity, times the interval.
#   Since schema 1.2 it also copies dropped_oldest and block_timeouts, which stay 0 with drop_newest.
# - rates: for each stage, the difference of consecutive cumulative counters over the difference
#   of their uptime_ns, per second; reported as p50 (nearest rank) and maximum.
#
# A figure is never computed from doubtful input. A malformed counter makes its figure invalid
# (null, with a reason), never zero. A missing sample (a gap longer than 1.5 intervals), a change
# of boot or stream epoch, a time that does not advance, or a counter that goes down makes every
# series that spans it invalid. An absent optional stage (delivery, when the run had no sender)
# is "not_applicable", not zero.
#
# kernel_numbered (schema 1.2, before any pilot repetition): the kernel's counters are null until
# the hooks are attached, so a stream begins with records that have none. Only these leading records
# are left out of this one series, and skipped_leading says how many there were. A record without
# the counter after the first that has it still makes the series invalid.

def u64: type == "string" and test("^(0|[1-9][0-9]{0,19})$");
def num: tonumber;
def at($path): getpath($path) as $v | if $v | u64 then $v else null end;
def nearest_rank($p): sort as $s | ($s | length) as $n
  | if $n == 0 then null else $s[([(($p * $n) + 99) / 100 | floor, 1] | max) - 1] end;
def round3: (. * 1000 | round) / 1000;

def stages: [
  {name: "kernel_numbered", path: ["kernel_groups", "seq_allocated"], optional: false, leading: true},
  {name: "queue_pushed", path: ["counters", "queue", "pushed"], optional: false},
  {name: "queue_popped", path: ["counters", "queue", "popped"], optional: false},
  {name: "sink_accepted", path: ["counters", "sink", "accepted"], optional: false},
  {name: "batches_acked", path: ["delivery", "batches_acked"], optional: true}
];

if ($interval_ms | type) != "number" or $interval_ms != ($interval_ms | floor)
   or $interval_ms < 1 or $interval_ms > 3600000 then
  {schema: "agentforge.capacity.health-figures", schema_version: "1.2", valid: false,
   reason: "interval_ms must be an integer from 1 to 3600000"}
elif (type != "array") or length == 0 then
  {schema: "agentforge.capacity.health-figures", schema_version: "1.2", valid: false,
   reason: "no health records"}
else
  . as $all
  | ($interval_ms * 1000000) as $interval_ns
  | [ $all[] | select(type == "object" and (.uptime_ns | u64)) ] as $recs
  # Consecutive pairs and whether each one is continuous.
  | [ range(1; $recs | length) as $i
      | {a: $recs[$i - 1], b: $recs[$i]}
      | ((.b.uptime_ns | num) - (.a.uptime_ns | num)) as $dt
      | . + {dt: $dt,
             break: (if .a.boot_id != .b.boot_id or .a.stream_epoch != .b.stream_epoch
                     then "boot or stream epoch changed"
                     elif $dt <= 0 then "uptime did not advance"
                     elif $dt * 2 > $interval_ns * 3 then "missing sample"
                     else null end)} ] as $pairs
  | ([ $pairs[] | select(.break != null) | .break ] | unique) as $breaks
  | ($all | length) as $n_all
  | ($recs | length) as $n_valid
  | ({schema: "agentforge.capacity.health-figures", schema_version: "1.2",
      interval_ms: $interval_ms, records: $n_all, valid_records: $n_valid,
      gaps: ([ $pairs[] | select(.break == "missing sample") ] | length)})
  + {at_stop: (
      ($recs | last) as $last
      | if $last == null then {valid: false, reason: "no record with a valid uptime_ns"}
        else {valid: true, label: "exact", state: ($last.state // null),
              boot_id: ($last.boot_id // null), stream_epoch: ($last | at(["stream_epoch"])),
              normalized: ($last | at(["counters", "normalizer", "normalized"])),
              sequenced: ($last | at(["counters", "sequencer", "sequenced"])),
              exhausted_drops: ($last | at(["counters", "sequencer", "exhausted_drops"])),
              lifecycle_generated: ($last | at(["counters", "lifecycle", "generated"]))} end)}
  + {queue: (
      ($recs | last) as $last
      | if $last == null then {valid: false, reason: "no record with a valid uptime_ns"}
        elif ($last | at(["counters", "queue", "high_watermark"])) == null
             or ($last | at(["counters", "queue", "capacity"])) == null
        then {valid: false, reason: "high_watermark or capacity malformed in the last record"}
        else {valid: true, label: "exact",
              high_watermark: $last.counters.queue.high_watermark,
              capacity: $last.counters.queue.capacity,
              dropped_oldest: ($last | at(["counters", "queue", "dropped_oldest"])),
              block_timeouts: ($last | at(["counters", "queue", "block_timeouts"])),
              reached_capacity: (($last.counters.queue.high_watermark | num)
                                 >= ($last.counters.queue.capacity | num))} end)}
  + {time_at_capacity: (
      if $n_valid != $n_all then
        {valid: false, label: "sampled", time_at_capacity_ms: null,
         reason: "a record is malformed or has no valid uptime_ns"}
      elif any($recs[]; (at(["counters", "queue", "depth"]) == null)
                        or (at(["counters", "queue", "capacity"]) == null)) then
        {valid: false, label: "sampled", time_at_capacity_ms: null,
         reason: "depth or capacity malformed"}
      elif ($breaks | length) > 0 then
        {valid: false, label: "sampled", time_at_capacity_ms: null,
         reason: ("discontinuous stream: " + ($breaks | join(", ")))}
      else
        ([ $recs[] | select((.counters.queue.depth | num) == (.counters.queue.capacity | num)) ]
         | length) as $full
        | {valid: true, label: "sampled", samples: $n_valid, samples_at_capacity: $full,
           time_at_capacity_ms: ($full * $interval_ms)} end)}
  + {rates: (
      [ stages[] as $st
        | {key: $st.name, value: (
            (if $st.leading then
               [ $recs[] | (getpath($st.path)? // null) == null ] | (index(false) // length)
             else 0 end) as $skipped
            | [ $recs[$skipped:][] | getpath($st.path) ] as $raw
            | if $st.optional and all($raw[]; . == null) then
                {valid: false, label: "sampled", status: "not_applicable",
                 reason: "stage absent from every record"}
              elif $n_valid != $n_all then
                {valid: false, label: "sampled", status: "invalid",
                 reason: "a record is malformed or has no valid uptime_ns"}
              elif any($raw[]; u64 | not) then
                {valid: false, label: "sampled", status: "invalid", reason: "counter malformed"}
              elif ($breaks | length) > 0 then
                {valid: false, label: "sampled", status: "invalid",
                 reason: ("discontinuous stream: " + ($breaks | join(", ")))}
              elif ($raw | length) < 2 then
                {valid: false, label: "sampled", status: "invalid",
                 reason: "fewer than two records"}
              else
                [ $pairs[$skipped:][] | {d: ((.b | getpath($st.path) | num) - (.a | getpath($st.path) | num)),
                              dt: .dt} ] as $d
                | if any($d[]; .d < 0) then
                    {valid: false, label: "sampled", status: "invalid",
                     reason: "counter decreased"}
                  else
                    [ $d[] | .d * 1000000000 / .dt ] as $r
                    | {valid: true, label: "sampled", status: "measured", intervals: ($r | length),
                       p50_per_second: ($r | nearest_rank(50) | round3),
                       max_per_second: ($r | max | round3)} end end
            | if $st.leading then . + {skipped_leading: $skipped} else . end)} ]
      | from_entries)}
end
