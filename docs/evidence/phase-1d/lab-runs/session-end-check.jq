# Independent session-end check of a test receiver summary (Phase 1D live runs).
# Not part of the lab harness. For a run whose collector stops once and whose receiver
# never goes away: one session, ended by the collector's ERROR shutting_down and nothing else.
# Usage: jq -r -f session-end-check.jq <run>/delivery/r1-summary.json
def z(o): [o[]] | all(. == 0);
.sessions as $s |
[ ["one connection, started and established",      ($s.connections_accepted==1 and $s.started==1 and $s.established==1)],
  ["no accept failure, busy refusal, HELLO timeout, connection failure, epoch reuse; none active", ($s.accept_failures==0 and $s.refused_busy==0 and $s.hello_timeouts==0 and $s.connection_failures==0 and $s.epoch_reused==0 and $s.active==0)],
  ["every started session ended exactly once",     (([$s.ended[]]|add) == $s.started)],
  ["the only end reason is error_received",        ($s.ended.error_received==1 and ([$s.ended|to_entries[]|select(.key!="error_received")|.value]|all(.==0)))],
  ["the only ERROR received is shutting_down",     (.errors_received.shutting_down==1 and ([.errors_received|to_entries[]|select(.key!="shutting_down")|.value]|all(.==0)))],
  ["ERRORs received equal error_received ends",    (([.errors_received[]]|add) == $s.ended.error_received)],
  ["the receiver sent no ERROR",                   z(.errors_sent)],
  ["no batch rejected; no duplicate",              (z(.batches.rejected) and .batches.duplicate==0)],
  ["store: no recovery work, no storage failure",  (z(.store.recovery) and .store.run.storage_failures==0 and .store.run.capacity_rejections==0)],
  ["no heartbeat timeout",                         (.heartbeats.timeouts==0)]
] | .[] | "\(if .[1] then "PASS" else "FAIL" end) \(.[0])"
