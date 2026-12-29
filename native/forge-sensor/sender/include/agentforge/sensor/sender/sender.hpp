#pragma once

// The sender of the ForgeSensor collector (Phase 1D; ADR-0023 decisions 4 and 5; transport
// protocol v1, packages/contracts/transport/sensor-transport-v1.md sections 7 to 9 and 11).
//
// One thread drains the encrypted spool to a receiver over a transport::Connection:
//
//   connecting -> awaiting_hello_ack -> streaming -> (drained, stream changed: next session)
//        ^                                   |
//        +------------- backoff <------------+ (a failure: connection, protocol, ERROR,
//                                               heartbeat timeout, retryable rejection)
//
// A session carries one stream: HELLO names it. Streams older than the live stream are drained
// first, oldest first, each in a session of its own (spec section 9); then the live stream's
// session stays open, kept alive by heartbeats, and picks up new records when notify() is called.
//
// Delivery is at least once, never exactly once. A record leaves the spool only through
//   - a durable acknowledgment: an ACK accepted or duplicate with durable: true, or, when
//     settle_on_coverage is on, the receiver's durable coverage (the HELLO_ACK's
//     highest_contiguous_sequence at or above the record's last sequence); or
//   - a quarantine after a non-retryable rejection.
// Everything else stays in the spool and a later session sends it again, oldest first, with the
// same payload bytes and batch ID. A spool loss marker (the spool was full) is sent as a BATCH
// with no events and one `spool` loss marker over the dropped range, built deterministically, so
// a resend has identical bytes.
//
// Time: every protocol deadline (HELLO_ACK wait, heartbeat, liveness, backoff, resync, settle
// retry) is measured with the injected Clock; each blocking call is bounded by poll_slice
// (connection reads, waits) or by its own timeout (connect, write), so a fake clock drives the
// decisions in tests. The stop deadline is real time.
//
// Threads: the sender thread is the spool's only reader (read_pending, acknowledge, quarantine);
// notify(), set_live_stream(), status() and stop() may be called from any thread.

#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/sender/latency_window.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/thread_role.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::sender {

struct SenderOptions {
  /// The collector ID: HELLO.collector_id and the collector of every stream sent.
  std::string collector_id;
  /// HELLO.config_version and HELLO.binary_sha256 (64 lowercase hexadecimal characters) of the
  /// running collector.
  std::optional<std::string> config_version;
  std::optional<std::string> binary_sha256;
  /// Reconnect backoff with full jitter (spec section 7.1): base 500 ms, factor 2, cap 30 s.
  transport::BackoffOptions backoff{};
  /// Real-time bounds of one connect (with its handshake) and of one frame write.
  std::chrono::milliseconds connect_timeout{10'000};
  std::chrono::milliseconds write_timeout{10'000};
  /// Clock time to wait for HELLO_ACK after HELLO.
  std::chrono::milliseconds hello_ack_timeout{10'000};
  /// Longest idle time between the frames the sender writes (a HEARTBEAT when nothing else is
  /// sent). The interval the receiver announces in HELLO_ACK applies when it is shorter (spec
  /// section 7.3); the default, the protocol's maximum, leaves it to the receiver. The liveness
  /// timeout is always three of the announced intervals.
  std::chrono::milliseconds heartbeat_interval{60'000};
  /// DC-SEN-028: the acknowledgment deadline. When the oldest BATCH in flight has had no ACK for
  /// this long, the session ends (SessionEnd::ack_timeout) and the sender backs off; the batch
  /// stays in the spool and is resent byte for byte by the next session. A receiver that keeps the
  /// session alive with heartbeats but never acknowledges no longer holds the window full for good.
  /// Zero disables it (the behaviour before DC-SEN-028); otherwise at least 1 ms.
  std::chrono::milliseconds ack_timeout{0};
  /// Longest single wait of the sender thread (1 ms to 1 s): a connection read, an idle wait. It
  /// bounds how late a notify(), a deadline of the Clock or a stop is noticed.
  std::chrono::milliseconds poll_slice{50};
  /// In-flight window: BATCHes sent and not yet acknowledged, and their frame bytes. One BATCH is
  /// always allowed when none is in flight, whatever its size.
  std::size_t max_in_flight_batches{16};
  std::uint64_t max_in_flight_bytes{std::uint64_t{8} * 1024 * 1024};
  /// Records read from the spool per read_pending call. The sender holds at most this many
  /// payloads (each bounded by the spool's max_payload_bytes) besides the frame being written.
  std::size_t read_chunk_records{8};
  /// Spec section 9: the receiver counts a sequence number as held only once it is durable, so a
  /// spooled record whose last_sequence is at or below the HELLO_ACK's highest_contiguous_sequence
  /// is durably acknowledged by that HELLO_ACK: settled, not sent again. The spec marks this an
  /// interpretation of ADR-0023 decision 4 to confirm at the Phase 1D review. Off, only ACKs with
  /// durable: true settle records, and covered records are sent again (answered as duplicate).
  bool settle_on_coverage{true};
  /// Clock time a stream waits before another session when the last one could not settle all it
  /// handled: records acknowledged only non-durably, or whose spool settlement failed (an older
  /// stream is parked for this long; an idle live session is ended and reopened after it, so
  /// HELLO_ACK coverage or a resend can settle them). Also the wait before the live stream is
  /// retried after its next record did not fit the receiver's limits.
  std::chrono::milliseconds resync_interval{30'000};
  /// Clock time between retries of a spool acknowledge or quarantine that failed.
  std::chrono::milliseconds settle_retry_interval{1'000};
  /// Measurement only (1D-P.2 I-4, P-c, DC-SEN-031): the sliding window of
  /// SenderStatus::spool_ack_latency and the most samples it holds.
  std::chrono::milliseconds latency_window{60'000};
  std::size_t latency_window_samples{16'384};
  /// Measurement only (1D-P): the most durable ACKs whose times Sender::delivery_samples() keeps,
  /// at most kMaxDeliverySamples. Their memory is reserved at create(), so a sample never
  /// allocates. 0, the default, keeps none and reads no additional time.
  std::size_t delivery_samples{0};
  /// Measurement only (1D-P): called on the sender thread when it starts.
  ThreadStartHook on_thread_start;
};

/// The bound of SenderOptions::delivery_samples.
inline constexpr std::size_t kMaxDeliverySamples = std::size_t{1} << 20U;

/// The times of one durable ACK, on the Clock's monotonic time: one per ACK, taken when it
/// arrives, whatever the spool answers. Settlement by HELLO_ACK coverage is not an ACK and gives
/// none.
struct DeliverySample {
  /// The spool record ID, which is the batch ID.
  spool::RecordId id;
  std::uint64_t stream_epoch{0};
  std::uint64_t first_sequence{0};
  std::uint64_t last_sequence{0};
  /// Events in the batch, lifecycle records included; for a loss marker, events lost.
  std::uint32_t event_count{0};
  bool loss_marker{false};
  /// The record was written in the live stream's boot: created_ns is comparable with the rest.
  bool current_boot{false};
  /// The ACK's status was duplicate.
  bool duplicate{false};
  /// The record's creation (spool append), just before and just after its BATCH was written, and
  /// the receipt of the ACK. send_start_ns is the start of a send latency; the acknowledgment
  /// deadline counts from sent_ns.
  std::uint64_t created_ns{0};
  std::uint64_t send_start_ns{0};
  std::uint64_t sent_ns{0};
  std::uint64_t acked_ns{0};
  /// What the spool answered to the acknowledgment; nullopt when the call failed (it is retried,
  /// and the sample stays as it is).
  std::optional<spool::AckOutcome> spool_answer;

  friend bool operator==(const DeliverySample&, const DeliverySample&) = default;
};

struct DeliverySamples {
  /// In the order the ACKs arrived.
  std::vector<DeliverySample> samples;
  /// Durable ACKs not kept, because SenderOptions::delivery_samples were already held.
  std::uint64_t not_kept{0};
};

enum class SenderState : std::uint8_t {
  /// Not started, or stopped.
  idle,
  connecting,
  awaiting_hello_ack,
  streaming,
  backoff,
  stopping,
};

[[nodiscard]] std::string_view to_string(SenderState state) noexcept;

/// Why the last session ended.
enum class SessionEnd : std::uint8_t {
  none,
  /// Every pending record of an older stream was handled and nothing is in flight.
  drained,
  /// The live stream changed, or a record of another stream was found behind the live one.
  stream_changed,
  /// The live stream had records left unsettled for resync_interval, or an older stream's park
  /// expired: the next session settles or resends them.
  resync,
  stopped,
  connect_failed,
  /// A read or write failed or the receiver closed the connection.
  connection_failed,
  /// The receiver sent ERROR (code in SenderStatus::last_receiver_error).
  receiver_error,
  /// A frame or message the protocol does not allow in the session's state. While streaming the
  /// sender sends ERROR first (code in SenderStatus::last_sent_error); before HELLO_ACK it only
  /// closes (spec section 7.1).
  protocol_violation,
  hello_ack_timeout,
  heartbeat_timeout,
  /// DC-SEN-028: the oldest BATCH in flight had no ACK within SenderOptions::ack_timeout. The
  /// sender closes the connection without an ERROR (no 1.x code names it) and backs off.
  ack_timeout,
  /// HELLO_ACK named a protocol version this sender does not speak.
  version_mismatch,
  /// ACK rejected with a retryable reason: the record is sent again after backoff.
  retryable_rejection,
  /// The next record does not fit the receiver's announced limits (batch bytes or batch events).
  /// It stays in the spool, unsent, and nothing after it in the stream is sent: an older stream is
  /// parked for resync_interval, the live stream retried after it, so a configuration mismatch is
  /// visible and never turned into a quarantine or a silent loss.
  limits_exceeded,
  /// read_pending failed.
  spool_error,
};

[[nodiscard]] std::string_view to_string(SessionEnd end) noexcept;

/// A snapshot for health (the composition maps it). Counters are cumulative since start().
struct SenderStatus {
  SenderState state{SenderState::idle};
  /// A connection exists (from connect to close).
  bool connected{false};
  /// The stream of the current or last session.
  std::optional<transport::StreamIdentity> session_stream;
  transport::StreamIdentity live_stream;
  std::uint64_t connect_attempts{0};
  /// Sessions that reached streaming.
  std::uint64_t sessions{0};
  /// Sessions that ended in a failure and were retried after backoff.
  std::uint64_t reconnects{0};
  /// BATCH frames written, resends included; of which synthesized spool loss batches.
  std::uint64_t batches_sent{0};
  std::uint64_t loss_batches_sent{0};
  std::uint64_t bytes_sent{0};
  /// ACKs received with durable: true and durable: false (accepted or duplicate), and duplicates
  /// among them. Counted on receipt; a spool settlement that fails is counted in settle_failures.
  std::uint64_t durable_acks{0};
  std::uint64_t non_durable_acks{0};
  std::uint64_t duplicates{0};
  /// Records settled by HELLO_ACK coverage (settle_on_coverage).
  std::uint64_t settled_by_coverage{0};
  /// Non-retryable rejections: each record is quarantined (a health alert).
  std::uint64_t quarantined{0};
  /// Events of the batch records quarantined, after a non-retryable rejection or as unsendable
  /// records: loss at the transport stage. Loss markers count none (their events were already lost
  /// at an earlier stage).
  std::uint64_t quarantined_events{0};
  std::uint64_t retryable_rejections{0};
  /// Spool records the sender cannot turn into a valid BATCH (a loss marker with an invalid range,
  /// or a payload whose batch_id is not the record ID); quarantined locally, never sent (a health
  /// alert).
  std::uint64_t unsendable_records{0};
  /// Spool acknowledge or quarantine calls that failed. The record stays pending: the call is
  /// retried every settle_retry_interval, or the record is resent after a reconnect; it is never
  /// treated as delivered.
  std::uint64_t settle_failures{0};
  /// Settlements waiting for a retry in the current session.
  std::size_t settle_retries_pending{0};
  std::uint64_t heartbeats_sent{0};
  std::uint64_t heartbeat_timeouts{0};
  /// Sessions ended by the acknowledgment deadline (SessionEnd::ack_timeout, DC-SEN-028).
  std::uint64_t ack_timeouts{0};
  /// Records that did not fit the receiver's announced limits (SessionEnd::limits_exceeded).
  std::uint64_t limit_blocks{0};
  /// BATCHes sent and not yet acknowledged, and their frame bytes.
  std::size_t in_flight{0};
  std::uint64_t in_flight_bytes{0};
  /// Older streams waiting for resync_interval (see SenderOptions::resync_interval).
  std::size_t parked_streams{0};
  SessionEnd last_session_end{SessionEnd::none};
  std::optional<transport::ConnectionErrorCode> last_connection_error;
  std::optional<transport::ProtocolErrorCode> last_receiver_error;
  std::optional<transport::ProtocolErrorCode> last_sent_error;
  std::optional<transport::AckReason> last_rejection_reason;
  /// From the spool when status() is called.
  std::uint64_t pending_records{0};
  std::optional<std::uint64_t> oldest_pending_created_monotonic_ns;
  /// Clock monotonic time minus oldest_pending_created_monotonic_ns. Meaningful only when that
  /// record was created in the current boot (an earlier boot's monotonic domain differs).
  std::optional<std::uint64_t> oldest_pending_age_ns;
  /// The configured option, reported so health shows which settlement rule is in force.
  bool settle_on_coverage{true};
  /// 1D-P.2 I-4 (P-c, DC-SEN-031): spool append (the record's created_monotonic_ns) to the receipt
  /// of its durable ACK, on the Clock's monotonic time, over SenderOptions::latency_window. One
  /// sample per record, when the spool applies the acknowledgment; settlement by HELLO_ACK
  /// coverage is not an ACK and gives none. Measurement only; not in health.
  LatencyPercentiles spool_ack_latency;
  /// Samples taken since start().
  std::uint64_t spool_ack_latency_samples{0};
  /// Durable acknowledgments not sampled: the record was written in another boot (its monotonic
  /// time is in another domain), or its time is ahead of the ACK's.
  std::uint64_t spool_ack_latency_excluded{0};
  /// Samples that left the window early because of SenderOptions::latency_window_samples.
  std::uint64_t spool_ack_latency_bounded_out{0};
};

class Sender {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// Validates the options (a HELLO for `live_stream` must encode; live_stream.collector_id must
  /// equal options.collector_id; poll_slice 1 ms to 1 s; windows, chunk and timeouts at least 1;
  /// backoff as transport::Backoff::create). The spool, connector, clock and random source must
  /// outlive the sender.
  [[nodiscard]] static Result<std::unique_ptr<Sender>> create(
      SenderOptions options, spool::Spool& spool, transport::Connector& connector,
      const Clock& clock, transport::RandomSource& random, transport::StreamIdentity live_stream);

  Sender(ConstructionKey key, SenderOptions options, spool::Spool& spool,
         transport::Connector& connector, const Clock& clock, transport::RandomSource& random,
         transport::Backoff backoff, transport::StreamIdentity live_stream);
  Sender(const Sender&) = delete;
  Sender& operator=(const Sender&) = delete;
  Sender(Sender&&) = delete;
  Sender& operator=(Sender&&) = delete;
  /// Stops at once (stop with a zero timeout) when still running.
  ~Sender();

  /// Starts the sender thread. Fails with invalid_state when already started or stopped (a sender
  /// runs once), start_failed when the thread cannot be created.
  [[nodiscard]] Result<void> start();

  /// New records were stored: an idle session reads the spool again. Never blocks.
  void notify();

  /// The live stream changed (the pipeline restarted with a new epoch, or after a reboot). The
  /// current session finishes what it has in flight and the next one names the new stream.
  /// Ignored unless stream.collector_id equals the configured collector ID.
  void set_live_stream(transport::StreamIdentity stream);

  /// Stops sending new batches, waits for outstanding ACKs until `timeout` has passed (real
  /// time), sends ERROR shutting_down, closes and joins the thread. A connect or write already in
  /// progress finishes first (each is bounded by its own timeout), so nothing is half-written.
  /// Unacknowledged records stay in the spool for the next run. Idempotent.
  void stop(std::chrono::milliseconds timeout);

  [[nodiscard]] SenderStatus status() const;

  /// A copy of the samples taken so far (SenderOptions::delivery_samples). A sample is added
  /// before its ACK is counted in SenderStatus::durable_acks.
  [[nodiscard]] DeliverySamples delivery_samples() const;

 private:
  class Session;
  friend class Session;

  struct Park {
    transport::StreamIdentity stream;
    std::uint64_t until_ns{0};
  };

  void run();
  /// The next session's stream: a deferred stream first, then the stream of the oldest pending
  /// record that is not parked, else the live stream. Fails when the spool cannot be read.
  [[nodiscard]] Result<transport::StreamIdentity> choose_stream();
  /// After a session: defers the other streams it found behind the live one, parks an older
  /// stream it could not finish, and waits as its end requires. False when a stop was requested.
  bool conclude(const Session& session, SessionEnd end);
  /// Waits the next backoff delay (spec section 7.1). False when a stop was requested.
  bool back_off();
  /// Waits until the Clock reaches `until_ns` (true) or a stop is requested (false); with
  /// `wake_on_live_change`, also returns true as soon as the live stream changes.
  bool wait_until(std::uint64_t until_ns, bool wake_on_live_change);
  [[nodiscard]] bool stop_requested() const;
  [[nodiscard]] bool stop_deadline_passed() const;
  /// True once if notify() was called since the last call.
  [[nodiscard]] bool take_notification();
  [[nodiscard]] transport::StreamIdentity live_stream() const;
  /// Parks and deferred streams: sender thread only.
  [[nodiscard]] bool parked(const transport::StreamIdentity& stream, std::uint64_t now_ns) const;
  [[nodiscard]] bool park_expired(std::uint64_t now_ns) const;
  void park(const transport::StreamIdentity& stream, std::uint64_t until_ns);
  void prune_parks(std::uint64_t now_ns);
  void defer(const transport::StreamIdentity& stream);
  template <typename Change>
  void update(Change&& change);
  /// A durable acknowledgment the spool applied: one spool_ack_latency sample, or an exclusion.
  void record_spool_ack(std::uint64_t created_monotonic_ns, std::uint64_t acked_ns,
                        bool current_boot);
  [[nodiscard]] bool samples_deliveries() const noexcept { return options_.delivery_samples > 0; }
  void record_delivery(const DeliverySample& sample);

  SenderOptions options_;
  spool::Spool& spool_;
  transport::Connector& connector_;
  const Clock& clock_;
  transport::RandomSource& random_;
  /// Sender thread only.
  transport::Backoff backoff_;
  std::vector<Park> parks_;
  std::deque<transport::StreamIdentity> deferred_;

  mutable std::mutex mutex_;
  std::condition_variable wake_;
  transport::StreamIdentity live_stream_;
  std::uint64_t live_generation_{0};
  bool notified_{false};
  bool stopping_{false};
  bool started_{false};
  std::chrono::steady_clock::time_point stop_deadline_;
  SenderStatus status_;
  /// Under mutex_.
  LatencyWindow spool_ack_window_;
  /// Under mutex_; its capacity is options_.delivery_samples from construction on.
  DeliverySamples delivery_samples_;
  /// Serializes stop() callers around the join.
  std::mutex stop_mutex_;
  std::thread thread_;
};

/// The BATCH payload that stands for a spool loss-marker record: no events, one loss marker
/// {first_sequence, last_sequence, stage spool, reason of the record}, batch ID = the record ID,
/// created_monotonic_ns of the record. Deterministic: the same record always gives the same bytes.
/// Fails (malformed_message) when the record is not a loss marker with a known reason and a valid
/// batch range.
[[nodiscard]] Result<std::string, transport::ProtocolError> loss_batch_payload(
    std::string_view collector_id, const spool::RecordMeta& meta);

}  // namespace agentforge::sensor::sender
