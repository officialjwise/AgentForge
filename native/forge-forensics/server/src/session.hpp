#pragma once

#include <atomic>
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
#include <vector>

#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/transport/frame.hpp"
#include "agentforge/transport/protocol_error.hpp"
#include "agentforge/transport/protocol_v1.hpp"
#include "service_status.hpp"
#include "vault_writer.hpp"
#include "wire_answer.hpp"

/// One collector's session with the vault, over transport protocol 1.0
/// (packages/contracts/transport/sensor-transport-v1.md sections 7 to 9).
namespace agentforge::forensics {

struct SessionSettings {
  /// Announced in HELLO_ACK.
  transport::ServerLimits limits;
  /// A connection that sends no HELLO within this time is closed.
  std::chrono::milliseconds hello_timeout{10'000};
  /// The longest single wait for input. A stop is noticed at least this often.
  std::chrono::milliseconds poll_interval{200};
  std::chrono::milliseconds write_timeout{10'000};
  /// After an ERROR, input is read and dropped for this long, so that the peer can read the ERROR
  /// before its system reports a reset connection.
  std::chrono::milliseconds error_linger{200};
  /// Batches read and not answered yet. Beyond it the session stops reading, the connection fills,
  /// and the collector's spool holds the rest.
  std::size_t batches_waiting = 4;
  /// A session whose batches are refused this often in a row is ended.
  std::uint32_t refusals_in_a_row = 100;
  AnswerRules answers = AnswerRules::published;
  /// False: the vault takes no unsigned batch, and this protocol version carries no signature.
  bool accepts_unsigned = true;
};
[[nodiscard]] VaultResult<void> validate(const SessionSettings& settings);

/// What leaves on a connection while batches stream, from two sides: the vault's writer answers
/// batches, and the session reports errors. One thread sends, so nothing is interleaved and the
/// writer never waits for a slow peer.
class Outbox {
 public:
  Outbox(sensor::transport::Connection& connection, const SessionSettings& settings,
         ServiceStatus& status);

  /// A batch was read and will be answered.
  void expect_answer();
  /// Waits until fewer than `limit` answers are due, or `timeout` has passed. True: there is room.
  [[nodiscard]] bool wait_for_room(std::size_t limit, std::chrono::milliseconds timeout);

  void answer(transport::AckV1 ack);
  /// The answer that is due will not come: the session ends before it.
  void drop_answer();
  /// ERROR as the last message. Only the first call counts.
  void end(transport::ProtocolErrorCode code, std::string_view detail);
  /// Nothing more to say. What is queued still leaves.
  void finish();
  /// An ERROR is queued, or the connection failed. Nothing may be added to the vault any more in
  /// the name of this session.
  [[nodiscard]] bool ended() const;
  [[nodiscard]] bool failed() const;
  /// The ERROR that end() queued.
  [[nodiscard]] std::optional<transport::ProtocolErrorCode> error() const;

  /// The sending thread: returns after the last message, or when the connection fails. Sends a
  /// HEARTBEAT when nothing else has left for almost one interval.
  void run();

 private:
  struct Outgoing {
    transport::MessageV1 message;
    bool is_answer = false;
  };
  [[nodiscard]] bool write(const transport::MessageV1& message);

  sensor::transport::Connection* connection_;
  const SessionSettings* settings_;
  ServiceStatus* status_;
  mutable std::mutex mutex_;
  std::condition_variable changed_;
  std::deque<Outgoing> queue_;
  std::size_t answers_due_ = 0;
  std::optional<transport::ProtocolErrorCode> error_;
  bool finishing_ = false;
  bool failed_ = false;
};

/// Sends one message. False when the connection failed.
[[nodiscard]] bool write_message(sensor::transport::Connection& connection,
                                 const transport::MessageV1& message,
                                 std::chrono::milliseconds timeout);
/// Reads and drops input for at most `limit`, or until the peer closes.
void discard_input(sensor::transport::Connection& connection, std::chrono::milliseconds limit);

/// Reads one connection until it ends. The vault's writer does everything that touches the vault.
class Session {
 public:
  /// Everything outlives the session. The writer outlives it also in time: jobs of an ended session
  /// may still wait.
  Session(sensor::transport::Connection& connection, VaultWriter& writer,
          const SessionSettings& settings, ServiceStatus& status,
          const std::atomic<bool>& stopping);

  /// Runs the session and closes the connection. Call once.
  [[nodiscard]] SessionEnd run();
  /// After run(): the ERROR that was sent.
  [[nodiscard]] std::optional<transport::ProtocolErrorCode> error_sent() const;

 private:
  using Clock = std::chrono::steady_clock;

  /// Reads once, for at most one poll interval. Unset: no frame is complete yet, or the session is
  /// over and end_ says why.
  [[nodiscard]] std::optional<transport::Frame> read_frame();
  /// HELLO and its answer. The answer waits in the outbox. False: the session is over.
  [[nodiscard]] bool greet();
  [[nodiscard]] std::optional<transport::Frame> wait_for_hello();
  /// Asks the vault about this collector. `expected`: the session goes on if the vault agrees, so
  /// the stream's heartbeats are watched from now on.
  [[nodiscard]] VaultResult<Ingestor::Admission> admit(const std::string& hello, bool expected);
  void stream();
  void handle(transport::Frame frame);
  void take_batch(transport::Frame frame);
  void keep_alive();
  /// A frame that never became a submission. The rejection log says that it came.
  void record_refusal(std::string reason, std::string detail, std::optional<std::string> received);
  /// Sends ERROR, while streaming after the answers that are due, and ends the session.
  void fail(transport::ProtocolErrorCode code, std::string_view detail);

  sensor::transport::Connection* connection_;
  VaultWriter* writer_;
  const SessionSettings* settings_;
  ServiceStatus* status_;
  const std::atomic<bool>* stopping_;

  transport::FrameReader reader_;
  std::vector<std::uint8_t> buffer_;
  std::size_t buffered_ = 0;
  std::size_t consumed_ = 0;

  Submitter submitter_;
  transport::RandomId session_id_;
  transport::StreamIdentity stream_;
  /// Shared with the jobs that wait at the writer.
  struct Shared;
  std::shared_ptr<Shared> shared_;
  /// stream() had its own thread for the outbox.
  bool streamed_ = false;
  std::optional<SessionEnd> end_;
};

}  // namespace agentforge::forensics
