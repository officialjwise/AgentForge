# Why a try of a baseline series is not valid, as a list; empty: valid. Loss is a result, never a reason here.
# The names are those of baseline-rules.py; the driver adds record_unreadable, clock_guard and host_limited.
# Arguments: --argjson step <capacity-step.json>, classification (capacity-classify.jq), pacing
# (capacity-pacing.jq), checks (step-checks.json), exit (the step's exit status), and asked {rate, opens,
# configuration, seconds, ring_bytes, max_collector_bytes, calculation, loop}: rate and seconds are 0 for a
# burst, opens is 0 for a paced run, max_collector_bytes counts for I2 only, calculation is the number of
# rounds or 0.
#   disk             the step stopped for lack of space (exit 3)
#   step_failed      the harness's checks failed, unless the only failures are the delivery checks of a run
#                    whose receiver refused batches at its limit
#   receiver_limit   the test receiver refused at least one batch because its log had reached its limit
#   receiver_setting the receiver did not run with the limit asked for, or the record does not say so
#   record_mismatch  the record is not of the run asked for, or not of step schema 1.7
#   class_invalid, pacing, pacing_unknown, latency_incomplete, control_incomplete, measures_incomplete
#                    as in capacity-pilot-reasons.jq
# A burst has no pacing and its latency is not judged. Its control needs to have run from before the burst
# until after it; how many of its planned operations it managed is shown and does not decide.
def few: "fewer than 95 % of the planned operations";
($asked.opens > 0) as $burst
| ($step.receiver_limit.capacity_rejections?) as $refused
| ($asked.configuration == "I2" and ($refused | type) == "number" and $refused > 0) as $at_limit
| if $exit == 3 then ["disk"] else
  [ (if $exit == 0 then empty
     elif $at_limit and $exit == 1 and $checks.loader_exit == 0 and $checks.detach_ok == true
          and $checks.check_exit == 0 and $checks.exported == true and $checks.delivery_exit == 1 then empty
     else "step_failed" end),
    (if $at_limit then "receiver_limit" else empty end),
    (if $asked.configuration != "I2" or $step.receiver_limit.max_collector_bytes? == $asked.max_collector_bytes
     then empty else "receiver_setting" end),
    (if [$step.schema_version, $step.requested_rate_per_second, $step.burst_opens, $step.configuration,
         $step.requested_seconds, $step.ring_bytes]
        == ["1.7", $asked.rate, $asked.opens, $asked.configuration, $asked.seconds, $asked.ring_bytes]
        and ($step | has("cause_test")) == ($asked.calculation > 0)
        and ($step.cause_test.calculation.first_rounds? // $asked.calculation) == $asked.calculation
        and ($step.cause_test.loop? == true) == $asked.loop then empty
     else "record_mismatch" end),
    (if ($classification.class == "loss_free" or $classification.class == "lossy") then empty
     else "class_invalid" end),
    (if $pacing.met == true then empty elif $pacing.met == false then "pacing" else "pacing_unknown" end),
    (if $asked.configuration != "I2" or $burst or $step.delivery.latency.complete? == true then empty
     else "latency_incomplete" end),
    (if $step.control.complete? == true or ($burst and $step.control.incomplete? == [few]) then empty
     else "control_incomplete" end),
    (if $step.measure_faults == [] then empty else "measures_incomplete" end) ]
  end
