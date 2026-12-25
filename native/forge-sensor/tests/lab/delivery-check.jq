# Delivery reconciliation of one collector run (Phase 1D; delivery-lib.sh, delivery_check). It
# compares what the collector reported with what the test receiver's log holds, as
# forge-sensor-receiver-export read it back. Inputs:
#   $f               what the collector reported (delivery_facts: loader or mock collector), its
#                    64-bit values and loss counts as canonical decimal strings
#   $e               the export report (--slurpfile: an array of one document)
#   $l               the exported lifecycle records (--rawfile: NDJSON)
#   $min_heartbeats  heartbeats the stream must hold (0 for a run shorter than one interval)
#   $expect          "none": no loss anywhere; "spool": the spool dropped records (a full spool), and
#                    that loss, and no other, must be reported and marked exactly; "measured": a
#                    capacity step (correction of 2026-12-25, before any pilot repetition), where a
#                    counted and marked loss is a result for capacity-classify.jq, not a failure
#                    of the harness (delivery_expectation in delivery-lib.sh chooses it)
# Under "measured" only real loss reports become "MEASURED <name>: <values>" lines: a spool loss
# above zero, loss marked in the stream, and losses above zero at stages other than the spool and
# the transport in the stop record. Everything else still fails: the spool not drained, any
# transport loss (its only source is a refused or unsendable batch), a stream that is not
# contiguous or whose events, lifecycle records and loss-marked sequences do not add up to the
# last sequence (records missing without a marker), and a stop record whose spool loss differs
# from the collector's.
# Prints one line per check: "PASS <name>" or "FAIL <name>: <what was found>". Every 64-bit value
# is compared as a canonical decimal string, never through tonumber (DC-SEN-038): the receiver's
# documents and delivery_facts both give strings, so two values that differ above 2^53 - 1 never
# compare equal. Counts the export keeps as numbers are converted with dec_of_count, which accepts
# only exact safe-range integers; a count that is not one fails the check that uses it.

include "decimal" {search: "./"};

def check(name; ok; detail): if ok then "PASS \(name)" else "FAIL \(name): \(detail)" end;

($e[0]) as $e
| $f.boot_id as $boot
| $f.stream_epoch as $epoch
| $f.stream_nonce as $nonce
| $f.last_sequence as $last
| [$e.stream_state.streams[]?
   | select(.collector_id == $f.collector_id and .boot_id == $boot and .stream_epoch == $epoch
            and .stream_nonce == $nonce)]
  as $held
| [$e.streams[]?
   | select(.boot_id == $boot and .stream_epoch == $epoch and .stream_nonce == $nonce)]
  as $exported
| [$l | split("\n")[] | select(length > 0) | fromjson
   | select(.boot_id == $boot and .stream_epoch == $epoch)]
  | sort_by(.sequence | dec_key) as $records
| ($records | map(.lifecycle_type)) as $types
| def count(type_name): [$types[] | select(. == type_name)] | length;
  ($records | map(select(.lifecycle_type == "sensor_stop")) | first) as $stop
| [$e.loss_markers.listed[]?
   | select(.boot_id == $boot and .stream_epoch == $epoch and .stream_nonce == $nonce)]
  as $markers
| [$records[] | select(.lifecycle_type == "loss_marker")] as $loss_records
| check("the collector numbered at least one record";
        ($last | dec_canonical) and $last != "0" and ($epoch | dec_canonical);
        "last sequence \($last | tojson)"),
  check("the collector drained its spool: nothing pending, quarantined, unsendable or unsettled";
        $f.drained == true and $f.sender.pending_records == 0 and $f.sender.quarantined == 0
        and $f.sender.unsendable_records == 0 and $f.sender.settle_failures == 0;
        "drained \($f.drained | tojson), sender \($f.sender | tojson)"),
  if $expect == "measured" then
    check("the collector reports no transport loss (capacity step: a spool loss is measured)";
          ($f.spool_loss | dec_canonical) and $f.transport_loss == "0";
          "spool \($f.spool_loss | tojson), transport \($f.transport_loss | tojson)"),
    (if ($f.spool_loss | dec_canonical) and $f.spool_loss != "0"
     then "MEASURED the collector reports a spool loss: \($f.spool_loss)" else empty end)
  elif $expect == "spool" then
    check("the collector reports spool loss and no transport loss";
          ($f.spool_loss | dec_canonical) and $f.spool_loss != "0" and $f.transport_loss == "0";
          "spool \($f.spool_loss | tojson), transport \($f.transport_loss | tojson)")
  else
    check("the collector reports no spool or transport loss";
          $f.spool_loss == "0" and $f.transport_loss == "0";
          "spool \($f.spool_loss | tojson), transport \($f.transport_loss | tojson)")
  end,
  check("the receiver holds the stream contiguous to the collector's last sequence, without gaps";
        ($held | length) == 1 and $held[0].highest_contiguous_sequence != null
        and $held[0].highest_contiguous_sequence == $last and $held[0].ranges == [];
        "held \($held | tojson), collector's last sequence \($last | tojson)"),
  check("the receiver's log holds no duplicated or unreadable batch";
        $e.batches.duplicate == 0 and $e.batches.rejected == 0;
        "batches \($e.batches | tojson)"),
  check("the log holds the stream from sequence 1 to the last, in order";
        ($exported | length) == 1 and $exported[0].first_sequence == "1"
        and $exported[0].last_sequence == $last and $exported[0].out_of_order_batches == 0;
        "exported \($exported | tojson)"),
  check("every sequence number is accounted for once: data events, lifecycle records and loss-marked sequences add up to the last sequence";
        ($exported | length) == 1
        and (($exported[0].events + $exported[0].lifecycle + $exported[0].loss_marked_sequences)
             | dec_of_count) == $last;
        "exported \($exported | tojson), last sequence \($last | tojson)"),
  if $expect == "measured" then
    (if ($exported | length) == 1 and $exported[0].loss_marked_sequences == 0
        and count("loss_marker") == 0
     then "PASS no loss was marked in the stream"
     else "MEASURED loss marked in the stream: \($exported | map(.loss_marked_sequences) | tojson) sequences, loss_marker records by stage \($loss_records | map(.loss_marker.stage) | tojson)"
     end)
  elif $expect == "spool" then
    check("the loss marked in the stream is the spool's and covers exactly the records the collector reports lost";
          ($exported | length) == 1 and $e.loss_markers.truncated == false
          and ($markers | length) >= 1 and ($markers | all(.stage == "spool"))
          and ($exported[0].loss_marked_sequences | dec_of_count) == $f.spool_loss
          and ($loss_records | all(.loss_marker.stage == "spool"));
          "loss-marked sequences \($exported[0].loss_marked_sequences | tojson), collector's spool loss \($f.spool_loss | tojson), markers by stage \($markers | group_by(.stage) | map({(.[0].stage): length}) | add | tojson), truncated \($e.loss_markers.truncated | tojson), loss_marker records by stage \($loss_records | map(.loss_marker.stage) | tojson)")
  else
    check("no loss was marked in the stream";
          ($exported | length) == 1 and $exported[0].loss_marked_sequences == 0
          and count("loss_marker") == 0;
          "loss-marked sequences \($exported[0].loss_marked_sequences | tojson), loss_marker records \(count("loss_marker"))")
  end,
  check("the stream opens with sensor_start and config_loaded and closes with sensor_stop at the last sequence";
        count("sensor_start") == 1 and count("config_loaded") == 1 and count("sensor_stop") == 1
        and ($records | length) >= 3
        and $records[0].lifecycle_type == "sensor_start" and $records[0].sequence == "1"
        and $records[1].lifecycle_type == "config_loaded"
        and $records[-1].lifecycle_type == "sensor_stop" and $records[-1].sequence == $last;
        "lifecycle types in order \($types | tojson)"),
  check("heartbeats were stored while the collector ran (at least \($min_heartbeats))";
        count("heartbeat") >= $min_heartbeats;
        "\(count("heartbeat")) heartbeats"),
  if $expect == "measured" then
    check("the stop record reports the collector's spool loss and no transport loss (capacity step)";
          $stop != null and ($stop.loss | type) == "object"
          and $stop.loss.spool == $f.spool_loss and $stop.loss.transport == "0";
          "sensor_stop loss \($stop.loss | tojson), collector's spool loss \($f.spool_loss | tojson)"),
    (if $stop != null and ($stop.loss | type) == "object"
        and ([$stop.loss | to_entries[] | select(.value != null and .value != "0")] | length) > 0
     then "MEASURED the stop record reports loss: \([$stop.loss | to_entries[] | select(.value != null and .value != "0") | {(.key): .value}] | add | tojson)"
     else empty end)
  elif $expect == "spool" then
    check("the stop record reports the collector's spool loss and zero loss at every other stage";
          $stop != null and ($stop.loss | type) == "object"
          and $stop.loss.spool == $f.spool_loss and $stop.loss.transport == "0"
          and ([$stop.loss | to_entries[] | select(.key != "spool" and .value != null) | .value]
               | all(. == "0"));
          "sensor_stop loss \($stop.loss | tojson), collector's spool loss \($f.spool_loss | tojson)")
  else
    check("the stop record reports zero loss at every stage it has, spool and transport included";
          $stop != null and ($stop.loss | type) == "object"
          and $stop.loss.spool == "0" and $stop.loss.transport == "0"
          and ([$stop.loss[] | select(. != null)] | all(. == "0"));
          "sensor_stop loss \($stop.loss | tojson)")
  end
