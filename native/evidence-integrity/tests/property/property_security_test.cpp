// Property tests (fixed, printed seeds) and security tests of prompt 2A section 15.

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <random>
#include <set>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/testing.hpp"
#include "test_support.hpp"

namespace agentforge::evidence {
namespace {

// The seed every randomized test uses; printed so a failure can be reproduced.
constexpr std::uint32_t kSeed = 20261221;

JsonValue random_value(std::mt19937& random, std::size_t depth) {
  std::uniform_int_distribution<int> kind(0, depth >= 4 ? 3 : 5);
  std::uniform_int_distribution<std::int64_t> number(-kMaxSafeInteger, kMaxSafeInteger);
  static const std::vector<std::string> texts{
      "",        "a",           "\xc3\xa9", "\xf0\x9f\x98\x80", "line\nbreak",
      "quote\"", "back\\slash", "\x01\x1f", "\xe2\x82\xac"};
  switch (kind(random)) {
    case 0:
      return {};
    case 1:
      return {random() % 2 == 0};
    case 2:
      return {number(random)};
    case 3:
      return {texts[random() % texts.size()] + std::to_string(random() % 100)};
    case 4: {
      JsonArray items;
      const auto count = random() % 5;
      for (std::uint32_t index = 0; index < count; ++index) {
        items.push_back(random_value(random, depth + 1));
      }
      return {std::move(items)};
    }
    default: {
      JsonObject members;
      std::set<std::string> names;
      const auto count = random() % 6;
      for (std::uint32_t index = 0; index < count; ++index) {
        std::string name = texts[random() % texts.size()] + std::to_string(random() % 50);
        if (names.insert(name).second) {
          members.push_back(JsonMember{name, random_value(random, depth + 1)});
        }
      }
      return {std::move(members)};
    }
  }
}

// The same value with every object's members in another order.
JsonValue permuted(const JsonValue& value, std::mt19937& random) {
  if (const auto* object = value.if_object(); object != nullptr) {
    JsonObject members;
    for (const auto& member : *object) {
      members.push_back(JsonMember{member.name, permuted(member.value, random)});
    }
    std::shuffle(members.begin(), members.end(), random);
    return {std::move(members)};
  }
  if (const auto* array = value.if_array(); array != nullptr) {
    JsonArray items;
    for (const auto& item : *array) {
      items.push_back(permuted(item, random));
    }
    return {std::move(items)};
  }
  return value;
}

TEST(Property, CanonicalizationIsIdempotentAndMemberOrderIndependent) {
  std::mt19937 random(kSeed);  // NOLINT(cert-msc32-c,cert-msc51-cpp): fixed, recorded seed
  RecordProperty("seed", static_cast<int>(kSeed));
  std::printf("property seed %u\n", kSeed);  // NOLINT(cppcoreguidelines-pro-type-vararg)
  for (int round = 0; round < 500; ++round) {
    const JsonValue value = random_value(random, 0);
    const auto once = canonicalize(value);
    ASSERT_TRUE(once.has_value()) << "round " << round;
    const auto twice = canonicalize_json_text(once.value());
    ASSERT_TRUE(twice.has_value()) << "round " << round;
    EXPECT_EQ(twice.value(), once.value()) << "round " << round;
    EXPECT_EQ(canonicalize(permuted(value, random)).value(), once.value()) << "round " << round;
  }
}

TEST(Property, MerkleProofsVerifyForRandomSizesUpTo4096) {
  std::mt19937 random(kSeed);  // NOLINT(cert-msc32-c,cert-msc51-cpp): fixed, recorded seed
  RecordProperty("seed", static_cast<int>(kSeed));
  std::printf("property seed %u\n", kSeed);  // NOLINT(cppcoreguidelines-pro-type-vararg)
  std::uniform_int_distribution<std::uint64_t> sizes(1, 4096);
  for (int round = 0; round < 24; ++round) {
    const std::uint64_t size = round == 0 ? 4096 : sizes(random);
    std::vector<Sha256Digest> hashes;
    for (std::uint64_t index = 0; index < size; ++index) {
      hashes.push_back(
          tagged_hash(HashTag::raw_object, std::to_string(round) + "/" + std::to_string(index))
              .value());
    }
    const auto root = merkle_root(hashes).value();
    std::uniform_int_distribution<std::uint64_t> indices(0, size - 1);
    for (int sample = 0; sample < 16; ++sample) {
      const std::uint64_t index = sample == 0 ? size - 1 : indices(random);
      const auto proof = inclusion_proof(hashes, index).value();
      EXPECT_LE(proof.path.size(), 13U);
      EXPECT_TRUE(verify_inclusion(hashes[index], proof, root).value())
          << "size " << size << " index " << index;
    }
  }
}

TEST(Security, TagsSeparateHashDomains) {
  const std::string bytes = R"({"same":"bytes"})";
  std::set<Sha256Digest> digests;
  for (const auto tag :
       {HashTag::source_record, HashTag::envelope, HashTag::merkle_leaf, HashTag::merkle_node,
        HashTag::batch_manifest, HashTag::checkpoint, HashTag::raw_object, HashTag::ledger_entry,
        HashTag::custody_record, HashTag::export_manifest, HashTag::key_id}) {
    digests.insert(tagged_hash(tag, bytes).value());
  }
  EXPECT_EQ(digests.size(), 11U);
  // Length framing: moving bytes between tag and message changes the hash.
  EXPECT_NE(framed_message("ab", as_bytes("c")), framed_message("a", as_bytes("bc")));
}

TEST(Security, AManifestSignatureDoesNotVerifyAsACheckpoint) {
  const auto key = testing::test_key("cross-purpose");
  const std::string canonical = R"({"head":"x"})";
  const auto signature = sign_in_domain(key, SignatureTag::batch_manifest, canonical).value();
  EXPECT_FALSE(
      verify_in_domain(key.public_key().value(), SignatureTag::checkpoint, canonical, signature)
          .value());
}

TEST(Security, AlgorithmSubstitutionFails) {
  const auto trust = test::registry_of({test::test_key_record("alg", KeyPurpose::batch_signing)});
  const auto key = testing::test_key("alg");
  SignatureValue signature;
  signature.key_id = derive_key_id(kAlgEd25519, key.public_key().value()).value();
  signature.value = to_base64url(sign_in_domain(key, SignatureTag::batch_manifest, "{}").value());
  for (const std::string alg :
       {"", "none", "ED25519", "ed448", "ecdsa-p256-sha256", "hmac-sha256"}) {
    signature.alg = alg;
    const auto item = verify_signature(test::test_policy(), trust, signature,
                                       KeyPurpose::batch_signing, SignatureTag::batch_manifest,
                                       "{}", test::submission_at("2026-06-01T00:00:00Z"), "s")
                          .value();
    EXPECT_EQ(item.status, VerificationStatus::failed) << alg;
    EXPECT_EQ(item.reason, ReasonCode::algorithm_not_allowed) << alg;
  }
}

TEST(Security, SaltsAreUniqueAcross100000Records) {
  // Identical metadata in every record: only the salt (and the chain) tells them apart, so a
  // guessed event cannot be confirmed by recomputing its hash.
  testing::DeterministicRandom random("salt-uniqueness");
  std::set<std::string> salts;
  for (int index = 0; index < 100'000; ++index) {
    salts.insert(generate_salt(random).value());
  }
  EXPECT_EQ(salts.size(), 100'000U);

  OpenSslRandomSource system_random;
  std::set<std::string> system_salts;
  for (int index = 0; index < 1'000; ++index) {
    system_salts.insert(generate_salt(system_random).value());
  }
  EXPECT_EQ(system_salts.size(), 1'000U);

  // Two records with identical metadata and sequence have different hashes.
  const auto a = test::make_chain("sensor-1", 1, 1, "first")[0];
  const auto b = test::make_chain("sensor-1", 1, 1, "second")[0];
  EXPECT_EQ(a.event, b.event);
  EXPECT_NE(source_record_hash(a).value(), source_record_hash(b).value());
}

TEST(Security, ErrorsNeverCarryKeyBytes) {
  const std::string seed_hex = testing::test_seed_hex("leak");
  const auto key = testing::test_key("leak");
  const std::string public_hex = to_hex(key.public_key().value().raw());
  const std::string public_b64 = to_base64url(key.public_key().value().raw());
  std::vector<Error> errors;
  auto short_seed = from_hex(seed_hex).value();
  short_seed.pop_back();
  errors.push_back(Ed25519PrivateKey::from_seed(short_seed).error());
  const auto public_key = key.public_key().value();
  auto long_public = Bytes(public_key.raw().begin(), public_key.raw().end());
  long_public.push_back(0);
  errors.push_back(Ed25519PublicKey::from_raw(long_public).error());
  auto record = test::test_key_record("leak", KeyPurpose::batch_signing);
  auto json = key_record_to_json(record);
  json.set("key_id", "kid_" + std::string(64, '0'));
  errors.push_back(decode_key_record(json).error());
  for (const auto& error : errors) {
    EXPECT_EQ(error.detail.find(seed_hex.substr(0, 16)), std::string::npos) << error.detail;
    EXPECT_EQ(error.detail.find(public_hex.substr(0, 16)), std::string::npos) << error.detail;
    EXPECT_EQ(error.detail.find(public_b64.substr(0, 16)), std::string::npos) << error.detail;
  }
}

}  // namespace
}  // namespace agentforge::evidence
