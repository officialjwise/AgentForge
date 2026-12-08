#include "agentforge/sensor/transport/frame.hpp"

#include <cstdint>
#include <string>
#include <string_view>

#include <gtest/gtest.h>

namespace agentforge::sensor::transport {
namespace {

std::string header(std::uint32_t length, std::uint8_t type) {
  std::string bytes;
  bytes.push_back(static_cast<char>((length >> 24U) & 0xFFU));
  bytes.push_back(static_cast<char>((length >> 16U) & 0xFFU));
  bytes.push_back(static_cast<char>((length >> 8U) & 0xFFU));
  bytes.push_back(static_cast<char>(length & 0xFFU));
  bytes.push_back(static_cast<char>(type));
  return bytes;
}

TEST(Frame, EncodesTheBigEndianPayloadLength) {
  const auto encoded = encode_frame(MessageType::batch, "abc");
  ASSERT_TRUE(encoded.has_value());
  EXPECT_EQ(encoded.value(), header(3, 0x03) + "abc");
  const std::string payload(0x010203, 'p');
  const auto large = encode_frame(MessageType::ack, payload);
  ASSERT_TRUE(large.has_value());
  EXPECT_EQ(large.value().substr(0, 5), header(0x010203, 0x04));
  const auto empty = encode_frame(MessageType::heartbeat, "");
  ASSERT_FALSE(empty.has_value());
  EXPECT_EQ(empty.error().code, ProtocolErrorCode::frame_empty);
}

TEST(Frame, EncodeRejectsPayloadOverTheLimit) {
  const std::string at_limit(kMaxFrameLength, 'a');
  EXPECT_TRUE(encode_frame(MessageType::batch, at_limit).has_value());
  const std::string over(kMaxFrameLength + 1, 'a');
  const auto rejected = encode_frame(MessageType::batch, over);
  ASSERT_FALSE(rejected.has_value());
  EXPECT_EQ(rejected.error().code, ProtocolErrorCode::frame_too_large);
  // A smaller limit applies; a larger one is clamped to the protocol maximum.
  EXPECT_FALSE(encode_frame(MessageType::batch, std::string(101, 'a'), 100).has_value());
  EXPECT_TRUE(encode_frame(MessageType::batch, std::string(100, 'a'), 100).has_value());
  EXPECT_FALSE(encode_frame(MessageType::batch, over, kMaxFrameLength * 2).has_value());
}

TEST(Frame, MessageTypeBytes) {
  for (std::uint8_t value = 1; value <= 6; ++value) {
    const auto type = message_type_from_byte(value);
    ASSERT_TRUE(type.has_value());
    EXPECT_EQ(static_cast<std::uint8_t>(*type), value);
  }
  EXPECT_FALSE(message_type_from_byte(0).has_value());
  EXPECT_FALSE(message_type_from_byte(7).has_value());
  EXPECT_FALSE(message_type_from_byte(0xFF).has_value());
  EXPECT_EQ(to_string(MessageType::hello_ack), "hello_ack");
}

TEST(FrameReader, ReadsAFrameDeliveredOneByteAtATime) {
  const std::string bytes = encode_frame(MessageType::ack, R"({"x":1})").value();
  FrameReader reader;
  EXPECT_TRUE(reader.idle());
  for (std::size_t index = 0; index < bytes.size(); ++index) {
    ASSERT_FALSE(reader.has_frame());
    const auto consumed = reader.feed(std::string_view(bytes).substr(index, 1));
    ASSERT_TRUE(consumed.has_value());
    EXPECT_EQ(consumed.value(), 1U);
    if (index + 1 < bytes.size()) {
      EXPECT_FALSE(reader.idle());
    }
  }
  ASSERT_TRUE(reader.has_frame());
  const Frame frame = reader.take();
  EXPECT_EQ(frame.type, MessageType::ack);
  EXPECT_EQ(frame.payload, R"({"x":1})");
  EXPECT_TRUE(reader.idle());
}

TEST(FrameReader, StopsAtAFrameBoundaryUntilTaken) {
  const std::string first = encode_frame(MessageType::heartbeat, "one").value();
  const std::string second = encode_frame(MessageType::error, "2").value();
  const std::string both = first + second;
  FrameReader reader;
  const auto consumed = reader.feed(both);
  ASSERT_TRUE(consumed.has_value());
  EXPECT_EQ(consumed.value(), first.size());
  ASSERT_TRUE(reader.has_frame());
  // Nothing more is consumed while a frame is held.
  const auto held = reader.feed(std::string_view(both).substr(first.size()));
  ASSERT_TRUE(held.has_value());
  EXPECT_EQ(held.value(), 0U);
  EXPECT_EQ(reader.take().payload, "one");
  const auto rest = reader.feed(std::string_view(both).substr(first.size()));
  ASSERT_TRUE(rest.has_value());
  EXPECT_EQ(rest.value(), second.size());
  ASSERT_TRUE(reader.has_frame());
  const Frame next = reader.take();
  EXPECT_EQ(next.type, MessageType::error);
  EXPECT_EQ(next.payload, "2");
}

TEST(FrameReader, RejectsZeroLengthAndPoisons) {
  FrameReader reader;
  const auto failed = reader.feed(header(0, 0x01));
  ASSERT_FALSE(failed.has_value());
  EXPECT_EQ(failed.error().code, ProtocolErrorCode::frame_empty);
  const auto again = reader.feed(encode_frame(MessageType::ack, "{}").value());
  ASSERT_FALSE(again.has_value());
  EXPECT_EQ(again.error().code, ProtocolErrorCode::frame_empty);
}

TEST(FrameReader, RejectsOversizedLengthBeforeAllocating) {
  FrameReader reader;
  const auto failed = reader.feed(header(kMaxFrameLength + 1, 0x03));
  ASSERT_FALSE(failed.has_value());
  EXPECT_EQ(failed.error().code, ProtocolErrorCode::frame_too_large);
  FrameReader huge;
  const auto max = huge.feed(header(0xFFFFFFFFU, 0x03));
  ASSERT_FALSE(max.has_value());
  EXPECT_EQ(max.error().code, ProtocolErrorCode::frame_too_large);
}

TEST(FrameReader, AcceptsExactlyTheLimit) {
  FrameReader reader(kMinFrameLengthLimit);
  EXPECT_EQ(reader.limit(), kMinFrameLengthLimit);
  const std::string payload(kMinFrameLengthLimit, 'p');
  const auto consumed = reader.feed(header(kMinFrameLengthLimit, 0x03) + payload);
  ASSERT_TRUE(consumed.has_value());
  ASSERT_TRUE(reader.has_frame());
  EXPECT_EQ(reader.take().payload.size(), payload.size());
  const auto over = reader.feed(header(kMinFrameLengthLimit + 1, 0x03));
  ASSERT_FALSE(over.has_value());
  EXPECT_EQ(over.error().code, ProtocolErrorCode::frame_too_large);
}

TEST(FrameReader, ClampsTheLimit) {
  EXPECT_EQ(FrameReader(1).limit(), kMinFrameLengthLimit);
  EXPECT_EQ(FrameReader(kMaxFrameLength * 4).limit(), kMaxFrameLength);
}

TEST(FrameReader, RejectsUnknownTypeByte) {
  FrameReader reader;
  const auto failed = reader.feed(header(2, 0x07));
  ASSERT_FALSE(failed.has_value());
  EXPECT_EQ(failed.error().code, ProtocolErrorCode::unknown_message_type);
  EXPECT_FALSE(reader.feed(header(2, 0x01)).has_value());
}

TEST(FrameReader, EmptyInputConsumesNothing) {
  FrameReader reader;
  const auto consumed = reader.feed(std::string_view{});
  ASSERT_TRUE(consumed.has_value());
  EXPECT_EQ(consumed.value(), 0U);
  EXPECT_TRUE(reader.idle());
}

}  // namespace
}  // namespace agentforge::sensor::transport
