# Classifies one capacity step (capacity-step.json, schema 1.1 to 1.6) for the Phase 1D capacity sweep
# (DC-SEN-023). Input: the step object. Output: {class, reasons, counters}.
#
#   class "invalid"   a counter is missing or is not a decimal string, the sensor's own
#                     reconciliation failed, or a stage identity does not hold. An invalid step
#                     is never evidence for or against a rate.
#   class "lossy"     at least one record was lost or not delivered at any stage.
#   class "loss_free" every record the kernel numbered was accepted by the sink, and every loss
#                     counter at every stage is zero.
#
# The counters are 64-bit decimal strings (DEC-0B-09 conventions) and are compared as numbers
# only after validation. At 422ac47 the sweep compared the strings with the number 0, which is
# never equal, and every step was marked lossy.
#
# Delivery steps (configuration I2, step schema 1.5 to 1.7; a delivery step of schema 1.4 is invalid): when the step has a "delivery" member, the
# sink is the encrypted spool, and a step is loss-free only when, in addition, the spool and
# transport loss are zero, the spool drained, no record is pending, quarantined, unsendable or
# unsettled, and the receiver's log holds exactly the records the spool accepted. An unknown
# value (a missing member, or spool or transport loss reported as null) makes the step invalid,
# never loss-free: the collector reports null when it cannot account for its loss.
#
# Lifecycle records (correction of 2026-12-25, before any pilot repetition): in delivery mode the
# collector also sequences its own lifecycle records (sensor_start, config_loaded, heartbeats,
# sensor_stop), so "sequenced" and "sink_accepted" count data events and lifecycle records
# together, while the kernel numbers data events only. The first lab run of P-f (run
# 20261225T143720Z: kernel 10,023, sink 10,039, receiver 10,023 events and 16 lifecycle records)
# showed that the assumption "the receiver's events equal the spool's sink_accepted" is false.
# Both sides are now counted on their own:
#   data handed to the sequencer = parser_accepted - filtered - dropped_by_policy - normalize_failed
#   lifecycle records the collector sequenced = sequenced - data handed to the sequencer
# Data accepted by the sink (sink_accepted minus the collector's lifecycle records) must equal the
# records the kernel numbered, and the receiver's events must equal that data count. A step
# without a delivery member (I1) must have no lifecycle records at all: any it has is unexplained
# and makes the step invalid.
# A delivery step must also carry the collector's own explicit counts at stop (step schema 1.5,
# health_figures.at_stop from its last health record): the record must be in state "stopped", of
# the delivered stream's boot ID and epoch, and its sequenced must equal the summary's; otherwise
# the step is invalid (an earlier record lacks sensor_stop). Then normalized must equal the data
# handed to the sequencer and normalized + lifecycle generated must equal sequenced + exhausted
# drops (identities, else invalid); the receiver's lifecycle records must equal the lifecycle
# records the collector generated, and any exhausted drop is a loss. A delivery step of schema 1.4
# has no such count and is invalid.
#
# Trailing kernel loss: sequence gaps are counted per CPU as the highest delivered number minus
# the records delivered, so a record lost after the last delivered record of its CPU is not a
# gap. It is counted only by the reservation failures, which is why the kernel reservation
# failures of every hook group are checked directly and not only through the gaps.

def required_paths: [
  ["sensor_counters", "kernel_groups", "seq_allocated"],
  ["sensor_counters", "kernel_groups", "recursion_misses"],
  ["sensor_counters", "kernel_groups", "file", "stored"],
  ["sensor_counters", "kernel_groups", "file", "store_failed"],
  ["sensor_counters", "kernel_groups", "file", "emitted"],
  ["sensor_counters", "kernel_groups", "file", "rb_reserve_failed"],
  ["sensor_counters", "kernel_groups", "network", "emitted"],
  ["sensor_counters", "kernel_groups", "network", "rb_reserve_failed"],
  ["sensor_counters", "kernel_groups", "network", "track_failed"],
  ["sensor_counters", "kernel_counters", "emitted"],
  ["sensor_counters", "kernel_counters", "rb_reserve_failed"],
  ["sensor_counters", "source_counters", "received"],
  ["sensor_counters", "source_counters", "dropped_at_source"],
  ["sensor_counters", "source_counters", "malformed"],
  ["sensor_counters", "undelivered_at_stop"],
  ["sensor_counters", "kernel_seq_gaps"],
  ["sensor_counters", "pipeline", "parser_accepted"],
  ["sensor_counters", "pipeline", "parser_rejected"],
  ["sensor_counters", "pipeline", "filtered"],
  ["sensor_counters", "pipeline", "dropped_by_policy"],
  ["sensor_counters", "pipeline", "normalize_failed"],
  ["sensor_counters", "pipeline", "sequenced"],
  ["sensor_counters", "pipeline", "queue_dropped"],
  ["sensor_counters", "pipeline", "sink_accepted"],
  ["sensor_counters", "pipeline", "sink_rejected"]
];

# A 64-bit counter: a decimal string without sign, exponent or leading zeros, at most 20 digits.
def decimal_ok: type == "string" and test("^(0|[1-9][0-9]{0,19})$");

. as $step
| [required_paths[] | . as $p | select(($step | getpath($p)) | decimal_ok | not) | join(".")]
  as $malformed
| ($step.sensor_counters.reconciliation // null) as $rec
| (if ($rec | type) != "object" or ($rec | length) == 0 then ["reconciliation missing"]
   else [$rec | to_entries[] | select(.value != true) | "reconciliation.\(.key) is not true"]
   end) as $rec_failures
| ($step.delivery // null) as $d
| (if $d == null then []
   elif ($d | type) != "object" then ["delivery is not an object"]
   else
     [ (if ($d.drained | type) != "boolean" then "delivery.drained is not a boolean" else empty end),
       (["spool_loss", "transport_loss", "receiver_events"][] as $k
        | select(($d[$k]) | decimal_ok | not) | "delivery.\($k) missing, unknown or not a decimal string"),
       (["pending_records", "quarantined_events", "unsendable_records", "settle_failures"][] as $k
        | select(($d.sender[$k] | type) != "number" or $d.sender[$k] < 0 or $d.sender[$k] != ($d.sender[$k] | floor))
        | "delivery.sender.\($k) missing or not a count"),
       (select(($d.receiver_lifecycle_records | type) != "number" or $d.receiver_lifecycle_records < 0
               or $d.receiver_lifecycle_records != ($d.receiver_lifecycle_records | floor))
        | "delivery.receiver_lifecycle_records missing or not a count"),
       (($step.health_figures.at_stop? // null) as $h
        | if ($step.schema_version | . != "1.5" and . != "1.6" and . != "1.7") then
            "delivery step of schema \($step.schema_version | tojson) has no lifecycle count at stop (needs 1.5)"
          elif ($h | type) != "object" or $h.valid != true then
            "health_figures.at_stop missing or not valid"
          else
            (if $h.state != "stopped"
             then "the last health record is not in state stopped (\($h.state | tojson))" else empty end),
            (if ($d.stream | type) != "object" or $h.boot_id != $d.stream.boot_id
                or $h.stream_epoch != $d.stream.stream_epoch
             then "the last health record is not of the delivered stream" else empty end),
            (["normalized", "sequenced", "exhausted_drops", "lifecycle_generated"][] as $k
             | select($h[$k] | decimal_ok | not)
             | "health_figures.at_stop.\($k) missing or not a decimal string"),
            (if $h.sequenced != $step.sensor_counters.pipeline.sequenced
             then "the last health record's sequenced != the summary's sequenced" else empty end)
          end)
     ]
   end) as $delivery_malformed
| if ($malformed | length) > 0 or ($rec_failures | length) > 0 or ($delivery_malformed | length) > 0 then
    {class: "invalid",
     reasons: ([$malformed[] | "missing or not a decimal string: \(.)"] + $rec_failures + $delivery_malformed),
     counters: null}
  else
    ($step.sensor_counters) as $s
    | {seq_allocated: ($s.kernel_groups.seq_allocated | tonumber),
       recursion_misses: ($s.kernel_groups.recursion_misses | tonumber),
       file_stored: ($s.kernel_groups.file.stored | tonumber),
       file_store_failed: ($s.kernel_groups.file.store_failed | tonumber),
       file_emitted: ($s.kernel_groups.file.emitted | tonumber),
       file_reserve_failed: ($s.kernel_groups.file.rb_reserve_failed | tonumber),
       network_reserve_failed: ($s.kernel_groups.network.rb_reserve_failed | tonumber),
       network_track_failed: ($s.kernel_groups.network.track_failed | tonumber),
       process_reserve_failed: ($s.kernel_counters.rb_reserve_failed | tonumber),
       received: ($s.source_counters.received | tonumber),
       dropped_at_source: ($s.source_counters.dropped_at_source | tonumber),
       malformed: ($s.source_counters.malformed | tonumber),
       undelivered_at_stop: ($s.undelivered_at_stop | tonumber),
       kernel_seq_gaps: ($s.kernel_seq_gaps | tonumber),
       parser_accepted: ($s.pipeline.parser_accepted | tonumber),
       parser_rejected: ($s.pipeline.parser_rejected | tonumber),
       filtered: ($s.pipeline.filtered | tonumber),
       dropped_by_policy: ($s.pipeline.dropped_by_policy | tonumber),
       normalize_failed: ($s.pipeline.normalize_failed | tonumber),
       sequenced: ($s.pipeline.sequenced | tonumber),
       queue_dropped: ($s.pipeline.queue_dropped | tonumber),
       sink_accepted: ($s.pipeline.sink_accepted | tonumber),
       sink_rejected: ($s.pipeline.sink_rejected | tonumber)}
    | . + {kernel_reserve_failed_total:
             (.file_reserve_failed + .network_reserve_failed + .process_reserve_failed)}
    | . + {trailing_kernel_loss_not_seen_as_gaps: (.dropped_at_source - .kernel_seq_gaps)}
    # The two kinds of record the pipeline sequences, each from its own counters (see the header).
    | . + {data_to_sequencer: (.parser_accepted - .filtered - .dropped_by_policy - .normalize_failed)}
    | . + {lifecycle_sequenced: (.sequenced - .data_to_sequencer)}
    | . + {data_accepted_by_sink: (.sink_accepted - .lifecycle_sequenced)}
    | . + (if $d == null then {}
           else ($step.health_figures.at_stop) as $h
             | {normalized: ($h.normalized | tonumber),
                exhausted_drops: ($h.exhausted_drops | tonumber),
                lifecycle_generated: ($h.lifecycle_generated | tonumber)} end)
    | . as $c
    # Stage identities, checked on every step of the 422ac47 baseline before adoption.
    | [ (if $c.seq_allocated != $c.received + $c.dropped_at_source
         then "kernel numbered != received + dropped at source" else empty end),
        (if $c.dropped_at_source != $c.kernel_reserve_failed_total + $c.undelivered_at_stop
         then "dropped at source != kernel reservation failures + undelivered at stop"
         else empty end),
        (if $c.kernel_seq_gaps > $c.dropped_at_source
         then "sequence gaps exceed records dropped at source" else empty end),
        (if $c.received != $c.parser_accepted + $c.parser_rejected
         then "received != parser accepted + parser rejected" else empty end),
        (if $c.sequenced != $c.sink_accepted + $c.queue_dropped + $c.sink_rejected
         then "sequenced != sink accepted + queue dropped + sink rejected" else empty end),
        (if $c.data_to_sequencer < 0
         then "parser accepted < filtered + dropped by policy + normalization failures" else empty end),
        (if $c.lifecycle_sequenced < 0
         then "sequenced < data records handed to the sequencer" else empty end),
        (if $d == null and $c.lifecycle_sequenced != 0
         then "records sequenced beyond the data records in a step without delivery (unexplained)"
         else empty end),
        (if $d != null and $c.normalized != $c.data_to_sequencer
         then "normalized at stop != data records handed to the sequencer" else empty end),
        (if $d != null and $c.normalized + $c.lifecycle_generated != $c.sequenced + $c.exhausted_drops
         then "normalized + lifecycle generated != sequenced + exhausted drops" else empty end)
      ] as $identity_failures
    | if ($identity_failures | length) > 0 then
        {class: "invalid", reasons: $identity_failures, counters: $c}
      else
        [ (if $c.file_reserve_failed > 0 then "kernel reservation failures (file)" else empty end),
          (if $c.network_reserve_failed > 0 then "kernel reservation failures (network)"
           else empty end),
          (if $c.process_reserve_failed > 0 then "kernel reservation failures (process)"
           else empty end),
          (if $c.file_store_failed > 0 then "file calls not stored in the kernel" else empty end),
          (if $c.recursion_misses > 0 then "kernel recursion misses" else empty end),
          (if $c.network_track_failed > 0 then "network tracking failures" else empty end),
          (if $c.dropped_at_source > 0 then "dropped at source" else empty end),
          (if $c.trailing_kernel_loss_not_seen_as_gaps > 0
           then "trailing kernel loss not visible as sequence gaps" else empty end),
          (if $c.undelivered_at_stop > 0 then "undelivered at stop" else empty end),
          (if $c.kernel_seq_gaps > 0 then "kernel sequence gaps" else empty end),
          (if $c.file_emitted != $c.file_stored then "file records emitted != stored"
           else empty end),
          (if $c.malformed > 0 then "malformed records" else empty end),
          (if $c.parser_rejected > 0 then "parser rejections" else empty end),
          (if $c.normalize_failed > 0 then "normalization failures" else empty end),
          (if $c.dropped_by_policy > 0 then "dropped by policy" else empty end),
          (if $c.queue_dropped > 0 then "queue drops" else empty end),
          (if $c.sink_rejected > 0 then "sink rejections" else empty end),
          # Data events only: without delivery the collector has no lifecycle records (an identity
          # above), so this is the same comparison as before the correction for I1 steps.
          (if $c.data_accepted_by_sink != $c.seq_allocated
           then "sink accepted != records numbered by the kernel" else empty end),
          (if $d == null then empty else
             (if ($d.spool_loss | tonumber) > 0 then "spool loss" else empty end),
             (if ($d.transport_loss | tonumber) > 0 then "transport loss" else empty end),
             (if $d.drained != true then "spool not drained at stop" else empty end),
             (if $d.sender.pending_records > 0 then "records pending at stop" else empty end),
             (if $d.sender.quarantined_events > 0 then "quarantined records" else empty end),
             (if $d.sender.unsendable_records > 0 then "unsendable records" else empty end),
             (if $d.sender.settle_failures > 0 then "settle failures" else empty end),
             (if ($d.receiver_events | tonumber) != $c.data_accepted_by_sink
              then "receiver stored events != data events the spool accepted" else empty end),
             (if $c.exhausted_drops > 0 then "sequence numbers exhausted" else empty end),
             (if $d.receiver_lifecycle_records != $c.lifecycle_generated
              then "receiver stored lifecycle records != lifecycle records the collector generated"
              else empty end)
           end)
        ] as $losses
        | {class: (if ($losses | length) == 0 then "loss_free" else "lossy" end),
           reasons: $losses, counters: $c}
      end
  end
