#include "access_frame.hpp"

#include <cstdint>
#include <string>
#include <string_view>

#include <gtest/gtest.h>

namespace agentforge::forensics {
namespace {

[[nodiscard]] ByteView view(const Bytes& bytes) { return {bytes.data(), bytes.size()}; }

TEST(AccessFrameTest, ARequestCarriesItsKindAndItsLength) {
  const std::string document(70'000, 'x');
  const auto frame = encode_request(FrameKind::access, document);

  ASSERT_EQ(frame.size(), kRequestHeaderBytes + document.size());
  EXPECT_EQ(std::string(frame.begin(), frame.begin() + 4), "AFA1");
  const auto header = decode_request_header(view(frame).first(kRequestHeaderBytes));
  ASSERT_TRUE(header);
  EXPECT_EQ(header.value().kind, FrameKind::access);
  EXPECT_EQ(header.value().length, 70'000U);
  EXPECT_EQ(std::string(frame.begin() + kRequestHeaderBytes, frame.end()), document);

  const auto asks_state = encode_request(FrameKind::status, "");
  ASSERT_EQ(asks_state.size(), kRequestHeaderBytes);
  const auto state = decode_request_header(view(asks_state));
  ASSERT_TRUE(state);
  EXPECT_EQ(state.value().kind, FrameKind::status);
  EXPECT_EQ(state.value().length, 0U);
}

TEST(AccessFrameTest, TheLengthIsBigEndian) {
  const auto frame = encode_request(FrameKind::access, std::string(0x0102, 'x'));
  EXPECT_EQ(frame[5], 0x00);
  EXPECT_EQ(frame[6], 0x00);
  EXPECT_EQ(frame[7], 0x01);
  EXPECT_EQ(frame[8], 0x02);

  const auto reply = encode_reply_header(0x01020304);
  ASSERT_EQ(reply.size(), kReplyHeaderBytes);
  EXPECT_EQ(std::string(reply.begin(), reply.begin() + 4), "AFR1");
  EXPECT_EQ(reply[4], 0x01);
  EXPECT_EQ(reply[7], 0x04);
  const auto length = decode_reply_header(view(reply));
  ASSERT_TRUE(length);
  EXPECT_EQ(length.value(), 0x01020304U);
}

TEST(AccessFrameTest, AnythingElseIsNotAHeader) {
  auto frame = encode_request(FrameKind::access, "{}");
  const auto header = view(frame).first(kRequestHeaderBytes);
  EXPECT_FALSE(decode_request_header(header.first(kRequestHeaderBytes - 1)));
  EXPECT_FALSE(decode_request_header(view(frame)));                    // Longer than a header.
  EXPECT_FALSE(decode_reply_header(header.first(kReplyHeaderBytes)));  // A request is no reply.

  for (const std::uint8_t kind : {std::uint8_t{0}, std::uint8_t{3}, std::uint8_t{255}}) {
    frame[4] = kind;
    const auto unknown = decode_request_header(view(frame).first(kRequestHeaderBytes));
    ASSERT_FALSE(unknown);
    EXPECT_EQ(unknown.error().code, VaultErrorCode::invalid_argument);
  }
  frame[4] = 1;
  frame[3] = '2';  // Another version.
  EXPECT_FALSE(decode_request_header(view(frame).first(kRequestHeaderBytes)));

  auto reply = encode_reply_header(5);
  EXPECT_FALSE(decode_reply_header(view(reply).first(kReplyHeaderBytes - 1)));
  EXPECT_FALSE(decode_request_header(view(reply)));
  reply[0] = 'B';
  EXPECT_FALSE(decode_reply_header(view(reply)));
}

}  // namespace
}  // namespace agentforge::forensics
