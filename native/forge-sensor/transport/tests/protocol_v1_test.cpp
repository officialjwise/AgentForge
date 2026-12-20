#include "agentforge/sensor/transport/protocol_v1.hpp"

#include <set>
#include <string>
#include <utility>
#include <variant>

#include <gtest/gtest.h>

#include "test_support.hpp"

namespace agentforge::sensor::transport {
namespace {

using test::boot;
using test::event;
using test::id_of;
using test::kBootText;
using test::kNonceText;
using test::stream;

const std::string kBatchId = "000102030405060708090a0b0c0d0e0f";

HelloV1 hello() {
  HelloV1 message;
  message.collector_id = "collector-01";
  message.config_version = "cfg-7";
  message.binary_sha256 = std::string(64, 'a');
  message.boot_id = boot();
  message.stream_epoch = 3;
  message.stream_nonce = test::nonce();
  return message;
}

BatchV1 batch() {
  BatchV1 message;
  message.batch_id = id_of(0);
  message.stream = stream(1);
  message.first_sequence = 1;
  message.last_sequence = 6;
  message.created_monotonic_ns = 18446744073709551615ULL;
  message.events = {event(1), event(2), event(6)};
  message.loss_markers = {LossMarker{3, 5, LossStage::pipeline, "queue_full"}};
  return message;
}

Result<MessageV1, ProtocolError> decode(MessageType type, std::string payload) {
  return decode_frame(Frame{type, std::move(payload)});
}

ProtocolErrorCode error_of(MessageType type, std::string payload) {
  const auto decoded = decode(type, std::move(payload));
  EXPECT_FALSE(decoded.has_value());
  return decoded.has_value() ? ProtocolErrorCode::internal_error : decoded.error().code;
}

template <typename T>
T round_trip(const T& message) {
  const auto bytes = encode_message(MessageV1{message});
  EXPECT_TRUE(bytes.has_value());
  FrameReader reader;
  const auto consumed = reader.feed(bytes.value());
  EXPECT_TRUE(consumed.has_value());
  EXPECT_TRUE(reader.has_frame());
  const auto decoded = decode_frame(reader.take());
  EXPECT_TRUE(decoded.has_value()) << (decoded.has_value() ? "" : decoded.error().message);
  return std::get<T>(decoded.value());
}

std::string hello_json(const std::string& version = "1.0") {
  return R"({"message":"hello","protocol_version":")" + version +
         R"(","collector_id":"collector-01","config_version":null,"binary_digest":null,"boot_id":")" +
         kBootText + R"(","stream_epoch":"1","stream_nonce":")" + kNonceText + R"("})";
}

std::string ack_json(const std::string& status, const std::string& durable,
                     const std::string& reason) {
  return R"({"message":"ack","batch_id":")" + kBatchId + R"(","status":")" + status +
         R"(","durable":)" + durable + R"(,"highest_contiguous_sequence":"5","reason":)" + reason +
         "}";
}

TEST(ProtocolV1, HelloRoundTripAndWireShape) {
  const HelloV1 message = hello();
  EXPECT_EQ(round_trip(message), message);
  const auto payload = encode_payload(MessageV1{message});
  ASSERT_TRUE(payload.has_value());
  EXPECT_EQ(
      payload.value(),
      std::string(R"({"message":"hello","protocol_version":"1.0","collector_id":"collector-01",)") +
          R"("config_version":"cfg-7","binary_digest":"sha256:)" + std::string(64, 'a') +
          R"(","boot_id":")" + kBootText + R"(","stream_epoch":"3","stream_nonce":")" + kNonceText +
          R"("})");
  HelloV1 minimal = hello();
  minimal.config_version.reset();
  minimal.binary_sha256.reset();
  EXPECT_EQ(round_trip(minimal), minimal);
}

TEST(ProtocolV1, NoMessageCarriesATenant) {
  const auto payload =
      encode_payload(MessageV1{hello()}).value() + encode_payload(MessageV1{batch()}).value();
  EXPECT_EQ(payload.find("tenant"), std::string::npos);
  std::string with_tenant = hello_json();
  with_tenant.insert(1, R"("tenant_id":"t-1",)");
  EXPECT_EQ(error_of(MessageType::hello, with_tenant), ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, HelloAckRoundTrip) {
  HelloAckV1 message;
  message.session_id = id_of(9);
  message.highest_contiguous_sequence = 42;
  EXPECT_EQ(round_trip(message), message);
  message.highest_contiguous_sequence.reset();
  message.limits = ServerLimits{kMinFrameLengthLimit, 1, kMinBatchBytes, kMinHeartbeatIntervalMs};
  EXPECT_EQ(round_trip(message), message);
}

TEST(ProtocolV1, HelloAckRejectsInconsistentLimits) {
  HelloAckV1 message;
  message.limits.max_batch_bytes = message.limits.max_frame_bytes;
  EXPECT_FALSE(encode_payload(MessageV1{message}).has_value());
  const std::string payload =
      R"({"message":"hello_ack","protocol_version":"1.0","session_id":")" + kBatchId +
      R"(","limits":{"max_frame_bytes":16384,"max_batch_events":1,"max_batch_bytes":16384,)"
      R"("heartbeat_interval_ms":1000},"highest_contiguous_sequence":null})";
  EXPECT_EQ(error_of(MessageType::hello_ack, payload), ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, BatchRoundTripKeepsEventsVerbatim) {
  const BatchV1 message = batch();
  EXPECT_EQ(round_trip(message), message);
  BatchV1 only_loss;
  only_loss.batch_id = id_of(1);
  only_loss.stream = stream(1);
  only_loss.first_sequence = 7;
  only_loss.last_sequence = 9;
  only_loss.loss_markers = {LossMarker{7, 9, LossStage::spool, "spool_budget"}};
  EXPECT_EQ(round_trip(only_loss), only_loss);
}

TEST(ProtocolV1, AckRoundTripAndReasonRules) {
  AckV1 message;
  message.batch_id = id_of(2);
  message.durable = true;
  message.highest_contiguous_sequence = 10;
  EXPECT_EQ(round_trip(message), message);
  message.status = AckStatus::duplicate;
  EXPECT_EQ(round_trip(message), message);
  message.status = AckStatus::rejected;
  message.durable = false;
  message.reason = AckReason::sequence_overlap;
  EXPECT_EQ(round_trip(message), message);
  message.durable = true;
  EXPECT_FALSE(encode_payload(MessageV1{message}).has_value());
  message.durable = false;
  message.reason.reset();
  EXPECT_FALSE(encode_payload(MessageV1{message}).has_value());

  EXPECT_TRUE(decode(MessageType::ack, ack_json("accepted", "true", "null")).has_value());
  EXPECT_EQ(error_of(MessageType::ack, ack_json("accepted", "true", R"("invalid_batch")")),
            ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::ack, ack_json("rejected", "false", "null")),
            ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::ack, ack_json("rejected", "true", R"("invalid_batch")")),
            ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::ack, ack_json("rejected", "false", R"("no_such_reason")")),
            ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::ack, ack_json("maybe", "false", "null")),
            ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::ack, ack_json("accepted", R"("true")", "null")),
            ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, HeartbeatAndErrorRoundTrip) {
  EXPECT_EQ(round_trip(HeartbeatV1{123456789}), HeartbeatV1{123456789});
  const ErrorV1 error{ProtocolErrorCode::heartbeat_timeout, "no heartbeat for 30000 ms"};
  EXPECT_EQ(round_trip(error), error);
  EXPECT_FALSE(encode_payload(MessageV1{ErrorV1{ProtocolErrorCode::internal_error,
                                                std::string(kMaxErrorDetailBytes + 1, 'a')}})
                   .has_value());
  EXPECT_FALSE(encode_payload(MessageV1{ErrorV1{ProtocolErrorCode::internal_error, "line\nbreak"}})
                   .has_value());
  EXPECT_EQ(error_of(MessageType::error, R"({"message":"error","code":"no_such","detail":""})"),
            ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, EveryErrorCodeHasAName) {
  std::set<std::string_view> names;
  for (std::size_t index = 0; index < kProtocolErrorCodeNames.size(); ++index) {
    const auto code = static_cast<ProtocolErrorCode>(index);
    EXPECT_EQ(parse_protocol_error_code(to_string(code)), code);
    names.insert(to_string(code));
  }
  EXPECT_EQ(names.size(), kProtocolErrorCodeNames.size());
  EXPECT_FALSE(parse_protocol_error_code("tenant_mismatch").has_value());
}

TEST(ProtocolV1, RetryableReasons) {
  EXPECT_TRUE(is_retryable(AckReason::stream_limit_exceeded));
  EXPECT_TRUE(is_retryable(AckReason::range_limit_exceeded));
  EXPECT_TRUE(is_retryable(AckReason::storage_unavailable));
  EXPECT_FALSE(is_retryable(AckReason::invalid_batch));
  EXPECT_FALSE(is_retryable(AckReason::collector_mismatch));
  EXPECT_FALSE(is_retryable(AckReason::sequence_overlap));
  EXPECT_FALSE(is_retryable(AckReason::batch_too_large));
}

TEST(ProtocolV1, RejectsUnknownFieldsDuplicateKeysAndWrongTypes) {
  EXPECT_TRUE(decode(MessageType::hello, hello_json()).has_value());
  std::string unknown = hello_json();
  unknown.insert(unknown.size() - 1, R"(,"extra":1)");
  EXPECT_EQ(error_of(MessageType::hello, unknown), ProtocolErrorCode::malformed_message);
  std::string duplicate = hello_json();
  duplicate.insert(duplicate.size() - 1, R"(,"stream_epoch":"2")");
  EXPECT_EQ(error_of(MessageType::hello, duplicate), ProtocolErrorCode::malformed_message);
  // DC-SEN-034: stream_nonce is required and is 32 lowercase hexadecimal characters.
  std::string no_nonce = hello_json();
  no_nonce.erase(no_nonce.find(R"(,"stream_nonce")"),
                 std::string(R"(,"stream_nonce":"")").size() + 32);
  EXPECT_EQ(no_nonce.back(), '}');
  EXPECT_EQ(error_of(MessageType::hello, no_nonce), ProtocolErrorCode::malformed_message);
  for (const std::string bad :
       {"A0A1A2A3A4A5A6A7A8A9AAABACADAEAF", "a0a1", "", "a0a1a2a3a4a5a6a7a8a9aaabacadaeag"}) {
    std::string payload = hello_json();
    payload.replace(payload.find(kNonceText), 32, bad);
    EXPECT_EQ(error_of(MessageType::hello, payload), ProtocolErrorCode::malformed_message) << bad;
  }
  const std::string missing = R"({"message":"heartbeat"})";
  EXPECT_EQ(error_of(MessageType::heartbeat, missing), ProtocolErrorCode::malformed_message);
  // 64-bit values are canonical decimal strings: numbers, leading zeros, signs and overflow fail.
  for (const char* value : {"1", R"("01")", R"("-1")", R"("+1")", R"("1.0")", R"("")",
                            R"("18446744073709551616")", "null"}) {
    const std::string payload =
        std::string(R"({"message":"heartbeat","monotonic_ns":)") + value + "}";
    EXPECT_EQ(error_of(MessageType::heartbeat, payload), ProtocolErrorCode::malformed_message)
        << value;
  }
  EXPECT_TRUE(decode(MessageType::heartbeat,
                     R"({"message":"heartbeat","monotonic_ns":"18446744073709551615"})")
                  .has_value());
  EXPECT_EQ(error_of(MessageType::heartbeat, "[]"), ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::heartbeat, "{"), ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::heartbeat, ""), ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, RejectsIntegersThatAreFloatsOrNegative) {
  const auto limits = [](const std::string& events) {
    return R"({"message":"hello_ack","protocol_version":"1.0","session_id":")" + kBatchId +
           R"(","limits":{"max_frame_bytes":1048576,"max_batch_events":)" + events +
           R"(,"max_batch_bytes":524288,"heartbeat_interval_ms":10000},)"
           R"("highest_contiguous_sequence":null})";
  };
  EXPECT_TRUE(decode(MessageType::hello_ack, limits("1000")).has_value());
  for (const char* value : {"1000.0", "1e3", "-1", R"("1000")", "0", "100001", "true"}) {
    EXPECT_EQ(error_of(MessageType::hello_ack, limits(value)), ProtocolErrorCode::malformed_message)
        << value;
  }
}

TEST(ProtocolV1, RejectsAPayloadUnderTheWrongFrameType) {
  const std::string heartbeat = encode_payload(MessageV1{HeartbeatV1{1}}).value();
  EXPECT_EQ(error_of(MessageType::error, heartbeat), ProtocolErrorCode::malformed_message);
  EXPECT_EQ(error_of(MessageType::hello, heartbeat), ProtocolErrorCode::malformed_message);
  const std::string hello_payload = hello_json();
  EXPECT_EQ(error_of(MessageType::heartbeat, hello_payload), ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, VersionNegotiation) {
  EXPECT_EQ(negotiate({1, 0}, {1, 3}).value(), (ProtocolVersion{1, 0}));
  EXPECT_EQ(negotiate({1, 4}, {1, 2}).value(), (ProtocolVersion{1, 2}));
  const auto other_major = negotiate({1, 0}, {2, 0});
  ASSERT_FALSE(other_major.has_value());
  EXPECT_EQ(other_major.error().code, ProtocolErrorCode::unsupported_version);
  // A later minor's HELLO carries only 1.0 fields and is accepted.
  const auto later_minor = decode(MessageType::hello, hello_json("1.7"));
  ASSERT_TRUE(later_minor.has_value());
  EXPECT_EQ(std::get<HelloV1>(later_minor.value()).protocol_version, (ProtocolVersion{1, 7}));
  // An unknown major is rejected before the rest of the HELLO is read.
  EXPECT_EQ(error_of(MessageType::hello, R"({"protocol_version":"2.0","future_field":true})"),
            ProtocolErrorCode::unsupported_version);
  for (const char* bad : {"1", "1.", ".0", "01.0", "1.00", "0.1", "1.0.0", "v1.0"}) {
    EXPECT_EQ(error_of(MessageType::hello, hello_json(bad)), ProtocolErrorCode::malformed_message)
        << bad;
  }
}

TEST(ProtocolV1, HelloFieldPatterns) {
  HelloV1 message = hello();
  message.collector_id = "has space";
  EXPECT_FALSE(encode_payload(MessageV1{message}).has_value());
  message = hello();
  message.collector_id = std::string(129, 'a');
  EXPECT_FALSE(encode_payload(MessageV1{message}).has_value());
  message = hello();
  message.binary_sha256 = std::string(64, 'A');
  EXPECT_FALSE(encode_payload(MessageV1{message}).has_value());
  std::string bad_boot = hello_json();
  bad_boot.replace(bad_boot.find(kBootText), 36, "0F1E2D3C-4B5A-4968-8776-655443322110");
  EXPECT_EQ(error_of(MessageType::hello, bad_boot), ProtocolErrorCode::malformed_message);
  std::string bad_digest = hello_json();
  bad_digest.replace(bad_digest.find(R"("binary_digest":null)"), 20,
                     R"("binary_digest":"md5:abc")");
  EXPECT_EQ(error_of(MessageType::hello, bad_digest), ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, BatchRules) {
  const auto invalid = [](const BatchV1& message) {
    return !validate_batch(message).has_value() && !encode_payload(MessageV1{message}).has_value();
  };
  EXPECT_TRUE(validate_batch(batch()).has_value());
  BatchV1 message = batch();
  message.first_sequence = 0;
  EXPECT_TRUE(invalid(message));
  message = batch();
  message.last_sequence = 5;  // event 6 outside
  EXPECT_TRUE(invalid(message));
  message = batch();
  message.events = {event(2), event(1)};
  message.loss_markers.clear();
  EXPECT_TRUE(invalid(message));
  message = batch();
  message.events = {event(1), event(1)};
  message.loss_markers.clear();
  EXPECT_TRUE(invalid(message));
  message = batch();
  message.loss_markers = {LossMarker{2, 3, LossStage::pipeline, "queue_full"}};  // covers event 2
  EXPECT_TRUE(invalid(message));
  message = batch();
  message.loss_markers = {LossMarker{4, 5, LossStage::pipeline, "a"},
                          LossMarker{3, 3, LossStage::pipeline, "b"}};
  EXPECT_TRUE(invalid(message));
  message = batch();
  message.loss_markers = {LossMarker{3, 5, LossStage::pipeline, "Queue"}};
  EXPECT_TRUE(invalid(message));
  message = batch();
  message.events.clear();
  message.loss_markers.clear();
  EXPECT_TRUE(invalid(message));
  // Numbers covered by neither events nor markers are allowed (lost without a marker).
  message = batch();
  message.loss_markers.clear();
  EXPECT_TRUE(validate_batch(message).has_value());
}

TEST(ProtocolV1, DecodeBatchChecksEventsAndCount) {
  const std::string valid = encode_payload(MessageV1{batch()}).value();
  ASSERT_TRUE(decode(MessageType::batch, valid).has_value());
  std::string wrong_count = valid;
  wrong_count.replace(wrong_count.find(R"("count":3)"), 9, R"("count":2)");
  EXPECT_EQ(error_of(MessageType::batch, wrong_count), ProtocolErrorCode::malformed_message);
  std::string numeric_sequence = valid;
  numeric_sequence.replace(numeric_sequence.find(R"({"sequence":"1")"), 15, R"({"sequence":1)");
  EXPECT_EQ(error_of(MessageType::batch, numeric_sequence), ProtocolErrorCode::malformed_message);
  std::string duplicate_in_event = valid;
  duplicate_in_event.replace(duplicate_in_event.find(R"("pad":"")"), 8, R"("pad":"","pad":"")");
  EXPECT_EQ(error_of(MessageType::batch, duplicate_in_event), ProtocolErrorCode::malformed_message);

  BatchV1 other_stream = batch();
  other_stream.events[0].json = R"({"sequence":"1","collector_id":"someone-else"})";
  EXPECT_EQ(error_of(MessageType::batch, encode_payload(MessageV1{other_stream}).value()),
            ProtocolErrorCode::malformed_message);
  BatchV1 same_stream = batch();
  same_stream.events[0].json =
      std::string(R"({"sequence":"1","collector_id":"collector-01","boot_id":")") + kBootText +
      R"(","stream_epoch":"1"})";
  EXPECT_TRUE(
      decode(MessageType::batch, encode_payload(MessageV1{same_stream}).value()).has_value());

  std::string bad_stage = valid;
  bad_stage.replace(bad_stage.find(R"("stage":"pipeline")"), 18, R"("stage":"kernel")");
  EXPECT_EQ(error_of(MessageType::batch, bad_stage), ProtocolErrorCode::malformed_message);
}

TEST(ProtocolV1, PeekBatchIdOfARejectedBatch) {
  std::string wrong_count = encode_payload(MessageV1{batch()}).value();
  wrong_count.replace(wrong_count.find(R"("count":3)"), 9, R"("count":2)");
  ASSERT_FALSE(decode(MessageType::batch, wrong_count).has_value());
  EXPECT_EQ(peek_batch_id(wrong_count), id_of(0));
  EXPECT_FALSE(peek_batch_id(R"({"batch_id":"XYZ"})").has_value());
  EXPECT_FALSE(peek_batch_id(R"({"batch_id":1})").has_value());
  EXPECT_FALSE(peek_batch_id(R"({"other":1})").has_value());
  EXPECT_FALSE(peek_batch_id("not json").has_value());
  EXPECT_FALSE(peek_batch_id(R"({"batch_id":")" + kBatchId + R"(","batch_id":"x"})").has_value());
}

TEST(ProtocolV1, SessionChecks) {
  const BatchV1 message = batch();
  const ServerLimits limits;
  EXPECT_FALSE(check_batch_against_session(message, "collector-01", limits, 100).has_value());
  EXPECT_EQ(check_batch_against_session(message, "collector-02", limits, 100),
            AckReason::collector_mismatch);
  EXPECT_EQ(
      check_batch_against_session(message, "collector-01", limits, limits.max_batch_bytes + 1),
      AckReason::batch_too_large);
  ServerLimits small;
  small.max_batch_events = 2;
  EXPECT_EQ(check_batch_against_session(message, "collector-01", small, 100),
            AckReason::batch_too_large);
}

TEST(ProtocolV1, RandomIdsAreHexAndDistinct) {
  const auto first = RandomId::generate();
  const auto second = RandomId::generate();
  ASSERT_TRUE(first.has_value());
  ASSERT_TRUE(second.has_value());
  EXPECT_NE(first.value(), second.value());
  const std::string hex = first.value().to_hex();
  EXPECT_EQ(hex.size(), 32U);
  EXPECT_EQ(RandomId::parse(hex), first.value());
  EXPECT_FALSE(RandomId::parse("000102030405060708090A0B0C0D0E0F").has_value());
  EXPECT_FALSE(RandomId::parse("00").has_value());
  EXPECT_EQ(id_of(0).to_hex(), kBatchId);
}

TEST(ProtocolV1, EncodeMessageRespectsTheFrameLimit) {
  BatchV1 big = batch();
  big.events = {event(1, kMinFrameLengthLimit)};
  big.loss_markers.clear();
  const auto framed = encode_message(MessageV1{big}, kMinFrameLengthLimit);
  ASSERT_FALSE(framed.has_value());
  EXPECT_EQ(framed.error().code, ProtocolErrorCode::frame_too_large);
}

}  // namespace
}  // namespace agentforge::sensor::transport
