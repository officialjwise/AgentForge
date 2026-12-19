#pragma once

// One session of the development receiver over one authenticated connection (Phase 1D;
// packages/contracts/transport/sensor-transport-v1.md sections 7.2, 7.3, 8 and 11).
//
// awaiting_hello: the first frame must be HELLO (any other type: ERROR unexpected_message). It is
// checked in this order: the version (decode_hello and negotiate; another major gives ERROR
// unsupported_version), the enrollment of the connection's authenticated peer identity (ERROR
// unknown_collector), and HELLO.collector_id against that identity (ERROR collector_id_mismatch).
// Then HELLO_ACK carries a new session ID, the limits and the durable highest contiguous sequence
// of the HELLO's stream, and the frame limit becomes limits.max_frame_bytes.
//
// streaming: each BATCH gets exactly one ACK, in arrival order: decode (a payload whose batch_id
// can still be read gets ACK rejected invalid_batch, any other gets ERROR malformed_message),
// check_batch_against_session (collector_mismatch, batch_too_large), then the stream rule below,
// then BatchStore::submit (classify, store durably, record). HEARTBEAT is activity only; ERROR
// ends the session; HELLO, HELLO_ACK and ACK get ERROR unexpected_message.
//
// Stream rule: a session carries one stream (spec sections 3 and 14), so a BATCH whose boot_id,
// stream_epoch or stream_nonce differs from the HELLO's gets ERROR unexpected_message and the
// session ends. An
// ACK reason would be wrong: invalid_batch would make the collector quarantine a valid batch.
//
// Timers use the Clock: HEARTBEAT is sent when nothing was sent for about one heartbeat interval;
// three intervals without a received frame give ERROR heartbeat_timeout. Either side's ERROR ends
// the session; the connection is closed after sending or receiving one.

#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/receiver/batch_store.hpp"
#include "agentforge/sensor/receiver/enrollment.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::receiver {

/// Exit status of a process stopped by the crash hook in exit_process mode, and of the tool when
/// the crash point was reached in any mode.
inline constexpr int kCrashExitCode = 86;

enum class CrashMode : std::uint8_t {
  /// In-process simulation: the session closes its connection without an ACK or ERROR, and the
  /// other sessions and the accept loop stop the same way.
  abrupt_stop,
  /// std::_Exit(kCrashExitCode): no destructors and no flushing; only fsynced data remains.
  exit_process,
  /// The session stops reading and answering (no ACK, no heartbeat) until the receiver stops,
  /// then closes without a message.
  pause,
};

inline constexpr std::array<std::string_view, 3> kCrashModeNames{"abrupt_stop", "exit_process",
                                                                 "pause"};
[[nodiscard]] std::string_view to_string(CrashMode mode) noexcept;

/// TEST-ONLY behaviour, all off by default. These break the receiver's guarantees on purpose and
/// exist only for tests of the collector's sender (README, "Test hooks").
struct TestHooks {
  /// Waits this long (real time) before each ACK: a slow receiver. The session sends nothing
  /// meanwhile, HEARTBEAT included, and does not count the delay against the collector's
  /// liveness.
  std::chrono::milliseconds ack_delay{0};
  /// Stops right after the Nth batch stored by this run is durable and before its ACK; 0: never.
  std::uint64_t crash_after_stored{0};
  CrashMode crash_mode{CrashMode::abrupt_stop};
  /// When not empty, this file is written and fsynced when the crash point is reached, before the
  /// crash, so that a test knows the batch is durable.
  std::string crash_marker_path;
  /// Answers accepted and duplicate batches with durable:false. The batches are still stored.
  bool non_durable_acks{false};
  /// Rejects the next reject_count batches that decode with this reason, without storing them.
  std::optional<transport::AckReason> reject_reason;
  std::uint64_t reject_count{1};

  [[nodiscard]] bool any() const noexcept {
    return ack_delay.count() != 0 || crash_after_stored != 0 || non_durable_acks ||
           reject_reason.has_value();
  }
};

struct SessionSettings {
  /// Announced in HELLO_ACK; validate() checks the ranges of the transport spec, section 12.
  transport::ServerLimits limits;
  /// A connection that sends no HELLO within this time is closed without a message.
  std::chrono::milliseconds hello_timeout{10000};
  /// Longest single wait on the connection; timers are checked at least this often.
  std::chrono::milliseconds poll_interval{200};
  /// Longest time to write one frame.
  std::chrono::milliseconds write_timeout{10000};
  /// After sending ERROR, input is read and discarded for at most this long (or until the peer
  /// closes) before closing, so that unread input cannot make the peer's TCP stack discard the
  /// ERROR with a reset. 0 closes at once.
  std::chrono::milliseconds error_linger{200};
};

/// Fails with invalid_argument when a limit is outside the spec's ranges or a duration is out of
/// bounds (hello_timeout, poll_interval and write_timeout 1 ms to 1 hour; error_linger at most
/// 10 s).
[[nodiscard]] Result<void> validate(const SessionSettings& settings);

enum class SessionEndReason : std::uint8_t {
  /// The collector closed the connection.
  peer_closed,
  /// The collector sent ERROR (SessionEnd::error).
  error_received,
  /// This side sent ERROR (SessionEnd::error), including shutting_down at a stop.
  error_sent,
  /// No HELLO within hello_timeout; closed without a message.
  hello_timeout,
  /// A read or write failed.
  connection_failed,
  /// This session reached the crash hook's point and stopped without an ACK.
  crash_point,
  /// Another session's crash point stopped this one without a message.
  aborted,
};

inline constexpr std::array<std::string_view, 7> kSessionEndReasonNames{
    "peer_closed",       "error_received", "error_sent", "hello_timeout",
    "connection_failed", "crash_point",    "aborted"};
[[nodiscard]] std::string_view to_string(SessionEndReason reason) noexcept;

/// Counters of one receiver. Every member is an atomic, readable at any time from any thread.
struct ReceiverCounters {
  /// Connections the listener handed over (authenticated).
  std::atomic<std::uint64_t> connections_accepted{0};
  /// Handshake or identity failures the listener reported.
  std::atomic<std::uint64_t> accept_failures{0};
  /// Connections refused with ERROR server_busy.
  std::atomic<std::uint64_t> sessions_refused_busy{0};
  std::atomic<std::uint64_t> sessions_started{0};
  /// Sessions that reached streaming (HELLO_ACK sent).
  std::atomic<std::uint64_t> sessions_established{0};
  /// Established sessions whose stream reuses the (collector_id, boot_id, stream_epoch) of a
  /// stream already held under another stream_nonce (DC-SEN-034): for example a collector whose
  /// state directory was restored from an older copy. Both streams are kept; this makes it visible.
  std::atomic<std::uint64_t> sessions_epoch_reused{0};
  std::atomic<std::uint64_t> hello_timeouts{0};
  /// Sessions ended by a failed read or write.
  std::atomic<std::uint64_t> connection_failures{0};
  std::atomic<std::uint64_t> batches_accepted{0};
  std::atomic<std::uint64_t> batches_duplicate{0};
  std::array<std::atomic<std::uint64_t>, transport::kAckReasonNames.size()> batches_rejected{};
  /// Log bytes written for accepted batches (entries and segment headers).
  std::atomic<std::uint64_t> bytes_stored{0};
  std::atomic<std::uint64_t> heartbeats_sent{0};
  std::atomic<std::uint64_t> heartbeats_received{0};
  std::atomic<std::uint64_t> heartbeat_timeouts{0};
  std::array<std::atomic<std::uint64_t>, transport::kProtocolErrorCodeNames.size()> errors_sent{};
  std::array<std::atomic<std::uint64_t>, transport::kProtocolErrorCodeNames.size()>
      errors_received{};
  std::array<std::atomic<std::uint64_t>, kSessionEndReasonNames.size()> sessions_ended{};

  [[nodiscard]] std::uint64_t rejected(transport::AckReason reason) const noexcept;
  [[nodiscard]] std::uint64_t sent(transport::ProtocolErrorCode code) const noexcept;
  [[nodiscard]] std::uint64_t received(transport::ProtocolErrorCode code) const noexcept;
  [[nodiscard]] std::uint64_t ended(SessionEndReason reason) const noexcept;
  void count_rejected(transport::AckReason reason) noexcept;
  void count_sent(transport::ProtocolErrorCode code) noexcept;
  void count_received(transport::ProtocolErrorCode code) noexcept;
  void count_ended(SessionEndReason reason) noexcept;
};

/// What the sessions of one receiver share: dependencies, settings, counters, the stop and abort
/// flags and the test hooks' run-time state. Every member function is thread-safe.
class SessionContext {
 public:
  /// The references must outlive the context. `file_system` writes the crash marker only.
  SessionContext(const Enrollment& enrollment, BatchStore& store, const Clock& clock,
                 spool::SpoolFileSystem& file_system, SessionSettings settings, TestHooks hooks);
  SessionContext(const SessionContext&) = delete;
  SessionContext& operator=(const SessionContext&) = delete;
  SessionContext(SessionContext&&) = delete;
  SessionContext& operator=(SessionContext&&) = delete;
  ~SessionContext() = default;

  [[nodiscard]] const Enrollment& enrollment() const noexcept { return enrollment_; }
  [[nodiscard]] BatchStore& store() noexcept { return store_; }
  [[nodiscard]] const Clock& clock() const noexcept { return clock_; }
  [[nodiscard]] const SessionSettings& settings() const noexcept { return settings_; }
  [[nodiscard]] const TestHooks& hooks() const noexcept { return hooks_; }
  [[nodiscard]] ReceiverCounters& counters() noexcept { return counters_; }
  [[nodiscard]] const ReceiverCounters& counters() const noexcept { return counters_; }

  /// Orderly stop: sessions send ERROR shutting_down and close.
  void request_stop();
  /// Abrupt stop (the abrupt_stop crash mode): sessions close without a message.
  void request_abort();
  [[nodiscard]] bool stop_requested() const noexcept;
  [[nodiscard]] bool abort_requested() const noexcept;
  /// True once a session reached the crash hook's point.
  [[nodiscard]] bool crash_point_reached() const noexcept;

  /// Test hook: the reason to reject the next batch with, while any forced rejections remain.
  [[nodiscard]] std::optional<transport::AckReason> take_forced_rejection() noexcept;
  /// Counts a batch stored by this run. True when it is the crash hook's batch: the marker file
  /// has then been written (when configured) and crash_point_reached() is true.
  [[nodiscard]] bool count_stored_batch();
  /// Waits up to `duration` of real time; returns early (false) when a stop or abort is requested.
  bool wait(std::chrono::milliseconds duration);
  /// Waits until a stop or an abort is requested.
  void wait_for_stop();

 private:
  void write_crash_marker(std::uint64_t batch_number);

  const Enrollment& enrollment_;
  BatchStore& store_;
  const Clock& clock_;
  spool::SpoolFileSystem& file_system_;
  SessionSettings settings_;
  TestHooks hooks_;
  ReceiverCounters counters_;
  std::atomic<bool> stop_{false};
  std::atomic<bool> abort_{false};
  std::atomic<bool> crash_point_{false};
  std::atomic<std::uint64_t> stored_{0};
  std::atomic<std::uint64_t> rejections_left_{0};
  std::mutex wait_mutex_;
  std::condition_variable wait_changed_;
};

struct SessionEnd {
  SessionEndReason reason{SessionEndReason::peer_closed};
  /// The ERROR code sent (error_sent) or received (error_received).
  std::optional<transport::ProtocolErrorCode> error;
  /// BATCHes answered with an ACK.
  std::uint64_t batches_answered{0};
  /// The session ID drawn for HELLO_ACK and the HELLO's stream, set once HELLO passed its checks
  /// (empty when the session ended before that). Per-session record of the summary (I-1).
  std::optional<transport::RandomId> session_id;
  std::optional<transport::StreamIdentity> stream;
  /// HELLO_ACK was written to the connection.
  bool hello_ack_sent{false};
  /// This session's share of the receiver's batch counters: each batch it counted as accepted
  /// (the crash hook's stored batch included), answered duplicate or rejected.
  std::uint64_t batches_accepted{0};
  std::uint64_t batches_duplicate{0};
  std::uint64_t batches_rejected{0};

  friend bool operator==(const SessionEnd&, const SessionEnd&) = default;
};

class Session {
 public:
  /// Both references must outlive the session.
  Session(transport::Connection& connection, SessionContext& context);
  Session(const Session&) = delete;
  Session& operator=(const Session&) = delete;
  Session(Session&&) = delete;
  Session& operator=(Session&&) = delete;
  ~Session() = default;

  /// Runs the session until it ends, then closes the connection. Call once.
  [[nodiscard]] SessionEnd run();

 private:
  enum class State : std::uint8_t { awaiting_hello, streaming };

  [[nodiscard]] bool check_stop_and_timers();
  [[nodiscard]] bool read_and_handle();
  [[nodiscard]] bool handle(const transport::Frame& frame);
  [[nodiscard]] bool handle_hello(const transport::Frame& frame);
  [[nodiscard]] bool handle_streaming(const transport::Frame& frame);
  [[nodiscard]] bool handle_batch(const transport::Frame& frame);
  [[nodiscard]] bool acknowledge(const transport::RandomId& batch_id,
                                 const StoreDecision& decision);
  [[nodiscard]] bool reject(const transport::RandomId& batch_id, transport::AckReason reason);
  [[nodiscard]] bool reach_crash_point();
  [[nodiscard]] bool send(const transport::MessageV1& message);
  /// Sends ERROR with a fixed diagnostic `text`, discards input for error_linger, and ends the
  /// session. Returns false, like finish(): the session is over.
  bool fail(transport::ProtocolErrorCode code, std::string_view text);
  /// Ends the session; returns false so that callers can `return finish(...)`.
  bool finish(SessionEndReason reason,
              std::optional<transport::ProtocolErrorCode> code = std::nullopt);

  transport::Connection& connection_;
  SessionContext& context_;
  State state_{State::awaiting_hello};
  transport::FrameReader reader_;
  std::vector<std::uint8_t> buffer_;
  std::size_t buffered_{0};
  std::size_t consumed_{0};
  transport::StreamIdentity stream_;
  std::uint64_t started_ns_{0};
  std::uint64_t last_received_ns_{0};
  std::uint64_t last_sent_ns_{0};
  SessionEnd end_;
  bool ended_{false};
};

}  // namespace agentforge::sensor::receiver
