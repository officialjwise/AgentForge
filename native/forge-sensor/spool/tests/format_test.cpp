#include "agentforge/sensor/spool/format.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <set>
#include <span>
#include <string>

#include <gtest/gtest.h>

#include "spool_test_support.hpp"

namespace agentforge::sensor::spool {
namespace {

using testing::boot;
using testing::record_id;

std::array<std::uint8_t, kKeyBytes> fixed_key(std::uint8_t value) {
  std::array<std::uint8_t, kKeyBytes> bytes{};
  bytes.fill(value);
  return bytes;
}

SegmentHeader header(bool encrypted, const SpoolKey& key) {
  SegmentHeader header;
  header.encrypted = encrypted;
  header.segment_id = 7;
  header.stream_epoch = 3;
  header.key_id = encrypted ? key.key_id() : std::array<std::uint8_t, kKeyIdBytes>{};
  if (encrypted) {
    for (std::size_t index = 0; index < header.salt.size(); ++index) {
      header.salt[index] = static_cast<std::uint8_t>(0xA0U + index);
    }
  }
  header.collector_id = "collector-a";
  return header;
}

RecordMeta batch_meta() {
  RecordMeta meta;
  meta.kind = RecordKind::batch;
  meta.id = record_id(42);
  meta.boot_id = boot(0x22);
  meta.stream_epoch = 3;
  meta.first_sequence = 100;
  meta.last_sequence = 109;
  meta.event_count = 10;
  meta.created_monotonic_ns = 123456789;
  return meta;
}

TEST(SpoolFormat, HeaderRoundTrips) {
  const SpoolKey key(fixed_key(1));
  for (const bool encrypted : {true, false}) {
    const auto original = header(encrypted, key);
    const Bytes bytes = encode_segment_header(original);
    ASSERT_EQ(bytes.size(), kSegmentHeaderFixedBytes + original.collector_id.size());
    auto parsed = parse_segment_header(bytes);
    ASSERT_TRUE(parsed);
    EXPECT_EQ(parsed.value().header, original);
    EXPECT_EQ(parsed.value().length, bytes.size());
  }
}

TEST(SpoolFormat, HeaderRejectsDamage) {
  const SpoolKey key(fixed_key(1));
  const Bytes good = encode_segment_header(header(true, key));
  for (std::size_t size = 0; size < good.size(); ++size) {
    auto parsed = parse_segment_header(std::span<const std::uint8_t>(good).first(size));
    ASSERT_FALSE(parsed) << size;
    EXPECT_EQ(parsed.error(), HeaderParseError::truncated);
  }
  Bytes bad_magic = good;
  bad_magic[0] ^= 0x01U;
  EXPECT_EQ(parse_segment_header(bad_magic).error(), HeaderParseError::bad_magic);

  Bytes newer = good;
  newer[8] = 0x00;
  newer[9] = 0x03;
  EXPECT_EQ(parse_segment_header(newer).error(), HeaderParseError::newer_major);

  // Segment format 1.0 (no stream nonce, DC-SEN-034) is recognized as such, not as damage.
  Bytes older = good;
  older[9] = 0x01;
  EXPECT_EQ(parse_segment_header(older).error(), HeaderParseError::older_major);

  Bytes zero = good;
  zero[9] = 0x00;
  EXPECT_EQ(parse_segment_header(zero).error(), HeaderParseError::bad_flags);

  Bytes flags = good;
  flags[13] |= 0x02U;
  EXPECT_EQ(parse_segment_header(flags).error(), HeaderParseError::bad_flags);

  Bytes collector = good;
  collector[kSegmentHeaderFixedBytes] = ' ';
  EXPECT_EQ(parse_segment_header(collector).error(), HeaderParseError::bad_collector_id);

  Bytes empty_collector = good;
  empty_collector[kSegmentHeaderFixedBytes - 2] = 0;
  empty_collector[kSegmentHeaderFixedBytes - 1] = 0;
  EXPECT_EQ(parse_segment_header(empty_collector).error(), HeaderParseError::bad_collector_id);
}

// A rolled-back state directory can make the spool reuse a segment ID and record index under the
// same spool key. The segment salt must then change the keystream, not only the tag: with the
// spool key used directly, these two ciphertexts were identical.
TEST(SpoolFormat, SegmentSaltChangesTheKeystream) {
  const SpoolKey key(fixed_key(1));
  const auto first = header(true, key);
  auto second = first;
  second.salt[0] ^= 0x01U;
  const auto meta = batch_meta();
  const Bytes payload(64, 0x5A);
  auto sealed_first = seal_record(encode_segment_header(first), first, &key, 3, meta, payload);
  auto sealed_second = seal_record(encode_segment_header(second), second, &key, 3, meta, payload);
  ASSERT_TRUE(sealed_first);
  ASSERT_TRUE(sealed_second);
  ASSERT_EQ(sealed_first.value().size(), sealed_second.value().size());
  const auto body_bytes = static_cast<std::ptrdiff_t>(kRecordBodyFixedBytes + payload.size());
  const auto body_first = std::span<const std::uint8_t>(sealed_first.value())
                              .subspan(kRecordPrefixBytes, static_cast<std::size_t>(body_bytes));
  const auto body_second = std::span<const std::uint8_t>(sealed_second.value())
                               .subspan(kRecordPrefixBytes, static_cast<std::size_t>(body_bytes));
  std::size_t equal = 0;
  for (std::size_t index = 0; index < body_first.size(); ++index) {
    equal += body_first[index] == body_second[index] ? 1U : 0U;
  }
  // Independent keystreams agree on about 1 byte in 256.
  EXPECT_LT(equal, body_first.size() / 8) << "the keystream did not depend on the salt";

  // Each record still opens only under its own header.
  const auto frame = next_record_frame(sealed_second.value(), kMaxRecordPayloadBytes, true);
  ASSERT_EQ(frame.status, FrameStatus::complete);
  EXPECT_TRUE(open_record(encode_segment_header(second), second, &key, frame));
  EXPECT_FALSE(open_record(encode_segment_header(first), first, &key, frame));
}

TEST(SpoolFormat, RandomSegmentSaltsDiffer) {
  std::set<std::array<std::uint8_t, kSegmentSaltBytes>> seen;
  for (int round = 0; round < 64; ++round) {
    auto salt = random_segment_salt();
    ASSERT_TRUE(salt);
    EXPECT_TRUE(seen.insert(salt.value()).second);
  }
}

TEST(SpoolFormat, NonceIsSegmentThenIndexBigEndian) {
  const auto nonce = record_nonce(0x01020304U, 0x05060708090A0B0CULL);
  const std::array<std::uint8_t, kNonceBytes> expected{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12};
  EXPECT_EQ(nonce, expected);
}

TEST(SpoolFormat, KeyIdIsStableAndDistinct) {
  const SpoolKey one(fixed_key(1));
  const SpoolKey same(fixed_key(1));
  const SpoolKey two(fixed_key(2));
  EXPECT_EQ(one.key_id(), same.key_id());
  EXPECT_NE(one.key_id(), two.key_id());
  auto first = SpoolKey::generate();
  auto second = SpoolKey::generate();
  ASSERT_TRUE(first && second);
  EXPECT_NE(first.value(), second.value());
}

TEST(SpoolFormat, SealAndOpenRoundTrip) {
  const SpoolKey key(fixed_key(9));
  const Bytes payload{1, 2, 3, 4, 5};
  for (const bool encrypted : {true, false}) {
    const auto segment = header(encrypted, key);
    const Bytes header_bytes = encode_segment_header(segment);
    auto sealed = seal_record(header_bytes, segment, &key, 5, batch_meta(), payload);
    ASSERT_TRUE(sealed);
    EXPECT_EQ(sealed.value().size(), record_frame_bytes(payload.size(), encrypted));
    const auto frame = next_record_frame(sealed.value(), 1024, encrypted);
    ASSERT_EQ(frame.status, FrameStatus::complete);
    EXPECT_EQ(frame.record_index, 5U);
    auto opened = open_record(header_bytes, segment, &key, frame);
    ASSERT_TRUE(opened);
    EXPECT_EQ(opened.value().meta, batch_meta());
    EXPECT_EQ(opened.value().payload, payload);
  }
}

TEST(SpoolFormat, EncryptedPayloadIsNotStoredInClear) {
  const SpoolKey key(fixed_key(9));
  const Bytes payload(64, 0xAB);
  const auto segment = header(true, key);
  const Bytes header_bytes = encode_segment_header(segment);
  auto sealed = seal_record(header_bytes, segment, &key, 0, batch_meta(), payload);
  ASSERT_TRUE(sealed);
  std::size_t run = 0;
  std::size_t longest = 0;
  for (const auto byte : sealed.value()) {
    run = byte == 0xAB ? run + 1 : 0;
    longest = std::max(longest, run);
  }
  EXPECT_LT(longest, 8U);
}

TEST(SpoolFormat, LossMarkerRoundTrips) {
  const SpoolKey key(fixed_key(9));
  RecordMeta meta;
  meta.kind = RecordKind::loss_marker;
  meta.id = record_id(7);
  meta.first_sequence = 10;
  meta.last_sequence = 50;
  meta.event_count = 41;
  meta.dropped_batches = 3;
  meta.reason = LossReason::spool_budget;
  const auto segment = header(true, key);
  const Bytes header_bytes = encode_segment_header(segment);
  auto sealed = seal_record(header_bytes, segment, &key, 0, meta, {});
  ASSERT_TRUE(sealed);
  auto opened =
      open_record(header_bytes, segment, &key, next_record_frame(sealed.value(), 1024, true));
  ASSERT_TRUE(opened);
  EXPECT_EQ(opened.value().meta, meta);
  EXPECT_EQ(to_string(opened.value().meta.kind), "loss_marker");
  EXPECT_EQ(to_string(opened.value().meta.reason), "spool_budget");
}

// Every single-bit change of a sealed frame, or of the segment header it is bound to, is detected.
TEST(SpoolFormat, EveryBitFlipIsDetected) {
  const SpoolKey key(fixed_key(5));
  const Bytes payload{9, 8, 7, 6, 5, 4, 3, 2, 1};
  for (const bool encrypted : {true, false}) {
    const auto segment = header(encrypted, key);
    const Bytes header_bytes = encode_segment_header(segment);
    auto sealed = seal_record(header_bytes, segment, &key, 3, batch_meta(), payload);
    ASSERT_TRUE(sealed);
    for (std::size_t bit = 0; bit < sealed.value().size() * 8; ++bit) {
      Bytes damaged = sealed.value();
      damaged[bit / 8] ^= static_cast<std::uint8_t>(1U << (bit % 8));
      const auto frame = next_record_frame(damaged, 1024, encrypted);
      if (frame.status != FrameStatus::complete) {
        continue;  // a changed length is caught as torn or corrupt
      }
      EXPECT_FALSE(open_record(header_bytes, segment, &key, frame)) << encrypted << " " << bit;
    }
    const auto frame = next_record_frame(sealed.value(), 1024, encrypted);
    for (std::size_t bit = 0; bit < header_bytes.size() * 8; ++bit) {
      Bytes damaged = header_bytes;
      damaged[bit / 8] ^= static_cast<std::uint8_t>(1U << (bit % 8));
      // The parsed header is kept: only the bytes bound as associated data change.
      EXPECT_FALSE(open_record(damaged, segment, &key, frame)) << encrypted << " " << bit;
    }
  }
}

TEST(SpoolFormat, WrongKeyOrMissingKeyFails) {
  const SpoolKey key(fixed_key(5));
  const SpoolKey other(fixed_key(6));
  const auto segment = header(true, key);
  const Bytes header_bytes = encode_segment_header(segment);
  auto sealed = seal_record(header_bytes, segment, &key, 0, batch_meta(), {});
  ASSERT_TRUE(sealed);
  const auto frame = next_record_frame(sealed.value(), 1024, true);
  EXPECT_EQ(open_record(header_bytes, segment, &other, frame).error(), OpenError::unauthenticated);
  EXPECT_EQ(open_record(header_bytes, segment, nullptr, frame).error(), OpenError::no_key);
  EXPECT_FALSE(seal_record(header_bytes, segment, nullptr, 0, batch_meta(), {}));
}

TEST(SpoolFormat, FrameSplitting) {
  const SpoolKey key(fixed_key(5));
  const auto segment = header(true, key);
  const Bytes header_bytes = encode_segment_header(segment);
  auto sealed = seal_record(header_bytes, segment, &key, 0, batch_meta(), Bytes(10, 1));
  ASSERT_TRUE(sealed);
  const Bytes& frame = sealed.value();
  for (std::size_t size = 0; size < frame.size(); ++size) {
    EXPECT_EQ(
        next_record_frame(std::span<const std::uint8_t>(frame).first(size), 1024, true).status,
        FrameStatus::torn)
        << size;
  }
  Bytes too_long = frame;
  too_long[0] = 0x7F;
  EXPECT_EQ(next_record_frame(too_long, 1024, true).status, FrameStatus::corrupt);
  Bytes too_short = frame;
  too_short[0] = 0;
  too_short[1] = 0;
  too_short[2] = 0;
  too_short[3] = 8;
  EXPECT_EQ(next_record_frame(too_short, 1024, true).status, FrameStatus::corrupt);
  // The payload bound is applied to the length prefix.
  EXPECT_EQ(next_record_frame(frame, 9, true).status, FrameStatus::corrupt);
  EXPECT_EQ(next_record_frame(frame, 10, true).status, FrameStatus::complete);
}

TEST(SpoolFormat, RandomRecordIdsDiffer) {
  std::set<RecordId> seen;
  for (int count = 0; count < 100; ++count) {
    auto id = random_record_id();
    ASSERT_TRUE(id);
    EXPECT_TRUE(seen.insert(id.value()).second);
  }
  EXPECT_EQ(record_id(0x01020304U).hex(), "b0000000000000000000000001020304");
}

}  // namespace
}  // namespace agentforge::sensor::spool
