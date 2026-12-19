# Independent check of Phase 1D live run 6: `run-file-net.sh --mode file-net --delivery` at
# a5898c1. Not part of the lab harness. Written on 2026-12-18, before run 6's output was seen, and
# committed before the run. file-net-delivery-check.sh runs it and adds the checks jq cannot make
# (a scan of every file for the privacy markers, the removal of the keys and stores, the harness's
# recorded commit, exit status and detach counts).
#
# Expected: the workload af_lab_workload runs once in the allowlisted cgroup: the manifest's file
# system calls under the synthetic root and its loopback TCP connections. The control workload runs
# the same calls outside that cgroup and must not appear. The loader sends its events and lifecycle
# records through the encrypted spool and the sender over TLS 1.3 to one test receiver (r1) that
# runs for the whole run: one session, ended by the collector's ERROR shutting_down at its stop.
# Nothing is lost at any stage, so no loss marker exists anywhere; every sequence number 1..n is a
# data event or a lifecycle record, exactly once.
#
# The expected hooks and not-observed items are copied from
# native/forge-sensor/tests/lab/expectations/file-net.json at a5898c1, so this file does not
# depend on the working tree.
#
# Inputs (each --slurpfile, an array of documents):
#   $c summary.json  $x export-report.json  $r1 delivery/r1-summary.json  $h health.ndjson
#   $l lifecycle.ndjson  $e events.ndjson  $m workload.manifest.json  $cm control.manifest.json
#   $cap capability-report.json  $pol redaction-policy.json
# Prints one "PASS <name>" or "FAIL <name>" line per check, then INFO lines. A check whose
# expression fails (a missing member, a value of the wrong type) prints FAIL, never PASS.
# 64-bit counters are decimal strings in these documents; they are compared as strings, or
# converted with tonumber only where they are small counts.

def verdict(f): try ([f] | if length == 1 and .[0] == true then "pass" else "fail" end)
  catch "error";
def line(name; ok): verdict(ok) as $v
  | if $v == "pass" then "PASS \(name)"
    elif $v == "fail" then "FAIL \(name)"
    else "FAIL \(name) (an input is missing or malformed)" end;
def n: if type == "string" then tonumber else error("not a decimal string") end;
def z(o): [o[]] | all(. == 0);
def by_sequence: sort_by(.sequence | n);
def zero_loss: . == {"kernel": "0", "staging": "0", "pipeline": "0", "spool": "0", "transport": "0"};
def same_step($s):
  .operation == $s.operation and .tid == $s.tid and .flags.raw == $s.flags and .mode == $s.mode
  and (if $s.dirfd == null then .dirfd == {"kind": "cwd", "fd": null}
       else .dirfd == {"kind": "descriptor", "fd": $s.dirfd} end)
  and (if $s.errno == 0 then .result == "ok" and .errno == null else .errno == $s.errno end)
  and .path == $s.path and .path_redaction == $s.path_redaction
  and .path_truncated == $s.path_truncated
  and .new_path == $s.new_path and .new_path_redaction == $s.new_path_redaction;

["tp_btf/inet_sock_set_state", "tp_btf/sched_process_exec", "tp_btf/sched_process_exit",
 "tp_btf/sys_enter", "tp_btf/sys_exit"] as $hooks |
["file_content", "file_read_write_data", "file_descriptor_operations", "mmap", "io_uring",
 "splice_sendfile_copy_file_range", "path_resolution", "other_path_syscalls",
 "compat_32bit_syscalls", "tcp_inbound_accept", "tcp_connect_errno", "udp", "unix_sockets",
 "raw_and_packet_sockets", "packet_payloads", "tls_content", "dns_names", "http_metadata"]
  as $not_observed |
["open", "creat", "unlink", "rename"] as $legacy_vias |
"lab-file-net" as $workload_id |

($c[0]) as $sum | ($sum.delivery) as $d | ($d.sender) as $snd | ($x[0]) as $exp |
($r1[0]) as $one | ($m[0]) as $man | ($cm[0]) as $ctl | ($cap[0]) as $rep | ($pol[0]) as $policy |
($d.stream.last_sequence) as $lastn | ($lastn | tostring) as $last |
($d.stream.boot_id) as $boot | ($d.stream.stream_epoch | tostring) as $epoch |
($d.stream.stream_nonce) as $nonce |
($e | by_sequence) as $ev | ($l | by_sequence) as $lc |
($ev | map(select(.schema == "agentforge.sensor.file_event"))) as $files |
($ev | map(select(.schema == "agentforge.sensor.network_event"))) as $nets |
($ev | map(select(.schema == "agentforge.sensor.process_event"))) as $procs |
($procs | map(select(.event_type == "process_exec"))) as $execs |
($procs | map(select(.event_type == "process_exit"))) as $exits |
($lc | map(.lifecycle_type)) as $types |
($lc | map(select(.lifecycle_type == "heartbeat"))) as $beats |
($man.file_ops | map(select(.emitted == true))) as $steps |
(reduce $steps[] as $s ({at: 0, matched: [], missing: []};
   .at as $at
   | ([range($at; $files | length) | select($files[.] | same_step($s))] | first) as $i
   | if $i == null then .missing += [$s.step]
     else .matched += [$files[$i].sequence] | .at = $i + 1 end)) as $match |
($files | map(select(.sequence as $q | ($match.matched | any(. == $q)) | not))) as $others |
"\($man.root)/secret" as $secret |
(if ($execs | length) == 1 then $execs[0] else null end) as $exec |

# The receiver r1: one session for the whole run.
line("r1: one connection, one session, established and ended once; no accept failure, busy refusal, HELLO timeout, connection failure or epoch reuse; none active";
     $one.format == "agentforge.sensor.receiver_summary" and $one.sessions.connections_accepted == 1
     and $one.sessions.started == 1 and $one.sessions.established == 1
     and ([$one.sessions.ended[]] | add) == 1 and $one.sessions.accept_failures == 0
     and $one.sessions.refused_busy == 0 and $one.sessions.hello_timeouts == 0
     and $one.sessions.connection_failures == 0 and $one.sessions.epoch_reused == 0
     and $one.sessions.active == 0),
line("r1: the session ended by the collector's ERROR; the only ERROR received is shutting_down, and r1 sent none";
     $one.sessions.ended.error_received == 1 and $one.errors_received.shutting_down == 1
     and ([$one.errors_received[]] | add) == 1 and z($one.errors_sent)),
line("r1: no crash point, no batch rejected or duplicated, no recovery work, storage failure, capacity rejection or heartbeat timeout";
     $one.crash_point_reached == false and z($one.batches.rejected) and $one.batches.duplicate == 0
     and z($one.store.recovery) and $one.store.run.storage_failures == 0
     and $one.store.run.capacity_rejections == 0 and $one.heartbeats.timeouts == 0),
line("r1's stream state: one stream of the collector, no holes, contiguous to the loader's last sequence, with the loader's boot, epoch and nonce";
     ($one.stream_state.streams | length) == 1
     and $one.stream_state.streams[0].collector_id == $sum.collector_id
     and $one.stream_state.streams[0].boot_id == $boot
     and $one.stream_state.streams[0].stream_epoch == $epoch
     and $one.stream_state.streams[0].stream_nonce == $nonce
     and $one.stream_state.streams[0].highest_contiguous_sequence == $last
     and $one.stream_state.streams[0].ranges == []),

# The sender and the loader's delivery account.
line("sender: one connect attempt, one session, no reconnect; every batch sent was durably acknowledged, and r1 accepted exactly those batches";
     $snd.connect_attempts == 1 and $snd.sessions == 1 and $snd.reconnects == 0
     and $snd.batches_sent >= 1 and $snd.durable_acks == $snd.batches_sent
     and $snd.non_durable_acks == 0 and $one.batches.accepted == $snd.batches_sent),
line("sender: no duplicate, coverage settlement, retryable rejection, quarantine, unsendable record, settle failure or loss batch";
     $snd.duplicates == 0 and $snd.settled_by_coverage == 0 and $snd.retryable_rejections == 0
     and $snd.quarantined == 0 and $snd.quarantined_events == 0 and $snd.unsendable_records == 0
     and $snd.settle_failures == 0 and $snd.loss_batches_sent == 0),
line("the loader drained its spool: nothing pending, no spool or transport loss, no delivery degradation";
     $d.drained == true and $snd.pending_records == 0 and $d.spool_loss == 0
     and $d.transport_loss == 0 and $d.degraded_reasons == []),

# What the receiver's log holds, as the export read it back.
line("export: one stream with the loader's boot, epoch and nonce, sequences 1 to the loader's last, in order; r1's batches once each; nothing torn, duplicated, rejected or of another collector";
     $exp.format == "agentforge.sensor.receiver_export" and $exp.collector_id == $sum.collector_id
     and ($exp.streams | length) == 1 and $exp.streams[0].boot_id == $boot
     and $exp.streams[0].stream_epoch == $epoch and $exp.streams[0].stream_nonce == $nonce
     and $exp.streams[0].first_sequence == "1" and $exp.streams[0].last_sequence == $last
     and $exp.streams[0].out_of_order_batches == 0 and $exp.streams[0].batches == $one.batches.accepted
     and $exp.batches.new == $one.batches.accepted and $exp.batches.duplicate == 0
     and $exp.batches.rejected == 0 and $exp.batches.other_collectors == 0
     and $exp.store.duplicate_entries == 0 and $exp.store.torn_entries_truncated == 0
     and $exp.store.replay_rejected_entries == 0),
line("export: no loss marker and no loss-marked sequence";
     $exp.loss_markers.count == 0 and $exp.loss_markers.sequences == 0
     and $exp.loss_markers.listed == [] and $exp.loss_markers.truncated == false
     and $exp.streams[0].loss_marked_sequences == 0),
line("export: its record counts equal the events and lifecycle records exported";
     $exp.records.events == ($e | length) and $exp.records.lifecycle == ($l | length)
     and $exp.streams[0].events == ($e | length) and $exp.streams[0].lifecycle == ($l | length)),

# The stream.
line("every sequence 1..n is exactly one data event or lifecycle record; n is the loader's last sequence";
     ([$e[].sequence | n] + [$l[].sequence | n]) as $all
     | ($lastn | type) == "number" and $lastn >= 1 and ($all | length) == $lastn
     and ($all | unique | length) == $lastn and ($all | min) == 1 and ($all | max) == $lastn),
line("every event and lifecycle record is a live_kernel record of this collector, boot and stream epoch";
     ($ev + $lc) | length > 0 and all(.[]; .source_kind == "live_kernel"
       and .collector_id == $sum.collector_id and .boot_id == $boot and .stream_epoch == $epoch)),
line("lifecycle: sensor_start at 1, config_loaded at 2 (lab-delivery-file-net), sensor_stop at n, at least one heartbeat between; no other type";
     ($lc | length) >= 4 and $lc[0].lifecycle_type == "sensor_start" and $lc[0].sequence == "1"
     and $lc[1].lifecycle_type == "config_loaded" and $lc[1].sequence == "2"
     and $lc[1].config_version == "lab-delivery-file-net"
     and $lc[-1].lifecycle_type == "sensor_stop" and $lc[-1].sequence == $last
     and ($types[2:-1] | length) >= 1 and ($types[2:-1] | all(. == "heartbeat"))
     and all($lc[]; .schema == "agentforge.sensor.lifecycle_event"
       and (.schema_version | startswith("1.")))),
line("sensor_start: the five expected hooks, each attached";
     ($lc[0].hooks | map(.name) | sort) == $hooks and ($lc[0].hooks | all(.status == "attached"))),
line("heartbeats and sensor_stop: zero loss at all five stages; uptimes increase";
     ($beats + [$lc[-1]]) as $timed
     | ($timed | all(.loss | zero_loss))
     and ([$timed[].uptime_ns | n] | . == sort and (unique | length) == length)),

# The loader's summary.
line("loader: completed, stopped by SIGINT, final state stopped, no degraded reason, no BPF descriptor left";
     $sum.schema == "agentforge.sensor.lab_smoke_summary" and $sum.result == "completed"
     and $sum.stop_reason == "SIGINT" and $sum.final_state == "stopped"
     and $sum.degraded_reasons == [] and $sum.bpf_descriptors_after_stop == 0),
line("loader: effective capabilities exactly cap_bpf and cap_perfmon; file and network groups required; open mode all; the lab redaction policy lab-file-net-1";
     ($sum.effective_capabilities | sort) == ["cap_bpf", "cap_perfmon"]
     and $sum.hook_groups == {"file": "required", "network": "required"}
     and $sum.file_open_mode == "all" and $policy.policy_version == "lab-file-net-1"
     and $sum.redaction_policy_version == $policy.policy_version),
line("loader: the five expected hooks attached, each required";
     ($sum.hooks | map(.name) | sort) == $hooks
     and ($sum.hooks | all(.status == "attached" and .detail == "required"))),
line("loader: all six reconciliation identities hold";
     ($sum.reconciliation | length) == 6 and ([$sum.reconciliation[]] | all(. == true))),
line("loader: zero loss: no ring-buffer reservation failure in any group, no kernel sequence gap, nothing dropped at the source, malformed, rejected, failed to normalize, dropped from the queue, refused by the sink or left undelivered";
     $sum.kernel_counters.rb_reserve_failed == "0"
     and $sum.kernel_groups.file.rb_reserve_failed == "0"
     and $sum.kernel_groups.network.rb_reserve_failed == "0" and $sum.kernel_seq_gaps == "0"
     and $sum.source_counters.dropped_at_source == "0" and $sum.source_counters.malformed == "0"
     and $sum.pipeline.parser_rejected == "0" and $sum.pipeline.normalize_failed == "0"
     and $sum.pipeline.queue_dropped == "0" and $sum.pipeline.sink_rejected == "0"
     and $sum.undelivered_at_stop == "0"),
line("loader: no file call or socket failed to enter its map, and no 32-bit call was ignored";
     $sum.kernel_groups.file.store_failed == "0" and $sum.kernel_groups.network.track_failed == "0"
     and $sum.kernel_groups.file.compat_ignored == "0"),
line("loader: the kernel numbered what userspace received; events = accepted - filtered - dropped by policy; sequenced = sink accepted = n = events + lifecycle records";
     $sum.pipeline as $p
     | $sum.kernel_groups.seq_allocated == $sum.source_counters.received
     and $p.parser_accepted == $sum.source_counters.received
     and ($e | length) == (($p.parser_accepted | n) - ($p.filtered | n) - ($p.dropped_by_policy | n))
     and ($p.sequenced | n) == $lastn and $p.sink_accepted == $p.sequenced
     and ($sum.last_sequence | n) == $lastn and ($l | length) == $lastn - ($e | length)),
line("policy: dropped_by_policy equals the manifest's dropped steps, at least one; the only drop rule is <root>/secret";
     ([$man.file_ops[] | select(.emitted == false)] | length) as $dropped
     | $dropped >= 1 and $man.dropped_by_policy == $dropped
     and ($sum.pipeline.dropped_by_policy | n) == $dropped
     and ([$policy.rules[] | select(.action == "drop_event") | .prefix] == [$secret])),

# Attribution and the workload's process.
line("every event: the workload's cgroup (the only allowlisted one) and UID, synthetic workload lab-file-net, attributed by the configured cgroup with high confidence as a synthetic test workload";
     $sum.cgroup_allowlist == [$man.cgroup_id] and ($ev | length) > 0
     and ($ev | all(.cgroup_id == $man.cgroup_id and .process.uid == $man.uid
       and .synthetic_workload_id == $workload_id and .workload.id == $workload_id
       and .workload.resolution_method == "static_cgroup_map"
       and .workload.attribution_method == "configured_cgroup"
       and .workload.confidence == "high" and .workload.workload_class == "synthetic_test"))),
line("every event in a Phase 1D contract: process 1.2, file 1.1, network 1.1";
     ($ev | all((.schema == "agentforge.sensor.process_event" and .schema_version == "1.2")
       or (.schema == "agentforge.sensor.file_event" and .schema_version == "1.1")
       or (.schema == "agentforge.sensor.network_event" and .schema_version == "1.1")))),
line("the workload's exec: exactly one exec, of the manifest's PID, command af_lab_workload, parent the manifest's parent";
     $exec != null and $exec.process.pid == $man.pid and $exec.process.comm == $man.comm
     and $man.comm == "af_lab_workload" and $exec.parent.pid == $man.ppid),
line("the workload's exit: one exit with status 0 and the exec's process key; every other exit is the workload's parent";
     ($exits | map(select(.process.pid == $man.pid))) as $own
     | ($own | length) == 1 and $own[0].exit_code == 0
     and $own[0].process.start_time_ns == $exec.process.start_time_ns
     and ($exits | all(.process.pid == $man.pid or .process.pid == $man.ppid))),
line("every file and network event: the workload's PID and start time from its exec, after the exec in sequence";
     ($files + $nets) | length > 0 and all(.[]; .process.pid == $man.pid
       and .process.start_time_ns == $exec.process.start_time_ns
       and (.sequence | n) > ($exec.sequence | n))),

# File system calls against the manifest.
line("file steps: the manifest's \($steps | length) emitted steps are reported in its order with operation, thread, dirfd, flags, mode, result, path, truncation and redaction\(if ($match.missing | length) > 0 then " (missing: \($match.missing | join(", ")))" else "" end)";
     $man.done == true and ($steps | length) >= 1 and $match.missing == []),
line("no path in clear or by prefix outside the manifest's steps: every other file event's paths are <redacted>";
     $others | all(.path == "<redacted>" and .path_redaction == "redacted"
       and (.new_path == null or .new_path == "<redacted>"))),
line("no event path under the dropped directory; no event or lifecycle record names the control workload's directory";
     ($ctl.root | type) == "string" and ($ctl.root | length) > 0
     and ($files | all(([.path, .new_path] | map(select(. != null)))
       | all(startswith($secret) | not)))
     and (($ev + $lc) | all(tojson | contains($ctl.root) | not))),
line("the unreadable path is counted: kernel file read errors equal the manifest's unavailable steps";
     ([$steps[] | select(.path_redaction == "unavailable")] | length) as $unavailable
     | $unavailable >= 1 and ($sum.kernel_groups.file.read_errors | n) == $unavailable),

# Loopback TCP against the manifest.
($man.tcp[] as $t
 | ($nets | map(select(.family == $t.family and .dst_addr == $t.dst_addr
     and .dst_port == $t.dst_port))) as $te
 | line("TCP step \($t.step) (\($t.family), \(if $t.established then "established" else "refused" end)): \(if $t.established then "connect, established and close" else "connect and close, without established," end) on one socket cookie, to loopback, attributed by process context then the socket map\(if $t.established then ", with the manifest's source port" else "" end)";
     ($te | map(.operation)) == (if $t.established then ["tcp_connect", "tcp_established", "tcp_close"]
                                 else ["tcp_connect", "tcp_close"] end)
     and ($te | map(.socket_cookie) | unique | length) == 1
     and ($te[0].socket_cookie | type) == "string" and $te[0].socket_cookie != "0"
     and ($te | all(.protocol == "tcp" and .direction == "outbound" and .addr_scope == "loopback"))
     and $te[0].attribution == "process_context" and $te[0].new_state == "syn_sent"
     and ($te[1:] | all(.attribution == "socket_map"))
     and $te[-1].new_state == "close"
     and (if $t.established then ($te[1].new_state == "established" and $te[1].src_port == $t.src_port)
          else true end))),
line("network: the manifest has TCP steps, and no network event outside its connections";
     ($man.tcp | length) >= 2
     and ($nets | length) == ([$man.tcp[] | if .established then 3 else 2 end] | add)
     and ($nets | all(. as $ne | $man.tcp | any(.family == $ne.family and .dst_addr == $ne.dst_addr
       and .dst_port == $ne.dst_port)))),

# The out-of-scope control workload.
line("control workload: completed in another cgroup; no event of its PID or cgroup";
     $ctl.done == true and $ctl.cgroup_id != $man.cgroup_id and $ctl.pid != $man.pid
     and ($ev | all(.process.pid != $ctl.pid and .cgroup_id != $ctl.cgroup_id))),
line("out-of-scope activity was filtered in the kernel by every hook group";
     ($sum.kernel_counters.filtered | n) > 0 and ($sum.kernel_groups.file.enter_filtered | n) > 0
     and ($sum.kernel_groups.network.filtered | n) > 0),

# Declared coverage.
line("capability report 1.1: start ok, the five hooks attached, effective capabilities exactly cap_bpf and cap_perfmon, no CAP_SYS_ADMIN in the bounding set";
     $rep.schema == "agentforge.sensor.capability_report" and $rep.schema_version == "1.1"
     and $rep.start == "ok" and $rep.source_kind == "live_kernel"
     and ($rep.hooks | map(.name) | sort) == $hooks and ($rep.hooks | all(.status == "attached"))
     and ($rep.capabilities.effective | sort) == ["cap_bpf", "cap_perfmon"]
     and $rep.capabilities.bounding_has_sys_admin == false
     and $rep.redaction_policy_version == $policy.policy_version),
line("coverage: the same in the capability report, the summary and the last health line; aarch64; the legacy path calls not_applicable and every other operation attached; every expected not-observed item listed";
     $rep.coverage == $sum.coverage and $rep.coverage == $h[-1].coverage
     and $rep.coverage.architecture == "aarch64" and $rep.coverage.file_open_mode == "all"
     and ($rep.coverage.operations | length) > 0
     and ($rep.coverage.operations | all(if (.via as $v | $legacy_vias | any(. == $v))
                                         then .status == "not_applicable"
                                         else .status == "attached" end))
     and ($not_observed - $rep.coverage.not_observed) == []),

# Local health.
line("health: every line contract 1.3 and live_kernel, every loss it reports zero, no degraded reason but transport_not_started";
     ($h | length) >= 2
     and ($h | all(.schema == "agentforge.sensor.health" and .schema_version == "1.3"
       and .source_kind == "live_kernel" and .degraded_reasons == []
       and (.extended_degraded_reasons - ["transport_not_started"]) == []
       and ([.loss[] | select(. != null)] | all(. == "0"))))
     and ($h[-1].loss | zero_loss)),
line("health: transport_not_started only before the transport first started, never again; the last line stopped";
     ([$h[] | (.extended_degraded_reasons | any(. == "transport_not_started"))]) as $flags
     | ($flags | index(false)) as $first
     | $first != null and ($flags[$first:] | all(. == false)) and $h[-1].state == "stopped"),

# Facts for the record.
"INFO stream last_sequence=\($last) events=\($e | length) (process \($procs | length), file \($files | length), network \($nets | length)) lifecycle=\($l | length) heartbeats=\($beats | length)",
"INFO file steps matched=\($match.matched | length) of \($steps | length); other file events=\($others | length) (all redacted when the line above passes); dropped_by_policy=\($sum.pipeline.dropped_by_policy)",
"INFO tcp \([$man.tcp[] | "\(.step):\(if .established then "established" else "refused" end)"] | join(" ")) ipv6=\($man.ipv6)",
"INFO r1 accepted=\($one.batches.accepted) duplicate=\($one.batches.duplicate) ended=\($one.sessions.ended | tojson)",
"INFO sender connect_attempts=\($snd.connect_attempts) sessions=\($snd.sessions) batches_sent=\($snd.batches_sent) durable_acks=\($snd.durable_acks) loss_batches_sent=\($snd.loss_batches_sent)",
"INFO kernel seen=\($sum.kernel_counters.seen) filtered=\($sum.kernel_counters.filtered) emitted=\($sum.kernel_counters.emitted) file_emitted=\($sum.kernel_groups.file.emitted) network_emitted=\($sum.kernel_groups.network.emitted) seq_allocated=\($sum.kernel_groups.seq_allocated)",
"INFO visibility gaps (counted, not loss): exit_without_enter=\($sum.kernel_groups.file.exit_without_enter) recursion_misses=\($sum.kernel_groups.recursion_misses) unattributed_transitions=\($sum.kernel_groups.network.unattributed_transitions)",
"INFO health lines=\($h | length) states=\([$h[].state] | join(","))"
