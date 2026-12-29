# Why a pilot repetition is invalid (pre-registration section 3, rule 4), as a list; empty: valid.
# Arguments: --argjson step <capacity-step.json>, classification (capacity-classify.jq) and pacing
# (capacity-pacing.jq), and asked {rate, configuration, seconds, ring_bytes}, what the driver asked the
# step for. Loss is a result and never a reason here.
#   record_mismatch  the record is not of the repetition asked for: its rate, configuration, seconds or
#                    ring differ or are missing. It is never counted for the cell it was asked for
#   class_invalid    the record does not classify as loss_free or lossy
#   pacing           the generator did not offer the requested load (met is false)
#   pacing_unknown   the record lacks the counts pacing needs: a fault of the record, not of the load
#   latency_incomplete, control_incomplete, measures_incomplete
#                    the step's own judgement of its delivery times (I2), of W-control and of its other
#                    measures (capacity-measures.py): .delivery.latency.incomplete, .control.incomplete
#                    and .measure_faults say what is missing. A record without them is incomplete
# Only repetitions whose single reason is "pacing" can make a cell generator-limited. The driver adds
# clock_guard, step_failed for a step that failed, and record_unreadable for one that left no record.
[ (if [$step.requested_rate_per_second, $step.configuration, $step.requested_seconds, $step.ring_bytes]
     == [$asked.rate, $asked.configuration, $asked.seconds, $asked.ring_bytes] then empty
   else "record_mismatch" end),
  (if ($classification.class == "loss_free" or $classification.class == "lossy") then empty
   else "class_invalid" end),
  (if $pacing.met == true then empty elif $pacing.met == false then "pacing"
   else "pacing_unknown" end),
  (if $asked.configuration != "I2" or $step.delivery.latency.complete? == true then empty
   else "latency_incomplete" end),
  (if $step.control.complete? == true then empty else "control_incomplete" end),
  (if $step.measure_faults == [] then empty else "measures_incomplete" end) ]
