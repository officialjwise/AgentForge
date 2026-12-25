#include "wire_client.hpp"

#include <algorithm>
#include <span>
#include <utility>
#include <variant>

namespace agentforge::forensics {
namespace {

using std::chrono::milliseconds;
using SteadyClock = std::chrono::steady_clock;

constexpr std::size_t kReadBytes = std::size_t{16} * 1024;
constexpr milliseconds kWriteTimeout{10'000};
constexpr milliseconds kLongestRead{50};

}  // namespace

bool WireClient::send(const transport::MessageV1& message) {
  const auto encoded = transport::encode_message(message);
  return encoded.has_value() && send_raw(encoded.value());
}

bool WireClient::send_raw(std::string_view bytes) {
  const std::vector<std::uint8_t> data(bytes.begin(), bytes.end());
  return connection_->write_all(data, kWriteTimeout).has_value();
}

bool WireClient::greet(const transport::StreamIdentity& stream) {
  transport::HelloV1 hello;
  hello.collector_id = stream.collector_id;
  hello.boot_id = stream.boot_id;
  hello.stream_epoch = stream.stream_epoch;
  hello.stream_nonce = stream.stream_nonce;
  return send(hello);
}

bool WireClient::advance() {
  while (!reader_.has_frame() && consumed_ < buffer_.size()) {
    const auto fed = reader_.feed(std::span<const std::uint8_t>(buffer_).subspan(consumed_));
    if (!fed) {
      closed_ = true;
      return false;
    }
    consumed_ += fed.value();
  }
  return reader_.has_frame();
}

std::optional<transport::MessageV1> WireClient::receive(milliseconds timeout) {
  const auto deadline = SteadyClock::now() + timeout;
  while (!closed_) {
    if (advance()) {
      auto message = transport::decode_frame(reader_.take());
      if (!message) {
        closed_ = true;
        break;
      }
      if (std::holds_alternative<transport::HeartbeatV1>(message.value())) {
        ++heartbeats_;
        continue;
      }
      return std::move(message).value();
    }
    const auto left = std::chrono::duration_cast<milliseconds>(deadline - SteadyClock::now());
    if (closed_ || left.count() <= 0) {
      break;
    }
    buffer_.resize(kReadBytes);
    consumed_ = 0;
    const auto read = connection_->read_some(buffer_, std::min(left, kLongestRead));
    buffer_.resize(read ? read.value() : 0);
    closed_ = !read;
  }
  return std::nullopt;
}

}  // namespace agentforge::forensics
