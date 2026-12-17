#pragma once

// Test helpers of the receiver tests: batches, HELLO messages and a scripted collector over a
// transport::Connection (normally the client end of an in-memory pair).

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::receiver::testing {

using namespace std::chrono_literals;

inline constexpr std::string_view kCollector = "collector-1";
inline constexpr std::string_view kOtherCollector = "collector-2";
inline constexpr std::string_view kStateDirectory = "/state";

inline BootId test_boot_id() {
  return BootId::parse("0f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0").value_or(BootId{});
}

/// The stream nonce of the test streams (DC-SEN-034): bytes c0 to cf.
inline transport::RandomId test_nonce() {
  return transport::RandomId::parse("c0c1c2c3c4c5c6c7c8c9cacbcccdcecf").value();
}

inline transport::StreamIdentity test_stream(std::uint64_t epoch = 1,
                                             std::string collector = std::string(kCollector)) {
  return transport::StreamIdentity{std::move(collector), test_boot_id(), epoch, test_nonce()};
}

/// A batch with one event for each sequence number in [first, last]; each event carries `pad`
/// filler characters, to make large batches.
inline transport::BatchV1 make_batch(const transport::StreamIdentity& stream, std::uint64_t first,
                                     std::uint64_t last, std::size_t pad = 0) {
  transport::BatchV1 batch;
  batch.batch_id = transport::RandomId::generate().value();
  batch.stream = stream;
  batch.first_sequence = first;
  batch.last_sequence = last;
  batch.created_monotonic_ns = 1000;
  for (std::uint64_t sequence = first; sequence <= last; ++sequence) {
    std::string json =
        R"({"sequence":")" + std::to_string(sequence) + R"(","event_type":"process_exec")";
    if (pad > 0) {
      json += R"(,"pad":")" + std::string(pad, 'x') + "\"";
    }
    json += "}";
    batch.events.push_back(transport::BatchEvent{sequence, std::move(json)});
  }
  return batch;
}

inline std::string payload_of(const transport::BatchV1& batch) {
  return transport::encode_payload(transport::MessageV1{batch}).value();
}

inline transport::HelloV1 make_hello(const transport::StreamIdentity& stream) {
  transport::HelloV1 hello;
  hello.collector_id = stream.collector_id;
  hello.boot_id = stream.boot_id;
  hello.stream_epoch = stream.stream_epoch;
  hello.stream_nonce = stream.stream_nonce;
  return hello;
}

inline std::string frame_of(transport::MessageType type, std::string_view payload) {
  return transport::encode_frame(type, payload).value();
}

template <typename T>
std::optional<T> as(const std::optional<transport::MessageV1>& message) {
  if (!message.has_value()) {
    return std::nullopt;
  }
  if (const auto* held = std::get_if<T>(&*message)) {
    return *held;
  }
  return std::nullopt;
}

/// The status of an ACK; nullopt when none arrived, so that a failing test compares instead of
/// dereferencing an empty optional.
inline std::optional<transport::AckStatus> status_of(const std::optional<transport::AckV1>& ack) {
  return ack.has_value() ? std::optional<transport::AckStatus>(ack->status) : std::nullopt;
}

/// A scripted collector: sends messages or raw bytes and reads the receiver's frames.
class TestClient {
 public:
  explicit TestClient(std::unique_ptr<transport::Connection> connection)
      : connection_(std::move(connection)) {}

  bool send_raw(std::string_view bytes) {
    const std::vector<std::uint8_t> data(bytes.begin(), bytes.end());
    return connection_->write_all(data, 2000ms).has_value();
  }

  bool send(const transport::MessageV1& message) {
    const auto encoded = transport::encode_message(message);
    return encoded.has_value() && send_raw(encoded.value());
  }

  /// The next frame the receiver sent, decoded (HEARTBEAT included); nullopt on timeout, close
  /// or an undecodable frame.
  std::optional<transport::MessageV1> receive(std::chrono::milliseconds timeout = 5000ms) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (true) {
      while (!pending_.empty() && !reader_.has_frame()) {
        auto fed = reader_.feed(std::span<const std::uint8_t>(pending_));
        if (!fed) {
          return std::nullopt;
        }
        pending_.erase(pending_.begin(),
                       pending_.begin() + static_cast<std::ptrdiff_t>(fed.value()));
      }
      if (reader_.has_frame()) {
        auto decoded = transport::decode_frame(reader_.take());
        if (!decoded) {
          return std::nullopt;
        }
        return std::move(decoded).value();
      }
      const auto now = std::chrono::steady_clock::now();
      if (now >= deadline || closed_) {
        return std::nullopt;
      }
      const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now);
      std::array<std::uint8_t, 4096> buffer{};
      auto read = connection_->read_some(buffer, std::clamp(left, 1ms, 20ms));
      if (!read) {
        closed_ = true;
        continue;
      }
      pending_.insert(pending_.end(), buffer.begin(),
                      buffer.begin() + static_cast<std::ptrdiff_t>(read.value()));
    }
  }

  /// The next frame that is not HEARTBEAT.
  std::optional<transport::MessageV1> receive_message(std::chrono::milliseconds timeout = 5000ms) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (true) {
      const auto now = std::chrono::steady_clock::now();
      if (now >= deadline) {
        return std::nullopt;
      }
      auto message = receive(std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now));
      if (!message.has_value() || !std::holds_alternative<transport::HeartbeatV1>(*message)) {
        return message;
      }
      ++heartbeats_;
    }
  }

  /// True when the receiver closed the connection within the timeout; frames still arriving are
  /// read and counted in frames_after_close_wait().
  bool wait_closed(std::chrono::milliseconds timeout = 5000ms) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (!closed_) {
      const auto now = std::chrono::steady_clock::now();
      if (now >= deadline) {
        return false;
      }
      if (receive(std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now))
              .has_value()) {
        ++frames_while_waiting_;
      }
    }
    return true;
  }

  std::optional<transport::HelloAckV1> hello(const transport::StreamIdentity& stream) {
    if (!send(make_hello(stream))) {
      return std::nullopt;
    }
    return as<transport::HelloAckV1>(receive_message());
  }

  std::optional<transport::AckV1> send_batch(const transport::BatchV1& batch) {
    if (!send(batch)) {
      return std::nullopt;
    }
    return as<transport::AckV1>(receive_message());
  }

  void close() { connection_->close(); }
  [[nodiscard]] bool closed() const noexcept { return closed_; }
  [[nodiscard]] std::size_t heartbeats() const noexcept { return heartbeats_; }
  [[nodiscard]] std::size_t frames_while_waiting() const noexcept { return frames_while_waiting_; }

 private:
  std::unique_ptr<transport::Connection> connection_;
  transport::FrameReader reader_;
  std::vector<std::uint8_t> pending_;
  bool closed_{false};
  std::size_t heartbeats_{0};
  std::size_t frames_while_waiting_{0};
};

}  // namespace agentforge::sensor::receiver::testing
