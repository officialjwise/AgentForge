# Independent session-end and loss-reconciliation check for the spool-full scenario (Phase 1D live
# run 5). Not part of the lab harness. Written before run 5's output was seen.
#
# Expected: the first receiver instance (r1) receives the workload's events, then the harness stops
# it cleanly (SIGTERM): it sends ERROR shutting_down on its one session and writes its summary.
# While no receiver is up, the collector keeps appending lifecycle records until the 32 KiB budget
# (with its fixed 16 KiB terminal reserve) makes the spool drop batches; the drops are marked by
# spool loss markers (stage spool, reason spool_budget). The sender's connect attempts are refused
# meanwhile. The second instance (r2) opens the same log, recovers exactly what r1 stored and serves
# one session: the sender delivers the backlog and the markers, and closes with ERROR shutting_down
# at its stop. The stop record reports the spool's loss and nothing else; every sequence number of
# the stream is a data event, a lifecycle record or a marked loss, exactly once.
#
# 64-bit values are compared as decimal strings, never as JSON numbers (docs/api/conventions.md).
#
# Usage: jq -r --slurpfile c <run>/summary.json --slurpfile x <run>/export-report.json \
#          --slurpfile r1 <run>/delivery/r1-summary.json --slurpfile h <run>/health.ndjson \
#          --slurpfile l <run>/lifecycle.ndjson --slurpfile e <run>/events.ndjson \
#          -f session-end-check-spoolfull.jq <run>/delivery/r2-summary.json
def z(o): [o[]] | all(. == 0);
def line(name; ok): "\(if ok then "PASS" else "FAIL" end) \(name)";
def reasons: ((.degraded_reasons // []) + (.extended_degraded_reasons // []));
def clean_sessions: .accept_failures == 0 and .refused_busy == 0 and .hello_timeouts == 0
  and .connection_failures == 0 and .epoch_reused == 0 and .active == 0;
($c[0]) as $sum | ($sum.delivery) as $d | ($d.sender) as $snd | ($x[0]) as $exp | ($r1[0]) as $one |
($d.stream.last_sequence | tostring) as $last | ($d.stream.stream_epoch | tostring) as $epoch |
($exp.loss_markers) as $m | ($m.listed) as $marks |
([$marks[] | [range((.from_sequence | tonumber); (.to_sequence | tonumber) + 1)]] | add // []) as $marked |
([$e[].sequence | tonumber] + [$l[].sequence | tonumber] + $marked) as $all |
($l | map(select(.lifecycle_type == "heartbeat"))) as $beats |
($l | map(select(.lifecycle_type == "loss_marker"))) as $lmk |
($l[-1]) as $stop |
.sessions as $s | $s.ended as $en |

# r1: the receiver the harness stopped while the collector ran.
line("r1 stopped cleanly: no crash point, summary written, one session, established, ended once";
     $one.crash_point_reached == false and $one.sessions.started == 1 and $one.sessions.established == 1
     and ([$one.sessions.ended[]] | add) == 1 and ($one.sessions | clean_sessions)),
line("r1's session ended by its own ERROR at its stop, the only ERROR it sent is shutting_down, and it received none";
     $one.sessions.ended.error_sent == 1 and $one.errors_sent.shutting_down == 1
     and ([$one.errors_sent[]] | add) == 1 and z($one.errors_received)),
line("r1 rejected no batch; no storage failure, capacity rejection or heartbeat timeout; it started from an empty log";
     z($one.batches.rejected) and $one.store.run.storage_failures == 0 and $one.store.run.capacity_rejections == 0
     and $one.heartbeats.timeouts == 0 and $one.store.recovery.entries == 0),

# r2: the receiver that came back on the same port and log.
line("r2 is a clean instance that recovered exactly what r1 stored: nothing torn, duplicated or rejected at replay";
     .crash_point_reached == false and .store.recovery.collectors == 1
     and .store.recovery.entries == $one.batches.accepted and .store.recovery.torn_entries_truncated == 0
     and .store.recovery.duplicate_entries == 0 and .store.recovery.replay_rejected_entries == 0),
line("r2 served exactly one session, established, ended once by the collector's ERROR; the only ERROR received is shutting_down, none sent";
     $s.started == 1 and $s.established == 1 and ([$en[]] | add) == 1 and $en.error_received == 1
     and .errors_received.shutting_down == 1 and ([.errors_received[]] | add) == 1 and z(.errors_sent)
     and ($s | clean_sessions)),
line("r2 rejected no batch; at most one duplicate; no storage failure, capacity rejection or heartbeat timeout";
     z(.batches.rejected) and .batches.duplicate <= 1 and .store.run.storage_failures == 0
     and .store.run.capacity_rejections == 0 and .heartbeats.timeouts == 0),
line("r2's stream state: one stream of the collector, no holes, contiguous to the collector's last sequence, same nonce";
     (.stream_state.streams | length) == 1 and .stream_state.streams[0].ranges == []
     and .stream_state.streams[0].highest_contiguous_sequence == $last
     and .stream_state.streams[0].stream_nonce == $d.stream.stream_nonce),

# The sender.
line("sender: two sessions, at least one reconnect, and connect attempts refused while no receiver was up";
     $snd.sessions == 2 and $snd.reconnects >= 1 and $snd.connect_attempts > $snd.sessions),
line("sender: its duplicate count equals r2's; no retryable rejection, quarantine, unsendable record or settle failure";
     $snd.duplicates == .batches.duplicate and $snd.retryable_rejections == 0 and $snd.quarantined == 0
     and $snd.unsendable_records == 0 and $snd.settle_failures == 0),
line("sender: drained, nothing pending, no transport loss, and at least one loss batch per listed marker sent";
     $d.drained == true and $snd.pending_records == 0 and $d.transport_loss == 0
     and $snd.loss_batches_sent >= ($marks | length)),

# Loss reconciliation.
line("the loader reports a spool loss, and its delivery output degrades only with spool_loss";
     ($d.spool_loss // 0) > 0 and ($d.degraded_reasons | index("spool_loss")) != null
     and ($d.degraded_reasons - ["spool_loss"]) == []),
line("export: at least one loss marker, all listed, none truncated; every one the spool's (stage spool, reason spool_budget) and of this stream";
     $m.count >= 1 and ($marks | length) == $m.count and $m.truncated == false
     and ($marks | all(.stage == "spool" and .reason == "spool_budget" and .boot_id == $d.stream.boot_id
                       and .stream_epoch == $epoch and .stream_nonce == $d.stream.stream_nonce))),
line("the markers are disjoint ranges whose sizes add up to the export's marked sequences and to the loader's spool loss";
     ($marked | length) == ($marked | unique | length) and ($marks | all((.to_sequence | tonumber) >= (.from_sequence | tonumber)))
     and ($marked | length) == $m.sequences and $m.sequences == $exp.streams[0].loss_marked_sequences
     and $m.sequences == $d.spool_loss),
line("every sequence number 1..n is a data event, a lifecycle record or a marked loss, exactly once, n the loader's last";
     ($all | length) == ($last | tonumber) and ($all | unique | length) == ($all | length)
     and ($all | min) == 1 and ($all | max) == ($last | tonumber)
     and $exp.streams[0].first_sequence == "1" and $exp.streams[0].last_sequence == $last),
line("export: one stream, every batch once and in order, nothing torn, rejected or duplicated; r1's and r2's batches together";
     ($exp.streams | length) == 1 and $exp.streams[0].out_of_order_batches == 0
     and $exp.batches.duplicate == 0 and $exp.batches.rejected == 0
     and $exp.store.duplicate_entries == 0 and $exp.store.torn_entries_truncated == 0
     and $exp.batches.new == ($one.batches.accepted + .batches.accepted)),
line("every event the kernel emitted reached the receiver (none of them was lost at the spool)";
     ($e | length) == ($sum.kernel_counters.emitted | tonumber) and $exp.records.events == ($e | length)),
line("sensor_stop is the last record, at the last sequence; it reports the loader's spool loss and zero at every other stage";
     $stop.lifecycle_type == "sensor_stop" and $stop.sequence == $last
     and ($stop.loss.spool | tonumber) == $d.spool_loss
     and ([$stop.loss | to_entries[] | select(.key != "spool") | .value] | all(. == "0"))),
line("every heartbeat reports zero loss at every stage but the spool";
     ($beats | length) >= 1
     and ($beats | all([.loss | to_entries[] | select(.key != "spool") | .value] | all(. == "0")))),
line("at least one loss_marker record, every one of the spool stage";
     ($lmk | length) >= 1 and ($lmk | all(.loss_marker.stage == "spool"))),

# Health.
line("health: spool_full with a spool loss while the receiver was down, and a persisted backlog (spool records above 0)";
     ($h | any((reasons | index("spool_full")) != null and .loss.spool != "0"))
     and ($h | any((.spool.records | tonumber) > 0))),
line("health: the last line no longer reports spool_full, and its spool loss is the loader's";
     ($h[-1] | (reasons | index("spool_full")) == null and (.loss.spool | tonumber) == $d.spool_loss)),
line("health: the spool never used more than its 32 KiB budget";
     ($h | all(.spool.bytes_limit == "32768" and (.spool.bytes_used | tonumber) <= 32768))),
line("health: never spool_loss_unrecorded, spool_write_failed, stop_drain_timeout or a reset of the ledger or commit state";
     ($h | all(reasons | (index("spool_loss_unrecorded") == null and index("spool_write_failed") == null
       and index("stop_drain_timeout") == null and index("spool_commit_state_reset") == null
       and index("spool_loss_ledger_reset") == null)))),
line("loader: stopped by SIGINT, final state stopped, no stop_drain_timeout";
     $sum.stop_reason == "SIGINT" and $sum.final_state == "stopped"
     and (($sum.degraded_reasons // []) | index("stop_drain_timeout")) == null),

"INFO r1 accepted=\($one.batches.accepted) duplicate=\($one.batches.duplicate) ended=\($one.sessions.ended | tojson)",
"INFO r2 accepted=\(.batches.accepted) duplicate=\(.batches.duplicate) recovered_entries=\(.store.recovery.entries) ended=\($en | tojson)",
"INFO sender connect_attempts=\($snd.connect_attempts) sessions=\($snd.sessions) reconnects=\($snd.reconnects) batches_sent=\($snd.batches_sent) loss_batches_sent=\($snd.loss_batches_sent) durable_acks=\($snd.durable_acks) settled_by_coverage=\($snd.settled_by_coverage) duplicates=\($snd.duplicates)",
"INFO loss spool=\($d.spool_loss) markers=\($m.count) marked_sequences=\($m.sequences) ranges=\([$marks[] | "\(.from_sequence)-\(.to_sequence)"] | join(","))",
"INFO stream last_sequence=\($last) events=\($e | length) lifecycle=\($l | length) loss_marker_records=\($lmk | length) heartbeats=\($beats | length)",
"INFO health lines=\($h | length) max_spool_records=\([$h[].spool.records | tonumber] | max) max_bytes_used=\([$h[].spool.bytes_used | tonumber] | max) spool_full_lines=\([$h[] | select((reasons | index("spool_full")) != null)] | length) ledger_lines=\([$h[] | select((reasons | index("spool_loss_ledger")) != null)] | length)"
