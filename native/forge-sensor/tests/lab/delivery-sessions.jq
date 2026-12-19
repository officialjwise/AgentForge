# Session-end checks of a delivery scenario (Phase 1D pre-merge validation plan, sections 2 and 3;
# delivery-lib.sh, delivery_check_sessions). The profiles are the expectations of the independent
# checkers written before each live run (docs/evidence/phase-1d/lab-runs/session-end-check*.jq,
# file-net-delivery-check.jq), moved into the harness. Input, --argjson s:
#   profile    smoke, signal or file-net (one receiver up throughout, one collector run);
#              restart (one receiver up throughout, a killed collector run, then a restarted one);
#              receiver-outage (r1 exits through its crash hook after the first stored batch, r2
#              takes over; one collector run); spool-full (r1 served one session and was stopped by
#              the harness while the collector ran, r2 takes over; one collector run)
#   receivers  [{name, summary (the receiver's summary, or null when it wrote none), crash_marker
#              (the crash hook's marker file exists), exit (its exit status, or null when the
#              harness stopped it and did not record one)}], in start order
#   runs       [{name, killed, exit, expected_exit, facts (delivery_facts of its summary, or null
#              when it wrote none)}], in start order
# Prints one line per check, "PASS <name>" or "FAIL <name>: <what was found>", and NOTE lines.
#
# The eight items of the plan's section 2.1 appear in the names: (1) the end reasons, (2) ERROR
# codes received, (3) ERROR codes sent, (4) connection failures, (5) the reconciliation of the
# receivers' and the senders' sessions, (6) orderly stop against drain timeout, (7) injected
# failures, (8) scenario criteria. A receiver summary of version 2 lists each session's end
# (I-1, DEC-1D-57); then which session ended how is checked as well (attribution). Version 1, the
# form of the six preserved runs, has counts only: what they establish is checked, and what needs
# attribution and cannot be established fails (section 3.4).
#
# The killed collector's session in restart (DEC-1D-57): peer_closed, or connection_failed (a reset)
# only when the kill is established (exit status 137), the session is the killed run's (provable
# with version 2 only) and nothing else failed.

include "decimal" {search: "./"};

def check(name; ok; detail): if ok then "PASS \(name)" else "FAIL \(name): \(detail)" end;
# The members of a counter object that are not zero.
def nonzero: with_entries(select(.value != 0));
def total: [.[]] | add // 0;
def known_profiles: ["smoke", "signal", "file-net", "restart", "receiver-outage", "spool-full"];

($s.profile) as $profile
| (if $profile == "smoke" or $profile == "signal" or $profile == "file-net" then "single"
   else $profile end) as $kind
| ($s.receivers // []) as $receivers
| ($s.runs // []) as $runs
| [$runs[] | select(.killed | not)] as $orderly
| ($orderly | last) as $final_run
| ($final_run.facts // {}) as $facts
| ($facts.sender // {}) as $sender
| [$receivers[] | select(.summary != null)] as $summarized
# The role each receiver instance plays in the profile, by position.
| (if $kind == "single" or $kind == "restart" then ["up"]
   elif $kind == "receiver-outage" then ["crash", "final"]
   elif $kind == "spool-full" then ["stopped", "final"]
   else [] end) as $roles
| ($receivers | to_entries | map(.value + {role: $roles[.key]})) as $cast
| def role(r): [$cast[] | select(.role == r)] | first;
  def receiver_named(n): [$cast[] | select(.name == n)] | first;
  # The end reasons and ERROR codes a role's summary must show exactly (zero elsewhere).
  def expected_ends(r):
    if r == "stopped" then {error_sent: 1}
    elif r == "final" or ($kind == "single" and r == "up") then {error_received: 1}
    else null end;
  def expected_received(r):
    if r == "stopped" then {} else {shutting_down: 1} end;
  def expected_sent(r):
    if r == "stopped" then {shutting_down: 1} else {} end;
  def identity_of(f): {collector_id: f.collector_id, boot_id: f.boot_id,
                       stream_epoch: f.stream_epoch, stream_nonce: f.stream_nonce};
  def identity: {collector_id, boot_id, stream_epoch, stream_nonce};
  (identity_of($facts)) as $run_identity
| (if $kind == "restart" then ($facts.stream_epoch | dec_decrement) else null end) as $killed_epoch
| [$runs[] | select(.killed)] as $killed

| check("the profile is known and the scenario has the receiver instances and collector runs it expects";
        (known_profiles | index($profile)) != null
        and ($receivers | length) == ($roles | length)
        and ($orderly | length) == 1
        and ($killed | length) == (if $kind == "restart" then 1 else 0 end)
        and ($runs | length) == ($orderly | length) + ($killed | length);
        "profile \($profile | tojson), receivers \([$receivers[].name] | tojson), runs \([$runs[] | {name, killed}] | tojson)"),

  # Every receiver that wrote a summary.
  ($summarized[] as $r | ($r.summary) as $x | ($x.sessions) as $ss |
   check("receiver \($r.name): a receiver summary of version 1 or 2, no crash point, every started session established and ended once, none active";
         $x.format == "agentforge.sensor.receiver_summary" and ($x.version == 1 or $x.version == 2)
         and $x.crash_point_reached == false and $ss.active == 0
         and ($ss.ended | total) == $ss.started and $ss.established == $ss.started
         and $ss.connections_accepted == $ss.started;
         "\($x | {format, version, crash_point_reached, sessions: $ss} | tojson)")),

  # (1) to (3): the end reasons and the ERROR codes, per role.
  ($cast[] | select(.summary != null and expected_ends(.role) != null) as $r
   | ($r.summary) as $x
   | check("(1) receiver \($r.name): its session ends are exactly \(expected_ends($r.role) | tojson)";
           ($x.sessions.ended | nonzero) == expected_ends($r.role) and $x.sessions.started == 1;
           "ended \($x.sessions.ended | nonzero | tojson), started \($x.sessions.started)")),
  ($cast[] | select(.summary != null and .role != null) as $r
   | ($r.summary) as $x
   | check("(2) receiver \($r.name): the ERROR codes received are exactly \(expected_received($r.role) | tojson), one per error_received end";
           ($x.errors_received | nonzero) == expected_received($r.role)
           and ($x.errors_received | total) == $x.sessions.ended.error_received;
           "received \($x.errors_received | nonzero | tojson), error_received ends \($x.sessions.ended.error_received)"),
     check("(3) receiver \($r.name): the ERROR codes sent are exactly \(expected_sent($r.role) | tojson), one per error_sent end";
           ($x.errors_sent | nonzero) == expected_sent($r.role)
           and ($x.errors_sent | total) == $x.sessions.ended.error_sent;
           "sent \($x.errors_sent | nonzero | tojson), error_sent ends \($x.sessions.ended.error_sent)")),

  # (4) connection failures at the receivers, and the sender's connection attempts.
  ($summarized[] as $r | ($r.summary.sessions) as $ss |
   check("(4) receiver \($r.name): no accept failure, busy refusal, HELLO timeout or epoch reuse, and its connection failures are its connection_failed ends";
         $ss.accept_failures == 0 and $ss.refused_busy == 0 and $ss.hello_timeouts == 0
         and $ss.epoch_reused == 0 and $ss.connection_failures == $ss.ended.connection_failed
         and ($ss.ended.hello_timeout // 0) == 0;
         "\($ss | {accept_failures, refused_busy, hello_timeouts, epoch_reused, connection_failures, connection_failed: .ended.connection_failed} | tojson)")),
  (if $kind == "single" then
     check("(4) sender: one connect attempt per session, one session, no reconnect";
           $sender.sessions == 1 and $sender.connect_attempts == $sender.sessions
           and $sender.reconnects == 0;
           "\($sender | {connect_attempts, sessions, reconnects} | tojson)")
   elif $kind == "restart" then
     check("(4) sender of the restarted run: one connect attempt per session (the receiver was up)";
           ($sender.sessions // 0) >= 1 and $sender.connect_attempts == $sender.sessions;
           "\($sender | {connect_attempts, sessions, reconnects} | tojson)")
   elif $kind == "receiver-outage" then
     check("(4) sender: two sessions (r1, r2) and at least one reconnect";
           $sender.sessions == 2 and $sender.reconnects >= 1;
           "\($sender | {connect_attempts, sessions, reconnects} | tojson)")
   elif $kind == "spool-full" then
     check("(4) sender: two sessions, at least one reconnect, and connect attempts refused while no receiver was up";
           $sender.sessions == 2 and $sender.reconnects >= 1
           and $sender.connect_attempts > $sender.sessions;
           "\($sender | {connect_attempts, sessions, reconnects} | tojson)")
   else empty end),

  # (5) the receivers' sessions against the senders'.
  (if $kind == "single" then
     check("(5) the receiver's sessions equal the sender's";
           role("up").summary.sessions.started == $sender.sessions;
           "receiver \(role("up").summary.sessions.started), sender \($sender.sessions)")
   elif $kind == "restart" then
     (role("up").summary.sessions.started - ($sender.sessions // 0)) as $rest
     | check("(5) the killed run's sessions, the receiver's less the restarted run's, are 1 or more";
             $rest >= 1;
             "receiver \(role("up").summary.sessions.started), restarted sender \($sender.sessions)")
   elif $kind == "receiver-outage" then
     (($sender.sessions // 0) - (role("final").summary.sessions.started // 0)) as $rest
     | check("(5) r1's sessions, the sender's less r2's, are 1 or more (r1 crashed and wrote no summary)";
             $rest >= 1;
             "sender \($sender.sessions), r2 \(role("final").summary.sessions.started)")
   elif $kind == "spool-full" then
     check("(5) r1's and r2's sessions add up to the sender's";
           (role("stopped").summary.sessions.started + role("final").summary.sessions.started)
           == $sender.sessions;
           "r1 \(role("stopped").summary.sessions.started), r2 \(role("final").summary.sessions.started), sender \($sender.sessions)")
   else empty end),

  # (6) the orderly run stopped in order and drained.
  ($orderly[] as $run | ($run.facts // {}) as $f |
   check("(6) collector run \($run.name): an orderly stop, exit 0, drained, final state stopped (when reported), no stop_drain_timeout";
         $run.exit == 0 and $run.expected_exit == 0 and $f.drained == true
         and ($f.final_state == null or $f.final_state == "stopped")
         and ($f.stop_reason == null or $f.stop_reason == "SIGINT" or $f.stop_reason == "SIGTERM")
         and (($f.degraded_reasons // []) | index("stop_drain_timeout")) == null;
         "\({exit: $run.exit, drained: $f.drained, final_state: $f.final_state, stop_reason: $f.stop_reason, degraded_reasons: $f.degraded_reasons} | tojson)")),

  # (7) the injected failures, where the scenario injects them and nowhere else.
  ($killed[] as $run |
   check("(7) collector run \($run.name): killed by SIGKILL as injected (exit 137), and it wrote no summary";
         $run.exit == 137 and $run.expected_exit == 137 and $run.facts == null;
         "exit \($run.exit | tojson), summary \(if $run.facts == null then "none" else "present" end)")),
  ($cast[] as $r |
   if $r.role == "crash" then
     check("(7) receiver \($r.name): exited through its crash hook as injected (exit 86, crash marker present, no summary)";
           $r.exit == 86 and $r.crash_marker == true and $r.summary == null;
           "exit \($r.exit | tojson), crash marker \($r.crash_marker), summary \(if $r.summary == null then "none" else "present" end)")
   else
     check("(7) receiver \($r.name): no crash injected and none happened (no crash marker, a summary, no crash_point or aborted end)";
           $r.crash_marker == false and $r.summary != null
           and ($r.summary.sessions.ended.crash_point // 0) == 0
           and ($r.summary.sessions.ended.aborted // 0) == 0
           and ($r.exit == null or $r.exit == 0);
           "crash marker \($r.crash_marker), exit \($r.exit | tojson), summary \(if $r.summary == null then "none" else "present" end)")
   end),

  # (8) scenario criteria.
  (if $kind == "restart" then
     (role("up").summary) as $x | ($x.sessions.ended) as $e
     | check("(1)(8) restart: one session ended by the collector's ERROR shutting_down; every other one ended peer_closed or connection_failed, at most one connection_failed";
             $e.error_received == 1 and ($e.peer_closed + $e.connection_failed) == ($x.sessions.started - 1)
             and $e.connection_failed <= 1
             and ($e | nonzero | keys - ["error_received", "peer_closed", "connection_failed"]) == [];
             "ended \($e | nonzero | tojson), started \($x.sessions.started)"),
       (if $e.connection_failed == 0 then
          "PASS (8) restart: no reset; the killed run's session ended peer_closed"
        else
          check("(8) restart (DEC-1D-57): the reset is accepted only for the killed run's session, with the kill established and nothing else failed";
                ($killed[0].exit == 137) and $x.version == 2
                and ($x.errors_received | nonzero) == {shutting_down: 1} and ($x.errors_sent | nonzero) == {}
                and $x.sessions.hello_timeouts == 0 and $x.sessions.accept_failures == 0
                and $x.sessions.refused_busy == 0 and $x.sessions.epoch_reused == 0
                and (($x.session_records.listed // [])
                     | (.[0:(($x.sessions.started - ($sender.sessions // 0)) | if . < 0 then 0 else . end)]
                        | map(select(.end_reason == "connection_failed")) | length) == 1);
                if $x.version != 2 then "a reset cannot be attributed to the killed run's session with receiver summary version 1"
                else "kill exit \($killed[0].exit | tojson), errors received \($x.errors_received | nonzero | tojson), sent \($x.errors_sent | nonzero | tojson)" end)
        end)
   elif $kind == "receiver-outage" then
     (role("final").summary) as $x
     | check("(8) receiver-outage: r2 recovered exactly the batch r1 stored (1 entry, 1 collector, nothing torn, duplicated or rejected at replay)";
             $x.store.recovery.entries == 1 and $x.store.recovery.collectors == 1
             and $x.store.recovery.torn_entries_truncated == 0 and $x.store.recovery.duplicate_entries == 0
             and $x.store.recovery.replay_rejected_entries == 0;
             "\($x.store.recovery | tojson)"),
       check("(8) receiver-outage: the stored batch was settled by HELLO_ACK coverage or answered duplicate, and the sender's duplicates are r2's (at most one)";
             (($sender.settled_by_coverage // 0) + ($sender.duplicates // 0)) >= 1
             and $sender.duplicates == $x.batches.duplicate and $x.batches.duplicate <= 1;
             "sender \($sender | {settled_by_coverage, duplicates} | tojson), r2 duplicate \($x.batches.duplicate)")
   elif $kind == "spool-full" then
     (role("stopped").summary) as $one | (role("final").summary) as $two
     | check("(8) spool-full: r1 started from an empty log; r2 recovered exactly what r1 stored, nothing torn, duplicated or rejected at replay";
             $one.store.recovery.entries == 0 and $two.store.recovery.entries == $one.batches.accepted
             and $two.store.recovery.torn_entries_truncated == 0 and $two.store.recovery.duplicate_entries == 0
             and $two.store.recovery.replay_rejected_entries == 0;
             "r1 recovery \($one.store.recovery.entries), r1 accepted \($one.batches.accepted), r2 recovery \($two.store.recovery | tojson)"),
       check("(8) spool-full: the sender's duplicates are r2's";
             $sender.duplicates == $two.batches.duplicate;
             "sender \($sender.duplicates), r2 \($two.batches.duplicate)")
   elif $kind == "single" then
     check("(8) \($profile): nothing answered duplicate, by the receiver or to the sender";
           role("up").summary.batches.duplicate == 0 and $sender.duplicates == 0;
           "receiver \(role("up").summary.batches.duplicate), sender \($sender.duplicates)")
   else empty end),

  # Every receiver: no rejected batch, no storage failure, no heartbeat timeout.
  ($summarized[] as $r | ($r.summary) as $x |
   check("(8) receiver \($r.name): no batch rejected, no storage failure or capacity rejection, no heartbeat timeout";
         ($x.batches.rejected | total) == 0 and $x.store.run.storage_failures == 0
         and $x.store.run.capacity_rejections == 0 and $x.heartbeats.timeouts == 0;
         "\({rejected: ($x.batches.rejected | nonzero), storage_failures: $x.store.run.storage_failures, capacity_rejections: $x.store.run.capacity_rejections, heartbeat_timeouts: $x.heartbeats.timeouts} | tojson)")),

  # Per-session attribution (receiver summary version 2, I-1).
  ($cast[] | select(.summary != null) as $r | ($r.summary) as $x |
   if $x.version == 2 then
     ($x.session_records) as $rec | ($rec.listed // []) as $listed
     | check("receiver \($r.name): its session records list every session, in start order, and add up to its counters";
             $rec.overflow == 0 and ($listed | length) == $x.sessions.started
             and ([$listed[].index] == [range(1; ($listed | length) + 1)])
             and ($listed | group_by(.end_reason) | map({(.[0].end_reason): length}) | add // {})
                 == ($x.sessions.ended | nonzero)
             and ([$listed[].batches.accepted] | add // 0) == $x.batches.accepted
             and ([$listed[].batches.duplicate] | add // 0) == $x.batches.duplicate
             and ([$listed[].batches.rejected] | add // 0) == ($x.batches.rejected | total);
             "overflow \($rec.overflow), listed \($listed | length), started \($x.sessions.started)"),
       (if $r.role == "final" or $r.role == "stopped" or ($kind == "single" and $r.role == "up") then
          ($listed[0]) as $one
          | check("receiver \($r.name): its session carried the collector run's stream (collector, boot, epoch, nonce) and ended \(expected_ends($r.role) | keys[0]) with \(if $r.role == "stopped" then "its" else "the collector's" end) ERROR shutting_down";
                  ($listed | length) == 1 and $one.hello_ack_sent == true
                  and ($one | identity) == $run_identity
                  and $one.end_reason == (expected_ends($r.role) | keys[0]) and $one.error == "shutting_down";
                  "record \($one | tojson), run \($run_identity | tojson)")
        elif $kind == "restart" then
          (($x.sessions.started - ($sender.sessions // 0)) | if . < 0 then 0 else . end) as $cut
          | ($listed[0:$cut]) as $killed_records | ($listed[$cut:]) as $restarted_records
          | check("receiver \($r.name): the killed run's sessions (the first \($cut)) carried its stream (epoch \($killed_epoch // "unknown"), the restarted run's boot and collector) and ended peer_closed or connection_failed";
                  ($killed_records | length) >= 1 and $killed_epoch != null
                  and ($killed_records | all(.collector_id == $facts.collector_id and .boot_id == $facts.boot_id
                                            and .stream_epoch == $killed_epoch and .stream_nonce != $facts.stream_nonce
                                            and (.end_reason == "peer_closed" or .end_reason == "connection_failed")));
                  "records \($killed_records | map({stream_epoch, end_reason, error}) | tojson)"),
            check("receiver \($r.name): the restarted run's last session carried its stream and ended with its ERROR shutting_down; any earlier one sent an older epoch's backlog and ended peer_closed";
                  ($restarted_records | length) >= 1
                  and ($restarted_records[-1] | identity) == $run_identity
                  and $restarted_records[-1].end_reason == "error_received"
                  and $restarted_records[-1].error == "shutting_down"
                  and ($restarted_records[:-1] | all(.end_reason == "peer_closed"
                       and dec_cmp(.stream_epoch; $facts.stream_epoch) == -1));
                  "records \($restarted_records | map({stream_epoch, end_reason, error}) | tojson)")
        else empty end)
   else
     "NOTE receiver \($r.name): summary version 1 (counts only); which session ended how is not recorded (plan section 3.4)"
   end)
