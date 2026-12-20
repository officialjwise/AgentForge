# Independent session-end check for the receiver-outage scenario (Phase 1D live run 4). Not part
# of the lab harness. Written before run 4's output was seen. The first receiver instance (r1)
# exits through its test hook (_Exit(86)) after storing the first batch and before its ACK, so it
# writes no summary; its session's end is seen only by the sender. The second instance (r2) opens
# the same log, recovers that one batch and serves one session: the sender settles the stored batch
# by HELLO_ACK coverage or resends it and is answered duplicate, sends the rest, and closes with
# ERROR shutting_down at its stop. Nothing else is expected.
# Usage: jq -r --slurpfile c <run>/summary.json --slurpfile x <run>/export-report.json \
#          -f session-end-check-outage.jq <run>/delivery/r2-summary.json
def z(o): [o[]] | all(. == 0);
def line(name; ok): "\(if ok then "PASS" else "FAIL" end) \(name)";
($c[0].delivery) as $d | ($d.sender) as $snd | ($x[0]) as $exp |
.sessions as $s | $s.ended as $e |
line("r2 is a clean instance: no crash point, summary written"; .crash_point_reached == false),
line("r2 recovered exactly the batch r1 stored: 1 collector, 1 entry, nothing torn, duplicated or rejected at replay";
     .store.recovery.collectors == 1 and .store.recovery.entries == 1 and .store.recovery.torn_entries_truncated == 0
     and .store.recovery.duplicate_entries == 0 and .store.recovery.replay_rejected_entries == 0),
line("r2 served exactly one session, established, ended once, none active";
     $s.connections_accepted == 1 and $s.started == 1 and $s.established == 1 and ([$e[]]|add) == 1 and $s.active == 0),
line("that session ended by the collector's ERROR, and the only ERROR received is shutting_down";
     $e.error_received == 1 and .errors_received.shutting_down == 1 and ([.errors_received[]]|add) == 1),
line("r2 sent no ERROR; no accept failure, busy refusal, HELLO timeout, connection failure or epoch reuse";
     z(.errors_sent) and $s.accept_failures == 0 and $s.refused_busy == 0 and $s.hello_timeouts == 0
     and $s.connection_failures == 0 and $s.epoch_reused == 0),
line("r2 rejected no batch; at most one duplicate (the resent first batch); no storage failure, capacity rejection or heartbeat timeout";
     z(.batches.rejected) and .batches.duplicate <= 1 and .store.run.storage_failures == 0
     and .store.run.capacity_rejections == 0 and .heartbeats.timeouts == 0),
line("r2's stream state: one stream of the collector, no holes, contiguous to the collector's last sequence";
     (.stream_state.streams | length) == 1 and .stream_state.streams[0].ranges == []
     and (.stream_state.streams[0].highest_contiguous_sequence | tonumber) == $d.stream.last_sequence
     and .stream_state.streams[0].stream_nonce == $d.stream.stream_nonce),
line("sender: exactly two sessions (r1, r2) and at least one reconnect"; $snd.sessions == 2 and $snd.reconnects >= 1),
line("sender: the batch r1 stored was settled by coverage or answered duplicate, and its duplicate count equals r2's";
     ($snd.settled_by_coverage + $snd.duplicates) >= 1 and $snd.duplicates == .batches.duplicate),
line("sender: no retryable rejection, quarantine, unsendable record or settle failure; drained, nothing pending, no spool or transport loss";
     $snd.retryable_rejections == 0 and $snd.quarantined == 0 and $snd.unsendable_records == 0 and $snd.settle_failures == 0
     and $snd.pending_records == 0 and $d.drained == true and $d.spool_loss == 0 and $d.transport_loss == 0),
line("export: the log holds r1's batch plus r2's accepted batches, each once, nothing torn, in order";
     $exp.batches.new == (.batches.accepted + .store.recovery.entries) and $exp.batches.duplicate == 0
     and $exp.store.duplicate_entries == 0 and $exp.store.torn_entries_truncated == 0
     and ($exp.streams | length) == 1 and $exp.streams[0].out_of_order_batches == 0),
"INFO r2 sessions=\($s.started) ended=\($e|tojson) accepted=\(.batches.accepted) duplicate=\(.batches.duplicate) recovered_entries=\(.store.recovery.entries)",
"INFO sender connect_attempts=\($snd.connect_attempts) sessions=\($snd.sessions) reconnects=\($snd.reconnects) batches_sent=\($snd.batches_sent) durable_acks=\($snd.durable_acks) settled_by_coverage=\($snd.settled_by_coverage) duplicates=\($snd.duplicates)"
