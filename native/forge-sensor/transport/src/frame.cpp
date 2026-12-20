#include "agentforge/sensor/transport/frame.hpp"

#include <algorithm>
#include <utility>

namespace agentforge::sensor::transport {
namespace {

using FrameResult = Result<std::string, ProtocolError>;
using FeedResult = Result<std::size_t, ProtocolError>;

[[nodiscard]] ProtocolError error(ProtocolErrorCode code, std::string message) {
  return ProtocolError{code, std::move(message)};
}

}  // namespace

std::optional<ProtocolErrorCode> parse_protocol_error_code(std::string_view text) noexcept {
  for (std::size_t index = 0; index < kProtocolErrorCodeNames.size(); ++index) {
    if (kProtocolErrorCodeNames[index] == text) {
      return static_cast<ProtocolErrorCode>(index);
    }
  }
  return std::nullopt;
}

std::optional<MessageType> message_type_from_byte(std::uint8_t value) noexcept {
  switch (value) {
    case static_cast<std::uint8_t>(MessageType::hello):
      return MessageType::hello;
    case static_cast<std::uint8_t>(MessageType::hello_ack):
      return MessageType::hello_ack;
    case static_cast<std::uint8_t>(MessageType::batch):
      return MessageType::batch;
    case static_cast<std::uint8_t>(MessageType::ack):
      return MessageType::ack;
    case static_cast<std::uint8_t>(MessageType::heartbeat):
      return MessageType::heartbeat;
    case static_cast<std::uint8_t>(MessageType::error):
      return MessageType::error;
    default:
      return std::nullopt;
  }
}

std::string_view to_string(MessageType type) noexcept {
  switch (type) {
    case MessageType::hello:
      return "hello";
    case MessageType::hello_ack:
      return "hello_ack";
    case MessageType::batch:
      return "batch";
    case MessageType::ack:
      return "ack";
    case MessageType::heartbeat:
      return "heartbeat";
    case MessageType::error:
      return "error";
  }
  return "unknown";
}

FrameResult encode_frame(MessageType type, std::string_view payload, std::uint32_t limit) {
  const std::uint32_t effective = std::min(limit, kMaxFrameLength);
  if (payload.empty()) {
    return FrameResult::failure(error(ProtocolErrorCode::frame_empty, "empty payload"));
  }
  if (payload.size() > effective) {
    return FrameResult::failure(
        error(ProtocolErrorCode::frame_too_large, "payload exceeds the frame limit"));
  }
  const auto length = static_cast<std::uint32_t>(payload.size());
  std::string out;
  out.reserve(kFrameHeaderBytes + payload.size());
  out.push_back(static_cast<char>((length >> 24U) & 0xFFU));
  out.push_back(static_cast<char>((length >> 16U) & 0xFFU));
  out.push_back(static_cast<char>((length >> 8U) & 0xFFU));
  out.push_back(static_cast<char>(length & 0xFFU));
  out.push_back(static_cast<char>(static_cast<std::uint8_t>(type)));
  out.append(payload);
  return FrameResult::success(std::move(out));
}

FrameReader::FrameReader(std::uint32_t limit) noexcept
    : limit_(std::clamp(limit, kMinFrameLengthLimit, kMaxFrameLength)) {}

Result<void, ProtocolError> FrameReader::header_complete() {
  const std::uint32_t length = (static_cast<std::uint32_t>(header_[0]) << 24U) |
                               (static_cast<std::uint32_t>(header_[1]) << 16U) |
                               (static_cast<std::uint32_t>(header_[2]) << 8U) |
                               static_cast<std::uint32_t>(header_[3]);
  if (length == 0) {
    return Result<void, ProtocolError>::failure(
        error(ProtocolErrorCode::frame_empty, "payload length 0"));
  }
  if (length > limit_) {
    return Result<void, ProtocolError>::failure(
        error(ProtocolErrorCode::frame_too_large, "payload length exceeds the limit"));
  }
  const auto type = message_type_from_byte(header_[4]);
  if (!type.has_value()) {
    return Result<void, ProtocolError>::failure(
        error(ProtocolErrorCode::unknown_message_type, "unknown message type byte"));
  }
  type_ = *type;
  payload_expected_ = length;
  payload_.clear();
  payload_.reserve(payload_expected_);
  return Result<void, ProtocolError>::success();
}

FeedResult FrameReader::feed(std::string_view bytes) {
  return feed(std::span<const std::uint8_t>(
      reinterpret_cast<const std::uint8_t*>(bytes.data()),  // NOLINT(*-reinterpret-cast)
      bytes.size()));
}

FeedResult FrameReader::feed(std::span<const std::uint8_t> bytes) {
  if (poisoned_.has_value()) {
    return FeedResult::failure(*poisoned_);
  }
  std::size_t used = 0;
  while (used < bytes.size() && !complete_) {
    if (header_used_ < kFrameHeaderBytes) {
      const std::size_t take = std::min(kFrameHeaderBytes - header_used_, bytes.size() - used);
      std::copy_n(bytes.begin() + static_cast<std::ptrdiff_t>(used), take,
                  header_.begin() + static_cast<std::ptrdiff_t>(header_used_));
      header_used_ += take;
      used += take;
      if (header_used_ < kFrameHeaderBytes) {
        break;
      }
      if (auto checked = header_complete(); !checked.has_value()) {
        poisoned_ = checked.error();
        return FeedResult::failure(std::move(checked).error());
      }
    }
    const std::size_t take = std::min(payload_expected_ - payload_.size(), bytes.size() - used);
    const auto* first = bytes.data() + used;
    payload_.append(reinterpret_cast<const char*>(first),  // NOLINT(*-reinterpret-cast)
                    take);
    used += take;
    complete_ = payload_.size() == payload_expected_;
  }
  // A frame whose payload is empty completes as soon as its header does.
  if (!complete_ && header_used_ == kFrameHeaderBytes && payload_.size() == payload_expected_) {
    complete_ = true;
  }
  return FeedResult::success(used);
}

Frame FrameReader::take() {
  Frame frame{type_, std::move(payload_)};
  payload_ = std::string{};
  header_used_ = 0;
  payload_expected_ = 0;
  complete_ = false;
  return frame;
}

}  // namespace agentforge::sensor::transport
