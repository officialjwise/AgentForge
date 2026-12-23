#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string_view>
#include <vector>

#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/transport/frame.hpp"
#include "agentforge/transport/protocol_v1.hpp"

namespace agentforge::forensics {

/// The collector's end of a connection, one message at a time and without a spool: for the test
/// client and for tests. A real collector uses the sensor's sender.
class WireClient {
 public:
  explicit WireClient(std::unique_ptr<sensor::transport::Connection> connection)
      : connection_(std::move(connection)) {}

  [[nodiscard]] bool send(const transport::MessageV1& message);
  [[nodiscard]] bool send_raw(std::string_view bytes);
  /// HELLO for this stream.
  [[nodiscard]] bool greet(const transport::StreamIdentity& stream);
  /// The next message that is no HEARTBEAT. Unset after `timeout`, and when the connection is
  /// closed or carries something else than this protocol.
  [[nodiscard]] std::optional<transport::MessageV1> receive(std::chrono::milliseconds timeout);

  /// The service closed the connection, or it failed.
  [[nodiscard]] bool closed() const noexcept { return closed_; }
  [[nodiscard]] std::uint64_t heartbeats() const noexcept { return heartbeats_; }
  void close() { connection_->close(); }

 private:
  /// Feeds what was read. True: a frame is complete.
  [[nodiscard]] bool advance();

  std::unique_ptr<sensor::transport::Connection> connection_;
  transport::FrameReader reader_;
  std::vector<std::uint8_t> buffer_;
  std::size_t consumed_ = 0;
  std::uint64_t heartbeats_ = 0;
  bool closed_ = false;
};

}  // namespace agentforge::forensics
