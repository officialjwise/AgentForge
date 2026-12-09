# Check of a stream whose collector was killed (Phase 1D restart scenario; delivery-lib.sh,
# delivery_check_crashed). The killed run wrote no summary, so the stream is taken from the
# receiver's log only. What reached the spool before the kill must arrive at the receiver once and
# without a gap from sequence 1; the tail still in memory at the kill is gone, which a reader sees
# because the stream has no sensor_stop (DC-SEN-035). Sequences the collector marked lost before
# the kill (loss markers in its batches) are accounted for and reported in a NOTE line, not failed:
# the scenario checks that loss is reported accurately, not that there was none. Inputs:
#   $collector, $boot  the stream's collector and boot ID
#   $epoch             the stream epoch (a number)
#   $e                 the export report (--slurpfile: an array of one document)
#   $l                 the exported lifecycle records (--rawfile: NDJSON)
# Prints one line per check, "PASS <name>" or "FAIL <name>: <what was found>", and NOTE lines.

def check(name; ok; detail): if ok then "PASS \(name)" else "FAIL \(name): \(detail)" end;
def num: if type == "string" then tonumber else . end;

($e[0]) as $e
| [$e.stream_state.streams[]?
   | select(.collector_id == $collector and .boot_id == $boot and (.stream_epoch | num) == $epoch)]
  as $held
| [$e.streams[]? | select(.boot_id == $boot and (.stream_epoch | num) == $epoch)] as $exported
| [$l | split("\n")[] | select(length > 0) | fromjson
   | select(.boot_id == $boot and (.stream_epoch | num) == $epoch)]
  | sort_by(.sequence | num) as $records
| ($records | map(.lifecycle_type)) as $types
| def count(type_name): [$types[] | select(. == type_name)] | length;
  (if ($held | length) == 1 and $held[0].highest_contiguous_sequence != null
   then $held[0].highest_contiguous_sequence | num else null end) as $high
| check("the receiver holds the killed run's stream (epoch \($epoch)) contiguous from sequence 1, without gaps";
        $high != null and $high >= 1 and $held[0].ranges == [];
        "held \($held | tojson)"),
  check("the log accounts for every sequence of the killed run's stream once and in order up to its highest sequence (events, lifecycle records and loss-marked sequences)";
        ($exported | length) == 1 and ($exported[0].first_sequence | num) == 1
        and ($exported[0].last_sequence | num) == $high and $exported[0].out_of_order_batches == 0
        and ($exported[0].events + $exported[0].lifecycle + $exported[0].loss_marked_sequences)
            == $high
        and $e.batches.duplicate == 0;
        "exported \($exported | tojson), highest contiguous \($high | tojson)"),
  (if ($exported | length) == 1 and $exported[0].loss_marked_sequences > 0 then
     "NOTE the killed run's stream holds \($exported[0].loss_marked_sequences) loss-marked sequences: "
     + ([$e.loss_markers.listed[]?
         | select(.boot_id == $boot and (.stream_epoch | num) == $epoch)
         | "\(.stage)/\(.reason)"]
        | group_by(.) | map("\(.[0]) in \(length) markers") | join(", "))
     + (if $e.loss_markers.truncated then " (marker list truncated)" else "" end)
   else empty end),
  check("the killed run's stream opens with sensor_start and config_loaded";
        count("sensor_start") == 1 and count("config_loaded") == 1
        and ($records | length) >= 2 and $records[0].lifecycle_type == "sensor_start"
        and ($records[0].sequence | num) == 1;
        "lifecycle types in order \($types | tojson)"),
  check("the killed run's stream has no sensor_stop: a reader sees that its tail may be lost";
        count("sensor_stop") == 0;
        "\(count("sensor_stop")) sensor_stop records")
