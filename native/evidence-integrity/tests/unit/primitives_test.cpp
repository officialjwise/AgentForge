// Encodings, tagged hashing, Merkle trees and inclusion proofs, IDs and UTC time.

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence {
namespace {

Uuid uuid_from_text(std::string_view text) {
  std::string hex;
  for (const char c : text) {
    if (c != '-') {
      hex.push_back(c);
    }
  }
  const auto bytes = from_hex(hex).value();
  Uuid uuid{};
  std::copy(bytes.begin(), bytes.end(), uuid.begin());
  return uuid;
}

Sha256Digest digest_of(std::uint64_t n) {
  return tagged_hash(HashTag::raw_object, std::to_string(n)).value();
}

std::vector<Sha256Digest> digests(std::uint64_t count) {
  std::vector<Sha256Digest> out;
  for (std::uint64_t index = 0; index < count; ++index) {
    out.push_back(digest_of(index));
  }
  return out;
}

// RFC 9162 section 2.1.1, written independently of the library: MTH(D[0:n]) splits at the largest
// power of two smaller than n.
Sha256Digest reference_root(std::span<const Sha256Digest> leaves) {
  if (leaves.size() == 1) {
    return merkle_leaf_hash(leaves[0]).value();
  }
  std::size_t k = 1;
  while (k * 2 < leaves.size()) {
    k *= 2;
  }
  return merkle_node_hash(reference_root(leaves.first(k)), reference_root(leaves.subspan(k)))
      .value();
}

TEST(Encoding, HexIsLowercaseAndStrict) {
  const std::vector<std::uint8_t> bytes{0x00, 0xab, 0xff};
  EXPECT_EQ(to_hex(bytes), "00abff");
  EXPECT_EQ(from_hex("00abff").value(), bytes);
  EXPECT_EQ(from_hex("00ABFF").error().code, ErrorCode::invalid_hex);
  EXPECT_EQ(from_hex("abc").error().code, ErrorCode::invalid_hex);
  EXPECT_EQ(from_hex("zz").error().code, ErrorCode::invalid_hex);
  EXPECT_TRUE(from_hex("").value().empty());
}

TEST(Encoding, Base64UrlHasNoPaddingAndCanonicalTrailingBits) {
  EXPECT_EQ(to_base64url(as_bytes("")), "");
  EXPECT_EQ(to_base64url(as_bytes("f")), "Zg");
  EXPECT_EQ(to_base64url(as_bytes("fo")), "Zm8");
  EXPECT_EQ(to_base64url(as_bytes("foo")), "Zm9v");
  EXPECT_EQ(to_base64url(std::vector<std::uint8_t>{0xfb, 0xff}), "-_8");
  EXPECT_EQ(from_base64url("Zm8").value(), (std::vector<std::uint8_t>{'f', 'o'}));
  EXPECT_EQ(from_base64url("Zm8=").error().code, ErrorCode::invalid_base64url);  // padding
  EXPECT_EQ(from_base64url("Zm9").error().code, ErrorCode::invalid_base64url);   // bits not zero
  EXPECT_EQ(from_base64url("Z").error().code, ErrorCode::invalid_base64url);     // length
  EXPECT_EQ(from_base64url("+/8").error().code, ErrorCode::invalid_base64url);  // standard alphabet
}

TEST(Encoding, DecimalU64) {
  EXPECT_EQ(to_decimal(0), "0");
  EXPECT_EQ(to_decimal(18'446'744'073'709'551'615ULL), "18446744073709551615");
  EXPECT_EQ(parse_decimal_u64("18446744073709551615").value(), 18'446'744'073'709'551'615ULL);
  EXPECT_EQ(parse_decimal_u64("18446744073709551616").error().code, ErrorCode::invalid_decimal_u64);
  EXPECT_EQ(parse_decimal_u64("007").error().code, ErrorCode::invalid_decimal_u64);
  EXPECT_EQ(parse_decimal_u64("-1").error().code, ErrorCode::invalid_decimal_u64);
  EXPECT_EQ(parse_decimal_u64("").error().code, ErrorCode::invalid_decimal_u64);
  EXPECT_EQ(parse_decimal_u64("0").value(), 0U);
}

TEST(TaggedHash, FramesTagAndMessageLengths) {
  const auto framed = framed_message("t", as_bytes("ab"));
  const std::vector<std::uint8_t> expected{0, 0, 0, 1, 't', 0, 0, 0, 0, 0, 0, 0, 2, 'a', 'b'};
  EXPECT_EQ(framed, expected);
  EXPECT_EQ(tag_string(HashTag::source_record), "agentforge/evidence/v1/source-record");
  EXPECT_EQ(tag_string(HashTag::merkle_leaf), "agentforge/evidence/v1/merkle-leaf");
  EXPECT_EQ(tag_string(HashTag::key_id), "agentforge/evidence/v1/key-id");
  EXPECT_EQ(tag_string(SignatureTag::batch_manifest), "agentforge/evidence/v1/sig/batch-manifest");
  EXPECT_EQ(tag_string(SignatureTag::checkpoint), "agentforge/evidence/v1/sig/checkpoint");
}

TEST(TaggedHash, StreamingMatchesOneShot) {
  const std::string message(1000, 'x');
  auto hasher = TaggedHasher::start(HashTag::raw_object, message.size());
  ASSERT_TRUE(hasher.has_value());
  ASSERT_TRUE(
      hasher.value().update(as_bytes(std::string_view(message).substr(0, 300))).has_value());
  ASSERT_TRUE(hasher.value().update(as_bytes(std::string_view(message).substr(300))).has_value());
  EXPECT_EQ(hasher.value().finish().value(), tagged_hash(HashTag::raw_object, message).value());

  auto short_hasher = TaggedHasher::start(HashTag::raw_object, 10);
  ASSERT_TRUE(short_hasher.value().update(as_bytes("12345")).has_value());
  EXPECT_EQ(short_hasher.value().finish().error().code, ErrorCode::invalid_argument);
  auto long_hasher = TaggedHasher::start(HashTag::raw_object, 2);
  EXPECT_EQ(long_hasher.value().update(as_bytes("123")).error().code, ErrorCode::invalid_argument);
}

TEST(TaggedHash, DigestStrings) {
  const auto digest = tagged_hash(HashTag::envelope, "x").value();
  const std::string text = digest.to_string();
  ASSERT_EQ(text.size(), 71U);
  EXPECT_EQ(text.substr(0, 7), "sha256:");
  EXPECT_EQ(parse_hash_string(text).value(), digest);
  std::string upper = text;
  upper[10] = upper[10] >= 'a' ? static_cast<char>(upper[10] - 32) : 'A';
  EXPECT_EQ(parse_hash_string(upper).error().code, ErrorCode::invalid_hash_string);
  EXPECT_EQ(parse_hash_string("sha512:" + text.substr(7)).error().code,
            ErrorCode::invalid_hash_string);
  EXPECT_EQ(parse_hash_string(text.substr(0, 70)).error().code, ErrorCode::invalid_hash_string);
}

TEST(Merkle, ShapeFollowsRfc9162) {
  const auto d = digests(3);
  const auto l0 = merkle_leaf_hash(d[0]).value();
  const auto l1 = merkle_leaf_hash(d[1]).value();
  const auto l2 = merkle_leaf_hash(d[2]).value();
  EXPECT_EQ(merkle_root(std::span(d).first(1)).value(), l0);
  EXPECT_EQ(merkle_root(std::span(d).first(2)).value(), merkle_node_hash(l0, l1).value());
  EXPECT_EQ(merkle_root(d).value(), merkle_node_hash(merkle_node_hash(l0, l1).value(), l2).value());
  EXPECT_NE(l0, d[0]);  // leaves are domain-separated from their content hash
  EXPECT_EQ(merkle_root(std::span<const Sha256Digest>{}).error().code, ErrorCode::empty_batch);
}

TEST(Merkle, EveryInclusionProofVerifiesForSizesUpTo70) {
  for (std::uint64_t size = 1; size <= 70; ++size) {
    const auto d = digests(size);
    const auto root = merkle_root(d).value();
    ASSERT_EQ(root, reference_root(d)) << "size " << size;
    for (std::uint64_t index = 0; index < size; ++index) {
      auto proof = inclusion_proof(d, index);
      ASSERT_TRUE(proof.has_value());
      EXPECT_TRUE(verify_inclusion(d[index], proof.value(), root).value())
          << "size " << size << " index " << index;
      // The proof does not verify another leaf, another root or another position.
      EXPECT_FALSE(verify_inclusion(digest_of(size + 1), proof.value(), root).value());
      EXPECT_FALSE(verify_inclusion(d[index], proof.value(), digest_of(999)).value());
      if (size > 1) {
        auto moved = proof.value();
        moved.leaf_index = (index + 1) % size;
        EXPECT_FALSE(verify_inclusion(d[index], moved, root).value());
      }
    }
  }
}

TEST(Merkle, TamperedOrMalformedProofsAreRejected) {
  const auto d = digests(7);
  const auto root = merkle_root(d).value();
  auto proof = inclusion_proof(d, 3).value();
  auto extended = proof;
  extended.path.push_back(digest_of(1));
  EXPECT_FALSE(verify_inclusion(d[3], extended, root).value());
  auto truncated = proof;
  truncated.path.pop_back();
  EXPECT_FALSE(verify_inclusion(d[3], truncated, root).value());
  auto flipped = proof;
  flipped.path[0].bytes[0] ^= 0x01U;
  EXPECT_FALSE(verify_inclusion(d[3], flipped, root).value());
  // A proof binds the tree size only through its shape: index 3 consumes a path the same way in
  // trees of 5 to 8 leaves, so the size must come from the signed manifest (record_count), which
  // verify_record_in_batch checks. A size with another shape fails here.
  auto resized = proof;
  resized.tree_size = 4;
  EXPECT_FALSE(verify_inclusion(d[3], resized, root).value());
  resized.tree_size = 8;
  EXPECT_TRUE(verify_inclusion(d[3], resized, root).value());
  auto beyond = proof;
  beyond.leaf_index = 7;
  EXPECT_FALSE(verify_inclusion(d[3], beyond, root).value());
  EXPECT_EQ(inclusion_proof(d, 7).error().code, ErrorCode::index_out_of_range);
}

TEST(Merkle, ProofJsonRoundTripsAndRejectsExtras) {
  const auto d = digests(5);
  const auto proof = inclusion_proof(d, 4).value();
  const auto json = inclusion_proof_to_json(proof);
  EXPECT_EQ(decode_inclusion_proof(json).value(), proof);
  auto extra = json;
  extra.set("unexpected", 1);
  EXPECT_FALSE(decode_inclusion_proof(extra).has_value());
}

TEST(Ids, TypeIdVectorsFromTheSpecification) {
  // typeid 0.3.0 valid.yml: nil, one, ten, sixteen, thirty-two, max-valid, valid-alphabet,
  // valid-uuidv7.
  const std::vector<std::pair<std::string_view, std::string_view>> vectors{
      {"00000000000000000000000000", "00000000-0000-0000-0000-000000000000"},
      {"00000000000000000000000001", "00000000-0000-0000-0000-000000000001"},
      {"0000000000000000000000000a", "00000000-0000-0000-0000-00000000000a"},
      {"0000000000000000000000000g", "00000000-0000-0000-0000-000000000010"},
      {"00000000000000000000000010", "00000000-0000-0000-0000-000000000020"},
      {"7zzzzzzzzzzzzzzzzzzzzzzzzz", "ffffffff-ffff-ffff-ffff-ffffffffffff"},
      {"0123456789abcdefghjkmnpqrs", "0110c853-1d09-52d8-d73e-1194e95b5f19"},
      {"01h455vb4pex5vsknk084sn02q", "01890a5d-ac96-774b-bcce-b302099a8057"},
  };
  for (const auto& [suffix, uuid_text] : vectors) {
    const Uuid uuid = uuid_from_text(uuid_text);
    EXPECT_EQ(encode_id_suffix(uuid), suffix);
    EXPECT_EQ(decode_id_suffix(suffix).value(), uuid) << suffix;
  }
  EXPECT_EQ(parse_id("prefix", "prefix_01h455vb4pex5vsknk084sn02q").value(),
            uuid_from_text("01890a5d-ac96-774b-bcce-b302099a8057"));
}

TEST(Ids, RejectsWhatTheProfileForbids) {
  EXPECT_EQ(decode_id_suffix("8zzzzzzzzzzzzzzzzzzzzzzzzz").error().code, ErrorCode::invalid_id);
  EXPECT_EQ(decode_id_suffix("01H455VB4PEX5VSKNK084SN02Q").error().code, ErrorCode::invalid_id);
  EXPECT_EQ(decode_id_suffix("0000000000000000000000000i").error().code, ErrorCode::invalid_id);
  EXPECT_EQ(decode_id_suffix("0000000000000000000000000u").error().code, ErrorCode::invalid_id);
  EXPECT_EQ(decode_id_suffix("000000000000000000000000").error().code, ErrorCode::invalid_id);
  EXPECT_EQ(parse_id("evd", "bat_01h455vb4pex5vsknk084sn02q").error().code, ErrorCode::invalid_id);
  EXPECT_EQ(parse_id("evd", "evd-01h455vb4pex5vsknk084sn02q").error().code, ErrorCode::invalid_id);
}

TEST(Ids, UuidV7GeneratorUsesInjectedClockAndRandomness) {
  testing::FixedClock clock(testing::utc("2026-12-21T10:00:00.123Z"));
  testing::DeterministicRandom random("ids");
  UuidV7Generator generator(clock, random);
  const Uuid uuid = generator.next().value();
  const std::uint64_t millis = 1'797'847'200'123ULL;  // 2026-12-21T10:00:00.123Z
  std::uint64_t encoded = 0;
  for (std::size_t index = 0; index < 6; ++index) {
    encoded = (encoded << 8U) | uuid[index];
  }
  EXPECT_EQ(encoded, millis);
  EXPECT_EQ(uuid[6] >> 4U, 7U);
  EXPECT_EQ(uuid[8] >> 6U, 2U);
  const auto id = new_evidence_id(generator).value();
  EXPECT_EQ(id.substr(0, 4), "evd_");
  EXPECT_TRUE(parse_id(kEvidenceIdPrefix, id).has_value());
  EXPECT_NE(generator.next().value(), uuid);

  testing::FailingRandom failing;
  UuidV7Generator broken(clock, failing);
  EXPECT_EQ(broken.next().error().code, ErrorCode::randomness_unavailable);
}

TEST(Time, ParsesStrictRfc3339Utc) {
  EXPECT_EQ(format_utc(parse_utc("2026-12-21T10:00:00Z").value()), "2026-12-21T10:00:00Z");
  EXPECT_EQ(format_utc(parse_utc("2026-12-21T10:00:00.120Z").value()), "2026-12-21T10:00:00.12Z");
  EXPECT_EQ(format_utc(parse_utc("2026-12-21T10:00:00.000000001Z").value()),
            "2026-12-21T10:00:00.000000001Z");
  EXPECT_EQ(parse_utc("1970-01-01T00:00:00Z").value(), (UtcTime{0, 0}));
  EXPECT_EQ(parse_utc("2024-02-29T00:00:00Z").value().seconds, 1'709'164'800);
  for (const std::string_view bad :
       {"2026-12-21T10:00:00+00:00", "2026-12-21t10:00:00z", "2026-12-21 10:00:00Z",
        "2026-12-21T10:00:60Z", "2026-02-30T00:00:00Z", "2025-02-29T00:00:00Z",
        "2026-12-21T10:00:00.Z", "2026-12-21T10:00:00.1234567890Z", "0000-01-01T00:00:00Z",
        "2026-13-01T00:00:00Z", "2026-12-21T24:00:00Z", "2026-12-21T10:00Z", ""}) {
    EXPECT_EQ(parse_utc(bad).error().code, ErrorCode::invalid_time) << bad;
  }
}

TEST(Time, OrdersAndAddsSeconds) {
  const UtcTime a = testing::utc("2026-12-21T10:00:00.5Z");
  const UtcTime b = testing::utc("2026-12-21T10:00:01Z");
  EXPECT_LT(a, b);
  EXPECT_EQ(format_utc(add_seconds(a, 86'400)), "2026-12-22T10:00:00.5Z");
}

}  // namespace
}  // namespace agentforge::evidence
