#include "agentforge/sensor/transport/protocol_v1.hpp"

#include <algorithm>
#include <exception>
#include <initializer_list>
#include <limits>
#include <set>
#include <type_traits>
#include <utility>
#include <variant>

#include <nlohmann/json.hpp>
#include <openssl/rand.h>

#include "json_text.hpp"
#include "strict_reader.hpp"

namespace agentforge::sensor::transport {
namespace {

using namespace detail;  // NOLINT(google-build-using-namespace)
using sensor::detail::JsonObjectWriter;

[[nodiscard]] Result<void, ProtocolError> check_limits(const ServerLimits& limits) {
  if (limits.max_frame_bytes < kMinFrameLengthLimit || limits.max_frame_bytes > kMaxFrameLength ||
      limits.max_batch_events < 1 || limits.max_batch_events > kMaxBatchEventsCeiling ||
      limits.max_batch_bytes < kMinBatchBytes || limits.max_batch_bytes >= limits.max_frame_bytes ||
      limits.heartbeat_interval_ms < kMinHeartbeatIntervalMs ||
      limits.heartbeat_interval_ms > kMaxHeartbeatIntervalMs) {
    return Result<void, ProtocolError>::failure(malformed("limits are out of range"));
  }
  return Result<void, ProtocolError>::success();
}

// ----- encoders -----

void write_message_field(JsonObjectWriter& writer, MessageType type) {
  writer.string("message", to_string(type));
}

[[nodiscard]] Result<std::string, ProtocolError> encode(const HelloV1& hello) {
  if (!is_identifier(hello.collector_id) ||
      (hello.config_version.has_value() && !is_identifier(*hello.config_version)) ||
      (hello.binary_sha256.has_value() && !is_lower_hex(*hello.binary_sha256, kSha256HexChars)) ||
      hello.protocol_version.major == 0) {
    return Result<std::string, ProtocolError>::failure(malformed("hello has an invalid field"));
  }
  std::string out;
  JsonObjectWriter writer(out);
  write_message_field(writer, MessageType::hello);
  writer.string("protocol_version", to_string(hello.protocol_version));
  writer.string("collector_id", hello.collector_id);
  writer.optional_string("config_version", hello.config_version);
  if (hello.binary_sha256.has_value()) {
    writer.string("binary_digest", std::string(kSha256Prefix) + *hello.binary_sha256);
  } else {
    writer.null("binary_digest");
  }
  writer.string("boot_id", hello.boot_id.to_string());
  writer.decimal("stream_epoch", hello.stream_epoch);
  writer.string("stream_nonce", hello.stream_nonce.to_hex());
  writer.finish();
  return Result<std::string, ProtocolError>::success(std::move(out));
}

[[nodiscard]] Result<std::string, ProtocolError> encode(const HelloAckV1& ack) {
  if (auto checked = check_limits(ack.limits); !checked.has_value()) {
    return Result<std::string, ProtocolError>::failure(std::move(checked).error());
  }
  std::string out;
  JsonObjectWriter writer(out);
  write_message_field(writer, MessageType::hello_ack);
  writer.string("protocol_version", to_string(ack.protocol_version));
  writer.string("session_id", ack.session_id.to_hex());
  {
    JsonObjectWriter limits(writer.key("limits"));
    limits.integer("max_frame_bytes", ack.limits.max_frame_bytes);
    limits.integer("max_batch_events", ack.limits.max_batch_events);
    limits.integer("max_batch_bytes", ack.limits.max_batch_bytes);
    limits.integer("heartbeat_interval_ms", ack.limits.heartbeat_interval_ms);
    limits.finish();
  }
  writer.optional_decimal("highest_contiguous_sequence", ack.highest_contiguous_sequence);
  writer.finish();
  return Result<std::string, ProtocolError>::success(std::move(out));
}

[[nodiscard]] Result<std::string, ProtocolError> encode(const BatchV1& batch) {
  if (auto checked = validate_batch(batch); !checked.has_value()) {
    return Result<std::string, ProtocolError>::failure(std::move(checked).error());
  }
  std::size_t reserve = 512;
  for (const auto& event : batch.events) {
    reserve += event.json.size() + 1;
  }
  std::string out;
  out.reserve(reserve);
  JsonObjectWriter writer(out);
  write_message_field(writer, MessageType::batch);
  writer.string("batch_id", batch.batch_id.to_hex());
  writer.string("collector_id", batch.stream.collector_id);
  writer.string("boot_id", batch.stream.boot_id.to_string());
  writer.decimal("stream_epoch", batch.stream.stream_epoch);
  writer.string("stream_nonce", batch.stream.stream_nonce.to_hex());
  writer.decimal("first_sequence", batch.first_sequence);
  writer.decimal("last_sequence", batch.last_sequence);
  writer.integer("count", static_cast<std::int64_t>(batch.events.size()));
  writer.decimal("created_monotonic_ns", batch.created_monotonic_ns);
  std::string& events = writer.key("events");
  events.push_back('[');
  for (std::size_t index = 0; index < batch.events.size(); ++index) {
    if (index > 0) {
      events.push_back(',');
    }
    events += batch.events[index].json;
  }
  events.push_back(']');
  std::string& markers = writer.key("loss_markers");
  markers.push_back('[');
  for (std::size_t index = 0; index < batch.loss_markers.size(); ++index) {
    if (index > 0) {
      markers.push_back(',');
    }
    const LossMarker& marker = batch.loss_markers[index];
    JsonObjectWriter item(markers);
    item.decimal("from_sequence", marker.from_sequence);
    item.decimal("to_sequence", marker.to_sequence);
    item.string("stage", to_string(marker.stage));
    item.string("reason", marker.reason);
    item.finish();
  }
  markers.push_back(']');
  writer.finish();
  return Result<std::string, ProtocolError>::success(std::move(out));
}

[[nodiscard]] Result<std::string, ProtocolError> encode(const AckV1& ack) {
  const bool rejected = ack.status == AckStatus::rejected;
  if (rejected != ack.reason.has_value() || (rejected && ack.durable)) {
    return Result<std::string, ProtocolError>::failure(
        malformed("ack reason must be set exactly for rejected, which is never durable"));
  }
  std::string out;
  JsonObjectWriter writer(out);
  write_message_field(writer, MessageType::ack);
  writer.string("batch_id", ack.batch_id.to_hex());
  writer.string("status", to_string(ack.status));
  writer.boolean("durable", ack.durable);
  writer.optional_decimal("highest_contiguous_sequence", ack.highest_contiguous_sequence);
  if (ack.reason.has_value()) {
    writer.string("reason", to_string(*ack.reason));
  } else {
    writer.null("reason");
  }
  writer.finish();
  return Result<std::string, ProtocolError>::success(std::move(out));
}

[[nodiscard]] Result<std::string, ProtocolError> encode(const HeartbeatV1& heartbeat) {
  std::string out;
  JsonObjectWriter writer(out);
  write_message_field(writer, MessageType::heartbeat);
  writer.decimal("monotonic_ns", heartbeat.monotonic_ns);
  writer.finish();
  return Result<std::string, ProtocolError>::success(std::move(out));
}

[[nodiscard]] Result<std::string, ProtocolError> encode(const ErrorV1& error) {
  if (!is_detail(error.detail)) {
    return Result<std::string, ProtocolError>::failure(
        malformed("error detail must be printable ASCII of at most 256 bytes"));
  }
  std::string out;
  JsonObjectWriter writer(out);
  write_message_field(writer, MessageType::error);
  writer.string("code", to_string(error.code));
  writer.string("detail", error.detail);
  writer.finish();
  return Result<std::string, ProtocolError>::success(std::move(out));
}

// ----- decoders -----

template <typename T>
[[nodiscard]] Result<MessageV1, ProtocolError> finish_message(Fields& fields, T message) {
  fields.finish();
  if (!fields.ok()) {
    return Result<MessageV1, ProtocolError>::failure(fields.error());
  }
  return Result<MessageV1, ProtocolError>::success(MessageV1{std::move(message)});
}

[[nodiscard]] BootId boot_id_of(std::string_view text) {
  return BootId::parse(text).value_or(BootId{});
}

[[nodiscard]] Result<MessageV1, ProtocolError> decode_hello_ack(const Json& object) {
  Fields fields(object, "");
  fields.constant("message", to_string(MessageType::hello_ack));
  HelloAckV1 ack;
  const auto version = parse_version(fields.string("protocol_version", valid_version));
  ack.protocol_version = version.value_or(ProtocolVersion{});
  ack.session_id =
      RandomId::parse(fields.string("session_id", valid_random_id)).value_or(RandomId{});
  if (const Json* limits = fields.member("limits"); limits != nullptr) {
    Fields nested(*limits, "limits");
    ack.limits.max_frame_bytes = static_cast<std::uint32_t>(
        nested.integer("max_frame_bytes", kMinFrameLengthLimit, kMaxFrameLength));
    ack.limits.max_batch_events =
        static_cast<std::uint32_t>(nested.integer("max_batch_events", 1, kMaxBatchEventsCeiling));
    ack.limits.max_batch_bytes = static_cast<std::uint32_t>(
        nested.integer("max_batch_bytes", kMinBatchBytes, kMaxFrameLength));
    ack.limits.heartbeat_interval_ms = static_cast<std::uint32_t>(
        nested.integer("heartbeat_interval_ms", kMinHeartbeatIntervalMs, kMaxHeartbeatIntervalMs));
    nested.finish();
    if (!nested.ok()) {
      fields.fail(nested.error().message);
    } else if (ack.limits.max_batch_bytes >= ack.limits.max_frame_bytes) {
      fields.fail("limits.max_batch_bytes must be below max_frame_bytes");
    }
  }
  ack.highest_contiguous_sequence = fields.nullable_decimal("highest_contiguous_sequence");
  if (fields.ok() && version.has_value() && version->major != kProtocolMajor) {
    return Result<MessageV1, ProtocolError>::failure(
        ProtocolError{ProtocolErrorCode::unsupported_version, "hello_ack names another major"});
  }
  return finish_message(fields, ack);
}

// Checks one event object of a batch and returns its sequence; nullopt after recording a failure.
[[nodiscard]] std::optional<std::uint64_t> event_sequence(Fields& batch_fields, const Json& event,
                                                          const StreamIdentity& stream) {
  if (!event.is_object()) {
    batch_fields.fail("events[] is not an object");
    return std::nullopt;
  }
  const auto sequence = event.find("sequence");
  const auto* text = sequence == event.end() ? nullptr : sequence->get_ptr<const Json::string_t*>();
  const auto value = text == nullptr ? std::nullopt : parse_decimal_u64(*text);
  if (!value.has_value()) {
    batch_fields.fail("events[].sequence is missing or not a canonical decimal string");
    return std::nullopt;
  }
  // When an event names its stream, it must be the batch's stream.
  const auto matches = [&event](std::string_view key, const std::string& expected) {
    const auto found = event.find(key);
    if (found == event.end()) {
      return true;
    }
    const auto* member = found->get_ptr<const Json::string_t*>();
    return member != nullptr && *member == expected;
  };
  if (!matches("collector_id", stream.collector_id) ||
      !matches("boot_id", stream.boot_id.to_string()) ||
      !matches("stream_epoch", to_decimal(stream.stream_epoch))) {
    batch_fields.fail("events[] names another stream");
    return std::nullopt;
  }
  return value;
}

void read_events(Fields& fields, const Json& events, std::uint64_t count, BatchV1& batch) {
  if (!events.is_array() || events.size() != count) {
    fields.fail("events must be an array of count objects");
    return;
  }
  batch.events.reserve(events.size());
  for (const auto& event : events) {
    const auto sequence = event_sequence(fields, event, batch.stream);
    if (!sequence.has_value()) {
      return;
    }
    batch.events.push_back(BatchEvent{*sequence, event.dump()});
  }
}

[[nodiscard]] std::optional<LossMarker> read_loss_marker(Fields& fields, const Json& item) {
  Fields marker(item, "loss_markers[]");
  LossMarker loss;
  loss.from_sequence = marker.decimal("from_sequence");
  loss.to_sequence = marker.decimal("to_sequence");
  const auto stage = index_of(kLossStageNames, marker.string("stage", any_string));
  if (marker.ok() && !stage.has_value()) {
    marker.fail("stage is not valid");
  }
  loss.stage = static_cast<LossStage>(stage.value_or(0));
  loss.reason = marker.string("reason", valid_reason);
  marker.finish();
  if (!marker.ok()) {
    fields.fail(marker.error().message);
    return std::nullopt;
  }
  return loss;
}

void read_loss_markers(Fields& fields, const Json& markers, BatchV1& batch) {
  if (!markers.is_array() || markers.size() > kMaxLossMarkersPerBatch) {
    fields.fail("loss_markers must be an array of at most 1024 objects");
    return;
  }
  for (const auto& item : markers) {
    auto loss = read_loss_marker(fields, item);
    if (!loss.has_value()) {
      return;
    }
    batch.loss_markers.push_back(std::move(*loss));
  }
}

[[nodiscard]] Result<MessageV1, ProtocolError> decode_batch(const Json& object) {
  Fields fields(object, "");
  fields.constant("message", to_string(MessageType::batch));
  BatchV1 batch;
  batch.batch_id = RandomId::parse(fields.string("batch_id", valid_random_id)).value_or(RandomId{});
  batch.stream.collector_id = fields.string("collector_id", valid_identifier);
  batch.stream.boot_id = boot_id_of(fields.string("boot_id", valid_boot_id));
  batch.stream.stream_epoch = fields.decimal("stream_epoch");
  batch.stream.stream_nonce =
      RandomId::parse(fields.string("stream_nonce", valid_random_id)).value_or(RandomId{});
  batch.first_sequence = fields.decimal("first_sequence");
  batch.last_sequence = fields.decimal("last_sequence");
  const auto count = fields.integer("count", 0, kMaxBatchEventsCeiling);
  batch.created_monotonic_ns = fields.decimal("created_monotonic_ns");
  if (const Json* events = fields.member("events"); events != nullptr && fields.ok()) {
    read_events(fields, *events, count, batch);
  }
  if (const Json* markers = fields.member("loss_markers"); markers != nullptr && fields.ok()) {
    read_loss_markers(fields, *markers, batch);
  }
  fields.finish();
  if (!fields.ok()) {
    return Result<MessageV1, ProtocolError>::failure(fields.error());
  }
  if (auto checked = validate_batch(batch); !checked.has_value()) {
    return Result<MessageV1, ProtocolError>::failure(std::move(checked).error());
  }
  return Result<MessageV1, ProtocolError>::success(MessageV1{std::move(batch)});
}

[[nodiscard]] Result<MessageV1, ProtocolError> decode_ack(const Json& object) {
  Fields fields(object, "");
  fields.constant("message", to_string(MessageType::ack));
  AckV1 ack;
  ack.batch_id = RandomId::parse(fields.string("batch_id", valid_random_id)).value_or(RandomId{});
  const auto status = index_of(kAckStatusNames, fields.string("status", any_string));
  if (fields.ok() && !status.has_value()) {
    fields.fail("status is not valid");
  }
  ack.status = static_cast<AckStatus>(status.value_or(0));
  ack.durable = fields.boolean("durable");
  ack.highest_contiguous_sequence = fields.nullable_decimal("highest_contiguous_sequence");
  const auto reason_text = fields.nullable_string("reason", any_string);
  if (reason_text.has_value()) {
    const auto reason = index_of(kAckReasonNames, *reason_text);
    if (!reason.has_value()) {
      fields.fail("reason is not valid");
    } else {
      ack.reason = static_cast<AckReason>(*reason);
    }
  }
  if (fields.ok()) {
    const bool rejected = ack.status == AckStatus::rejected;
    if (rejected != ack.reason.has_value()) {
      fields.fail("reason must be set exactly when status is rejected");
    } else if (rejected && ack.durable) {
      fields.fail("a rejected batch is never durable");
    }
  }
  return finish_message(fields, ack);
}

[[nodiscard]] Result<MessageV1, ProtocolError> decode_heartbeat(const Json& object) {
  Fields fields(object, "");
  fields.constant("message", to_string(MessageType::heartbeat));
  HeartbeatV1 heartbeat;
  heartbeat.monotonic_ns = fields.decimal("monotonic_ns");
  return finish_message(fields, heartbeat);
}

[[nodiscard]] Result<MessageV1, ProtocolError> decode_error(const Json& object) {
  Fields fields(object, "");
  fields.constant("message", to_string(MessageType::error));
  ErrorV1 error;
  const auto code = parse_protocol_error_code(fields.string("code", any_string));
  if (fields.ok() && !code.has_value()) {
    fields.fail("code is not valid");
  }
  error.code = code.value_or(ProtocolErrorCode::internal_error);
  error.detail = fields.string("detail", valid_detail);
  return finish_message(fields, std::move(error));
}

}  // namespace

std::string to_string(ProtocolVersion version) {
  return std::to_string(version.major) + "." + std::to_string(version.minor);
}

std::string RandomId::to_hex() const {
  constexpr std::string_view kHex = "0123456789abcdef";
  std::string text;
  text.reserve(kRandomIdHexChars);
  for (const std::uint8_t byte : bytes) {
    text.push_back(kHex[byte >> 4U]);
    text.push_back(kHex[byte & 0x0FU]);
  }
  return text;
}

std::optional<RandomId> RandomId::parse(std::string_view hex) noexcept {
  if (!is_lower_hex(hex, kRandomIdHexChars)) {
    return std::nullopt;
  }
  const auto nibble = [](char character) {
    return static_cast<std::uint8_t>(character <= '9' ? character - '0' : character - 'a' + 10);
  };
  RandomId id;
  for (std::size_t index = 0; index < id.bytes.size(); ++index) {
    id.bytes[index] =
        static_cast<std::uint8_t>((nibble(hex[2 * index]) << 4U) | nibble(hex[2 * index + 1]));
  }
  return id;
}

Result<RandomId, ProtocolError> RandomId::generate() {
  RandomId id;
  if (RAND_bytes(id.bytes.data(), static_cast<int>(id.bytes.size())) != 1) {
    return Result<RandomId, ProtocolError>::failure(
        ProtocolError{ProtocolErrorCode::internal_error, "RAND_bytes failed"});
  }
  return Result<RandomId, ProtocolError>::success(id);
}

std::string_view to_string(LossStage stage) noexcept {
  const auto index = static_cast<std::size_t>(stage);
  return index < kLossStageNames.size() ? kLossStageNames[index] : std::string_view{"unknown"};
}

std::string_view to_string(AckStatus status) noexcept {
  const auto index = static_cast<std::size_t>(status);
  return index < kAckStatusNames.size() ? kAckStatusNames[index] : std::string_view{"unknown"};
}

std::string_view to_string(AckReason reason) noexcept {
  const auto index = static_cast<std::size_t>(reason);
  return index < kAckReasonNames.size() ? kAckReasonNames[index] : std::string_view{"unknown"};
}

bool is_retryable(AckReason reason) noexcept {
  switch (reason) {
    case AckReason::stream_limit_exceeded:
    case AckReason::range_limit_exceeded:
    case AckReason::storage_unavailable:
      return true;
    case AckReason::invalid_batch:
    case AckReason::collector_mismatch:
    case AckReason::sequence_overlap:
    case AckReason::batch_too_large:
      return false;
  }
  return false;
}

MessageType message_type_of(const MessageV1& message) noexcept {
  static_assert(std::variant_size_v<MessageV1> == 6);
  switch (message.index()) {
    case 0:
      return MessageType::hello;
    case 1:
      return MessageType::hello_ack;
    case 2:
      return MessageType::batch;
    case 3:
      return MessageType::ack;
    case 4:
      return MessageType::heartbeat;
    default:
      return MessageType::error;
  }
}

Result<void, ProtocolError> validate_batch(const BatchV1& batch) {
  const auto invalid = [](std::string message) {
    return Result<void, ProtocolError>::failure(malformed(std::move(message)));
  };
  if (!is_identifier(batch.stream.collector_id)) {
    return invalid("batch collector_id is not valid");
  }
  if (batch.first_sequence == 0 || batch.first_sequence > batch.last_sequence) {
    return invalid("batch range must satisfy 1 <= first_sequence <= last_sequence");
  }
  if (batch.events.size() > kMaxBatchEventsCeiling ||
      batch.loss_markers.size() > kMaxLossMarkersPerBatch) {
    return invalid("batch has too many events or loss markers");
  }
  if (batch.events.empty() && batch.loss_markers.empty()) {
    return invalid("a batch without events needs at least one loss marker");
  }
  std::uint64_t previous = 0;
  for (const auto& event : batch.events) {
    if (event.sequence < batch.first_sequence || event.sequence > batch.last_sequence ||
        (previous != 0 && event.sequence <= previous)) {
      return invalid("event sequences must increase strictly inside the batch range");
    }
    previous = event.sequence;
  }
  std::uint64_t marker_end = 0;
  for (const auto& marker : batch.loss_markers) {
    if (marker.from_sequence > marker.to_sequence || marker.from_sequence < batch.first_sequence ||
        marker.to_sequence > batch.last_sequence ||
        (marker_end != 0 && marker.from_sequence <= marker_end) || !is_reason(marker.reason)) {
      return invalid("loss markers must be ordered, disjoint and inside the batch range");
    }
    marker_end = marker.to_sequence;
    const auto inside = std::lower_bound(
        batch.events.begin(), batch.events.end(), marker.from_sequence,
        [](const BatchEvent& event, std::uint64_t value) { return event.sequence < value; });
    if (inside != batch.events.end() && inside->sequence <= marker.to_sequence) {
      return invalid("a loss marker covers an event that is present");
    }
  }
  return Result<void, ProtocolError>::success();
}

Result<std::string, ProtocolError> encode_payload(const MessageV1& message) {
  return std::visit([](const auto& held) { return encode(held); }, message);
}

Result<std::string, ProtocolError> encode_message(const MessageV1& message,
                                                  std::uint32_t frame_limit) {
  auto payload = encode_payload(message);
  if (!payload.has_value()) {
    return payload;
  }
  return encode_frame(message_type_of(message), payload.value(), frame_limit);
}

Result<ProtocolVersion, ProtocolError> negotiate(ProtocolVersion ours, ProtocolVersion theirs) {
  if (ours.major != theirs.major) {
    return Result<ProtocolVersion, ProtocolError>::failure(
        ProtocolError{ProtocolErrorCode::unsupported_version, "protocol major versions differ"});
  }
  return Result<ProtocolVersion, ProtocolError>::success(
      ProtocolVersion{ours.major, std::min(ours.minor, theirs.minor)});
}

Result<HelloV1, ProtocolError> decode_hello(std::string_view payload) {
  auto parsed = parse_object(payload);
  if (!parsed.has_value()) {
    return Result<HelloV1, ProtocolError>::failure(std::move(parsed).error());
  }
  const Json& object = parsed.value();
  // The version decides how the rest is read, so it is checked first.
  const auto version_field = object.find("protocol_version");
  const auto* version_text =
      version_field == object.end() ? nullptr : version_field->get_ptr<const Json::string_t*>();
  const auto version = version_text == nullptr ? std::nullopt : parse_version(*version_text);
  if (!version.has_value()) {
    return Result<HelloV1, ProtocolError>::failure(
        malformed("protocol_version is missing or not valid"));
  }
  if (version->major != kProtocolMajor) {
    return Result<HelloV1, ProtocolError>::failure(
        ProtocolError{ProtocolErrorCode::unsupported_version, "unsupported protocol major"});
  }
  Fields fields(object, "");
  fields.constant("message", to_string(MessageType::hello));
  HelloV1 hello;
  hello.protocol_version =
      parse_version(fields.string("protocol_version", valid_version)).value_or(ProtocolVersion{});
  hello.collector_id = fields.string("collector_id", valid_identifier);
  hello.config_version = fields.nullable_string("config_version", valid_identifier);
  if (auto digest = fields.nullable_string("binary_digest", valid_digest); digest.has_value()) {
    hello.binary_sha256 = digest->substr(kSha256Prefix.size());
  }
  hello.boot_id = boot_id_of(fields.string("boot_id", valid_boot_id));
  hello.stream_epoch = fields.decimal("stream_epoch");
  hello.stream_nonce =
      RandomId::parse(fields.string("stream_nonce", valid_random_id)).value_or(RandomId{});
  fields.finish();
  if (!fields.ok()) {
    return Result<HelloV1, ProtocolError>::failure(fields.error());
  }
  return Result<HelloV1, ProtocolError>::success(std::move(hello));
}

Result<MessageV1, ProtocolError> decode_frame(const Frame& frame) {
  if (frame.type == MessageType::hello) {
    auto hello = decode_hello(frame.payload);
    if (!hello.has_value()) {
      return Result<MessageV1, ProtocolError>::failure(std::move(hello).error());
    }
    return Result<MessageV1, ProtocolError>::success(MessageV1{std::move(hello).value()});
  }
  auto parsed = parse_object(frame.payload);
  if (!parsed.has_value()) {
    return Result<MessageV1, ProtocolError>::failure(std::move(parsed).error());
  }
  try {
    switch (frame.type) {
      case MessageType::hello_ack:
        return decode_hello_ack(parsed.value());
      case MessageType::batch:
        return decode_batch(parsed.value());
      case MessageType::ack:
        return decode_ack(parsed.value());
      case MessageType::heartbeat:
        return decode_heartbeat(parsed.value());
      case MessageType::error:
        return decode_error(parsed.value());
      case MessageType::hello:
        break;
    }
  } catch (const std::exception&) {
    return Result<MessageV1, ProtocolError>::failure(malformed("payload could not be read"));
  }
  return Result<MessageV1, ProtocolError>::failure(
      ProtocolError{ProtocolErrorCode::unknown_message_type, "unknown message type"});
}

std::optional<RandomId> peek_batch_id(std::string_view payload) {
  auto parsed = parse_object(payload);
  if (!parsed.has_value()) {
    return std::nullopt;
  }
  const Json& object = parsed.value();
  const auto found = object.find("batch_id");
  if (found == object.end()) {
    return std::nullopt;
  }
  const auto* text = found->get_ptr<const Json::string_t*>();
  return text == nullptr ? std::nullopt : RandomId::parse(*text);
}

std::optional<AckReason> check_batch_against_session(const BatchV1& batch,
                                                     std::string_view session_collector_id,
                                                     const ServerLimits& limits,
                                                     std::size_t payload_bytes) noexcept {
  if (batch.stream.collector_id != session_collector_id) {
    return AckReason::collector_mismatch;
  }
  if (batch.events.size() > limits.max_batch_events || payload_bytes > limits.max_batch_bytes) {
    return AckReason::batch_too_large;
  }
  return std::nullopt;
}

}  // namespace agentforge::sensor::transport
