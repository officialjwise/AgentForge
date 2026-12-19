# Independent session-end check for the restart scenario (Phase 1D live run 3). Not part of the
# lab harness. Written before run 3's output was seen. One receiver instance serves both loader
# runs: the killed run's session ends abruptly (the injected failure: peer_closed, or
# connection_failed if the kernel reset the connection); sessions of an older stream or a stream
# change end with the sender closing (peer_closed); the restarted run's final session ends with its
# ERROR shutting_down (error_received). Nothing else is expected.
# Usage: jq -r -f session-end-check-restart.jq <run>/delivery/r1-summary.json
def z(o): [o[]] | all(. == 0);
def line(name; ok): "\(if ok then "PASS" else "FAIL" end) \(name)";
.sessions as $s | $s.ended as $e |
line("at least two sessions (killed run and restarted run), every one established"; $s.started >= 2 and $s.established == $s.started and $s.connections_accepted == $s.started),
line("every started session ended exactly once; none active"; (([$e[]]|add) == $s.started) and $s.active == 0),
line("exactly one session ended by an ERROR from the collector, and that ERROR is shutting_down"; $e.error_received == 1 and .errors_received.shutting_down == 1 and (([.errors_received[]]|add) == 1)),
line("at least one abrupt or closing end (the kill): peer_closed + connection_failed >= 1, connection_failed <= 1"; ($e.peer_closed + $e.connection_failed) >= 1 and $e.connection_failed <= 1),
line("connection_failures counter equals connection_failed ends"; $s.connection_failures == $e.connection_failed),
line("no other end reason (error_sent, hello_timeout, crash_point, aborted)"; $e.error_sent == 0 and $e.hello_timeout == 0 and $e.crash_point == 0 and $e.aborted == 0),
line("the receiver sent no ERROR"; z(.errors_sent)),
line("no accept failure, busy refusal, HELLO timeout or epoch reuse"; $s.accept_failures == 0 and $s.refused_busy == 0 and $s.hello_timeouts == 0 and $s.epoch_reused == 0),
line("no batch rejected"; z(.batches.rejected)),
line("store: no storage failure or capacity rejection"; .store.run.storage_failures == 0 and .store.run.capacity_rejections == 0),
line("no heartbeat timeout"; .heartbeats.timeouts == 0),
"INFO sessions=\($s.started) ended=\($e|tojson) batches accepted=\(.batches.accepted) duplicate=\(.batches.duplicate)"
