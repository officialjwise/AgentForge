# Pacing decision of one capacity step: did the load generator offer the requested load?
# Input: capacity-step.json (schema 1.2 or 1.3; 1.3 adds health_figures, which pacing ignores). Argument: --argjson tolerance_ppm <0..50000>.
# Output: {applicable, met, reason, target_opens, offered_opens, shortfall_opens,
#          achieved_exact, tolerance_ppm, generator_met_requested_rate}.
#
# This is not a capture criterion. Capture is judged by capacity-classify.jq: a step is loss-free
# only when every record the kernel numbered reached the sink with zero loss at every stage. The
# pacing decision only says whether the offered load matched the requested rate, so that a
# loss-free step is not counted as evidence for a rate the generator did not reach.
#
# A paced step is met when the generator issued at least target * (1 - tolerance) opens and its
# exact achieved rate (opens / elapsed) is at least rate * (1 - tolerance). The tolerance covers
# the last few opens that the 30 s deadline cuts (at most 57 of 375 000, 152 ppm, in the
# corrected 60fb75a sweep). A paced step without the counts is not judged (met null): the caller
# treats it as an invalid record. A burst is unpaced, so the decision does not apply.

def count: type == "number" and . >= 0 and . == floor;

if (.burst_opens | count) and .burst_opens > 0 then
  {applicable: false, met: true, reason: "unpaced burst", tolerance_ppm: $tolerance_ppm}
elif (.requested_rate_per_second | count) and .requested_rate_per_second > 0
     and (.offered_opens | count) and (.workload_target_opens | count)
     and (.workload_elapsed_ns | count) and .workload_target_opens > 0
     and .workload_elapsed_ns > 0 then
  (.workload_target_opens - .offered_opens) as $short
  | (.offered_opens * 1e9 / .workload_elapsed_ns) as $achieved
  | ($short * 1000000 <= .workload_target_opens * $tolerance_ppm) as $count_ok
  | ($achieved * 1000000 >= .requested_rate_per_second * (1000000 - $tolerance_ppm)) as $rate_ok
  | {applicable: true, met: ($count_ok and $rate_ok),
     reason: (if $count_ok and $rate_ok then "offered load within tolerance"
              elif $count_ok then "achieved rate below the requested rate beyond tolerance"
              else "opens short of the target beyond tolerance" end),
     target_opens: .workload_target_opens, offered_opens: .offered_opens,
     shortfall_opens: $short, achieved_exact: (($achieved * 1000 | round) / 1000),
     tolerance_ppm: $tolerance_ppm,
     generator_met_requested_rate:
       (if has("workload_met_requested_rate") then .workload_met_requested_rate else null end)}
else
  {applicable: true, met: null,
   reason: "paced step without requested_rate_per_second, offered_opens, workload_target_opens or workload_elapsed_ns",
   tolerance_ppm: $tolerance_ppm}
end
