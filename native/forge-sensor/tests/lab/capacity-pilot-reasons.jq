# Why a pilot repetition is invalid (pre-registration section 3, rule 4), as a list; empty: valid.
# Arguments: --argjson step <capacity-step.json>, classification (capacity-classify.jq) and pacing
# (capacity-pacing.jq). Loss is a result and never a reason here.
#   class_invalid    the record does not classify as loss_free or lossy
#   pacing           the generator did not offer the requested load (met is false)
#   pacing_unknown   the record lacks the counts pacing needs: a fault of the record, not of the load
# Only repetitions whose single reason is "pacing" can make a cell generator-limited. The driver adds
# clock_guard, and step_failed for a step that failed.
[ (if ($classification.class == "loss_free" or $classification.class == "lossy") then empty
   else "class_invalid" end),
  (if $pacing.met == true then empty elif $pacing.met == false then "pacing"
   else "pacing_unknown" end) ]
