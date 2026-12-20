# Independent check of a process-only run's events against its workload manifest (Phase 1D live
# runs). Not part of the lab harness; used where the harness's checker does not judge the workload's
# children (signal mode). exit_code holds the raw wait status: 1792 is exit 7, 768 is exit 3.
# Usage: jq -s -r --arg w WORKLOAD_PID --arg e EXIT_CHILD_PID --arg n NESTED_PID --arg c CGROUP_ID
#        --arg id WORKLOAD_ID --argjson t '[TRUE_PIDS]' -f workload-detail-check.jq events.ndjson
def pid: (.process.pid|tostring);
def ev($p; $op): map(select(pid==$p and .event_type==$op));
def line(name; ok): "\(if ok then "PASS" else "FAIL" end) \(name)";
. as $all | ($t|map(tostring)) as $tp |
line("each manifest true child: one exec and one exit with status 0, the same start time, parent the workload";
     [$tp[] as $p | ($all|ev($p;"process_exec")) as $x | ($all|ev($p;"process_exit")) as $y
      | ($x|length)==1 and ($y|length)==1 and $y[0].exit_code==0
        and $x[0].process.start_time_ns==$y[0].process.start_time_ns and ($x[0].parent.pid|tostring)==$w] | all),
line("the exit-code child exits 7 (raw 1792)"; (ev($e;"process_exit")|map(.exit_code)) == [1792]),
line("the nested shell exits 3 (raw 768)"; (ev($n;"process_exit")|map(.exit_code)) == [768]),
line("the workload exits 0"; (ev($w;"process_exit")|map(.exit_code)) == [0]),
line("one grandchild `true`, outside the manifest, with the nested shell as parent";
     [.[] | select(.event_type=="process_exec" and .process.comm=="true" and ((pid) as $p | $tp|index($p))==null) | .parent.pid|tostring] == [$n]),
line("every event: uid 1000, the workload's cgroup, the run's synthetic workload ID";
     all(.[]; .process.uid==1000 and .cgroup_id==$c and .synthetic_workload_id==$id)),
line("no process other than the workload, its 7 children and the grandchild"; ([.[]|pid]|unique|length)==9),
line("17 events: 8 exec and 9 exit"; length==17 and ([.[]|select(.event_type=="process_exec")]|length)==8)
