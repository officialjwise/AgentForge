// Ed25519 (RFC 8032 vectors), domain-separated signing, key records and verification policy v1.

#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/testing.hpp"
#include "test_support.hpp"

namespace agentforge::evidence {
namespace {

using testing::utc;
using Status = VerificationStatus;

struct Rfc8032Vector {
  std::string_view name;
  std::string_view secret;
  std::string_view public_key;
  std::string_view message;
  std::string_view signature;
};

// RFC 8032 section 7.1: TEST 1, TEST 2, TEST 3 and TEST SHA(abc).
const std::vector<Rfc8032Vector>& rfc8032_vectors() {
  static const std::vector<Rfc8032Vector> vectors{
      {"TEST 1", "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
       "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
       "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
       "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"},
      {"TEST 2", "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
       "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
       "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
       "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"},
      {"TEST 3", "c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
       "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025", "af82",
       "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac"
       "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a"},
      {"TEST SHA(abc)", "833fe62409237b9d62ec77587520911e9a759cec1d19755b7da901b96dca3d42",
       "ec172b93ad5e563bf4932c70e1245034c35467ef2efd4d64ebf819683467e2bf",
       "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a"
       "2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
       "dc2a4459e7369633a52b1bf277839a00201009a3efbf3ecb69bea2186c26b589"
       "09351fc9ac90b3ecfdfbc7c66431e0303dca179c138ac17ad9bef1177331a704"},
  };
  return vectors;
}

TEST(Ed25519, Rfc8032Section71Vectors) {
  for (const auto& vector : rfc8032_vectors()) {
    SCOPED_TRACE(std::string(vector.name));
    auto key = Ed25519PrivateKey::from_seed(from_hex(vector.secret).value());
    ASSERT_TRUE(key.has_value());
    const auto public_key = key.value().public_key().value();
    EXPECT_EQ(to_hex(public_key.raw()), vector.public_key);
    const auto message = from_hex(vector.message).value();
    const auto signature = key.value().sign(message).value();
    EXPECT_EQ(to_hex(signature), vector.signature);
    EXPECT_TRUE(public_key.verify(message, signature).value());
    auto altered = message;
    altered.push_back(0x00);
    EXPECT_FALSE(public_key.verify(altered, signature).value());
    auto bad_signature = signature;
    bad_signature[63] ^= 0x01U;
    EXPECT_FALSE(public_key.verify(message, bad_signature).value());
  }
}

TEST(Ed25519, RejectsWrongSizes) {
  EXPECT_EQ(Ed25519PrivateKey::from_seed(std::vector<std::uint8_t>(31)).error().code,
            ErrorCode::invalid_key);
  EXPECT_EQ(Ed25519PublicKey::from_raw(std::vector<std::uint8_t>(33)).error().code,
            ErrorCode::invalid_key);
  const auto key = testing::test_key("size");
  const auto public_key = key.public_key().value();
  EXPECT_FALSE(public_key.verify(as_bytes("m"), std::vector<std::uint8_t>(63)).value());
}

TEST(Ed25519, SignaturesAreDomainSeparated) {
  const auto key = testing::test_key("domain");
  const auto public_key = key.public_key().value();
  const std::string canonical = R"({"a":1})";
  const auto signature = sign_in_domain(key, SignatureTag::batch_manifest, canonical).value();
  EXPECT_TRUE(
      verify_in_domain(public_key, SignatureTag::batch_manifest, canonical, signature).value());
  EXPECT_FALSE(
      verify_in_domain(public_key, SignatureTag::checkpoint, canonical, signature).value());
  EXPECT_FALSE(public_key.verify(as_bytes(canonical), signature).value());  // not the bare message
}

TEST(Keys, KeyIdIsDerivedFromAlgorithmAndPublicKey) {
  const auto public_key = testing::test_key("kid").public_key().value();
  const auto id = derive_key_id(kAlgEd25519, public_key).value();
  ASSERT_EQ(id.size(), 68U);
  EXPECT_EQ(id.substr(0, 4), "kid_");
  Bytes input(kAlgEd25519.begin(), kAlgEd25519.end());
  input.push_back(0x00);
  input.insert(input.end(), public_key.raw().begin(), public_key.raw().end());
  EXPECT_EQ(id, "kid_" + to_hex(tagged_hash(HashTag::key_id, ByteView(input)).value().bytes));
  EXPECT_NE(id,
            derive_key_id(kAlgEd25519, testing::test_key("other").public_key().value()).value());
}

TEST(Keys, RecordJsonRoundTripsAndDetectsAWrongKeyId) {
  auto record =
      test::test_key_record("roundtrip", KeyPurpose::batch_signing, utc("2027-01-01T00:00:00Z"));
  record =
      retire_key(record, utc("2026-06-01T00:00:00Z"), kDevelopmentRetirementGraceSeconds).value();
  const auto json = key_record_to_json(record);
  auto decoded = decode_key_record(json);
  ASSERT_TRUE(decoded.has_value()) << decoded.error().detail;
  EXPECT_EQ(canonicalize(key_record_to_json(decoded.value())).value(), canonicalize(json).value());
  EXPECT_EQ(format_utc(decoded.value().retirement->accept_until_utc), "2026-06-02T00:00:00Z");

  auto tampered = json;
  tampered.set("key_id", "kid_" + std::string(64, '0'));
  EXPECT_FALSE(decode_key_record(tampered).has_value());
  auto extra = json;
  extra.set("private_key", "x");
  EXPECT_FALSE(decode_key_record(extra).has_value());
}

TEST(Keys, StatusTransitionsAreChecked) {
  auto record = test::test_key_record("transitions", KeyPurpose::batch_signing);
  EXPECT_FALSE(revoke_key(record, utc("2026-06-01T00:00:00Z"), utc("2026-06-02T00:00:00Z"),
                          "key_compromise")
                   .has_value());  // effective_from later than revoked_at
  EXPECT_FALSE(
      revoke_key(record, utc("2026-06-01T00:00:00Z"), utc("2026-05-01T00:00:00Z"), "Not Snake")
          .has_value());
  auto revoked = revoke_key(record, utc("2026-06-01T00:00:00Z"), utc("2026-05-01T00:00:00Z"),
                            "key_compromise");
  ASSERT_TRUE(revoked.has_value());
  EXPECT_EQ(revoked.value().status, KeyStatus::revoked);
  EXPECT_FALSE(
      retire_key(revoked.value(), utc("2026-07-01T00:00:00Z"), kDevelopmentRetirementGraceSeconds)
          .has_value());
  EXPECT_FALSE(revoke_key(revoked.value(), utc("2026-07-01T00:00:00Z"), utc("2026-07-01T00:00:00Z"),
                          "key_compromise")
                   .has_value());
}

TEST(Keys, RegistryRejectsConflictingRecordsForOneKeyId) {
  KeyRegistry registry;
  const auto record = test::test_key_record("registry", KeyPurpose::batch_signing);
  ASSERT_TRUE(registry.add(record).has_value());
  EXPECT_TRUE(registry.add(record).has_value());  // identical: idempotent
  auto different = record;
  different.owner_id = "someone-else";
  EXPECT_FALSE(registry.add(different).has_value());
  EXPECT_EQ(registry.size(), 1U);
  EXPECT_NE(registry.find(record.key_id), nullptr);
  EXPECT_EQ(registry.find("kid_missing"), nullptr);
}

// Policy v1 decision table.
class PolicyTest : public ::testing::Test {
 protected:
  static constexpr std::string_view kCanonical = R"({"object":"signed"})";

  static SignatureValue sign(std::string_view label,
                             SignatureTag tag = SignatureTag::batch_manifest) {
    const auto key = testing::test_key(label);
    SignatureValue out;
    out.key_id = derive_key_id(kAlgEd25519, key.public_key().value()).value();
    out.alg = std::string(kAlgEd25519);
    out.value = to_base64url(sign_in_domain(key, tag, kCanonical).value());
    return out;
  }

  static VerificationItem check(const VerificationPolicy& policy, const KeyRegistry& trust,
                                const SignatureValue& signature, const SignatureContext& context,
                                KeyPurpose purpose = KeyPurpose::batch_signing) {
    auto item = verify_signature(policy, trust, signature, purpose, SignatureTag::batch_manifest,
                                 kCanonical, context, "subject");
    EXPECT_TRUE(item.has_value());
    return item.value();
  }
};

TEST_F(PolicyTest, ValidActiveKeyVerifies) {
  const auto trust = test::registry_of({test::test_key_record("a", KeyPurpose::batch_signing)});
  const auto item =
      check(test::test_policy(), trust, sign("a"), test::submission_at("2026-06-01T00:00:00Z"));
  EXPECT_EQ(item.status, Status::verified);
  EXPECT_EQ(item.reason, ReasonCode::signature_valid);
}

TEST_F(PolicyTest, ChecksRunInTheDocumentedOrder) {
  const auto trust = test::registry_of({test::test_key_record("a", KeyPurpose::batch_signing)});
  const auto at = test::submission_at("2026-06-01T00:00:00Z");
  auto signature = sign("a");

  auto unknown_alg = signature;
  unknown_alg.alg = "ecdsa-p256";
  EXPECT_EQ(check(test::test_policy(), trust, unknown_alg, at).reason,
            ReasonCode::algorithm_not_allowed);

  EXPECT_EQ(check(test::test_policy(), trust, sign("not-trusted"), at).reason,
            ReasonCode::key_untrusted);
  EXPECT_EQ(check(test::test_policy(), trust, sign("not-trusted"), at).status, Status::failed);
  auto lenient = test::test_policy();
  lenient.unknown_key = UnknownKeyOutcome::unverifiable;
  EXPECT_EQ(check(lenient, trust, sign("not-trusted"), at).status, Status::unverifiable);

  EXPECT_EQ(check(test::test_policy(), trust, signature, at, KeyPurpose::checkpoint_signing).reason,
            ReasonCode::key_purpose_mismatch);
  EXPECT_EQ(check(VerificationPolicy{}, trust, signature, at).reason,
            ReasonCode::test_key_rejected);

  auto malformed = signature;
  malformed.value = "!!";
  EXPECT_EQ(check(test::test_policy(), trust, malformed, at).reason,
            ReasonCode::signature_malformed);
  auto short_value = signature;
  short_value.value = to_base64url(std::vector<std::uint8_t>(63));
  EXPECT_EQ(check(test::test_policy(), trust, short_value, at).reason,
            ReasonCode::signature_malformed);

  EXPECT_EQ(check(test::test_policy(), trust, sign("a", SignatureTag::checkpoint), at).reason,
            ReasonCode::signature_invalid);
}

TEST_F(PolicyTest, SubmissionModeTimeRules) {
  const auto base =
      test::test_key_record("t", KeyPurpose::batch_signing, utc("2026-12-31T00:00:00Z"));
  const auto signature = sign("t");
  const auto policy = test::test_policy();

  const auto trust = test::registry_of({base});
  EXPECT_EQ(check(policy, trust, signature, test::submission_at("2025-12-31T23:59:59Z")).reason,
            ReasonCode::key_not_yet_valid);
  EXPECT_EQ(check(policy, trust, signature, test::submission_at("2027-01-01T00:00:00Z")).reason,
            ReasonCode::key_expired);

  const auto retired =
      retire_key(base, utc("2026-06-01T00:00:00Z"), kDevelopmentRetirementGraceSeconds).value();
  const auto retired_trust = test::registry_of({retired});
  const auto within =
      check(policy, retired_trust, signature, test::submission_at("2026-06-01T12:00:00Z"));
  EXPECT_EQ(within.status, Status::verified);
  EXPECT_EQ(within.reason, ReasonCode::key_retired_within_grace);
  EXPECT_EQ(
      check(policy, retired_trust, signature, test::submission_at("2026-06-03T00:00:00Z")).reason,
      ReasonCode::key_retired);

  const auto revoked =
      revoke_key(base, utc("2026-06-01T00:00:00Z"), utc("2026-05-01T00:00:00Z"), "key_compromise")
          .value();
  EXPECT_EQ(check(policy, test::registry_of({revoked}), signature,
                  test::submission_at("2026-04-01T00:00:00Z"))
                .reason,
            ReasonCode::key_revoked);

  SignatureContext missing_time;
  missing_time.mode = VerificationMode::submission;
  EXPECT_EQ(verify_signature(policy, trust, signature, KeyPurpose::batch_signing,
                             SignatureTag::batch_manifest, kCanonical, missing_time, "s")
                .error()
                .code,
            ErrorCode::invalid_argument);
}

TEST_F(PolicyTest, HistoricalModeNeedsAUsableExistenceProof) {
  const auto base =
      test::test_key_record("h", KeyPurpose::batch_signing, utc("2026-12-31T00:00:00Z"));
  const auto signature = sign("h");
  auto policy = test::test_policy();
  const auto historical = [](std::optional<ExistenceProof> proof,
                             std::optional<std::string_view> now) {
    SignatureContext context;
    context.mode = VerificationMode::historical;
    context.existence = proof;
    if (now.has_value()) {
      context.verification_time_utc = utc(*now);
    }
    return context;
  };
  const ExistenceProof before_independent{utc("2026-03-01T00:00:00Z"), true};
  const ExistenceProof before_local{utc("2026-03-01T00:00:00Z"), false};
  const ExistenceProof after_independent{utc("2026-08-01T00:00:00Z"), true};

  // Unexpired at a trusted verification time: verifies without a proof. Without a trusted time a
  // key with valid_until_utc may have expired, so a proof is needed.
  EXPECT_EQ(check(policy, test::registry_of({base}), signature,
                  historical(std::nullopt, "2026-06-01T00:00:00Z"))
                .reason,
            ReasonCode::signature_valid);
  EXPECT_EQ(
      check(policy, test::registry_of({base}), signature, historical(std::nullopt, std::nullopt))
          .reason,
      ReasonCode::key_validity_unproven);

  // Expired at verification time: needs a proof from before valid_until.
  const auto trust = test::registry_of({base});
  EXPECT_EQ(
      check(policy, trust, signature, historical(std::nullopt, "2027-06-01T00:00:00Z")).reason,
      ReasonCode::key_validity_unproven);
  EXPECT_EQ(check(policy, trust, signature, historical(before_independent, "2027-06-01T00:00:00Z"))
                .reason,
            ReasonCode::key_expired_proven_before);
  EXPECT_EQ(
      check(policy, trust, signature, historical(before_local, "2027-06-01T00:00:00Z")).status,
      Status::unverifiable);
  auto allow_local = policy;
  allow_local.allow_non_independent_anchors = true;
  EXPECT_EQ(
      check(allow_local, trust, signature, historical(before_local, "2027-06-01T00:00:00Z")).reason,
      ReasonCode::key_expired_proven_before);

  // Retired: verified only with a proof from before accept_until.
  const auto retired = test::registry_of(
      {retire_key(base, utc("2026-06-01T00:00:00Z"), kDevelopmentRetirementGraceSeconds).value()});
  EXPECT_EQ(check(policy, retired, signature, historical(before_independent, std::nullopt)).reason,
            ReasonCode::key_retired_proven_before);
  const auto unproven =
      check(policy, retired, signature, historical(after_independent, std::nullopt));
  EXPECT_EQ(unproven.status, Status::unverifiable);
  EXPECT_EQ(unproven.reason, ReasonCode::key_validity_unproven);

  // Revoked: a warning when proven to predate effective_from, failed otherwise.
  const auto revoked = test::registry_of(
      {revoke_key(base, utc("2026-06-01T00:00:00Z"), utc("2026-05-01T00:00:00Z"), "key_compromise")
           .value()});
  const auto later =
      check(policy, revoked, signature, historical(before_independent, std::nullopt));
  EXPECT_EQ(later.status, Status::warning);
  EXPECT_EQ(later.reason, ReasonCode::key_revoked_later);
  EXPECT_EQ(check(policy, revoked, signature, historical(after_independent, std::nullopt)).reason,
            ReasonCode::key_revoked);
  EXPECT_EQ(check(policy, revoked, signature, historical(std::nullopt, std::nullopt)).reason,
            ReasonCode::key_revoked);

  // An anchor before the key's validity period is impossible for an honest signer.
  const ExistenceProof too_early{utc("2025-06-01T00:00:00Z"), true};
  EXPECT_EQ(check(policy, trust, signature, historical(too_early, std::nullopt)).reason,
            ReasonCode::key_not_yet_valid);
}

// Planned rotation (ADR-0025 section 4A): the development grace is exactly 24 hours, a submission
// at accept_until_utc is still accepted and one nanosecond later is not, and the same boundary
// holds for an anchored existence proof in historical mode.
TEST_F(PolicyTest, RetirementGraceBoundaries) {
  EXPECT_EQ(kDevelopmentRetirementGraceSeconds, 24 * 60 * 60);
  const auto base = test::test_key_record("g", KeyPurpose::batch_signing);
  const auto retired =
      retire_key(base, utc("2026-06-01T00:00:00Z"), kDevelopmentRetirementGraceSeconds).value();
  ASSERT_TRUE(retired.retirement.has_value());
  EXPECT_EQ(format_utc(retired.retirement->retired_at_utc), "2026-06-01T00:00:00Z");
  EXPECT_EQ(format_utc(retired.retirement->accept_until_utc), "2026-06-02T00:00:00Z");

  const auto policy = test::test_policy();
  const auto trust = test::registry_of({retired});
  const auto signature = sign("g");
  const auto submitted = [&](std::string_view time) {
    return check(policy, trust, signature, test::submission_at(time));
  };
  EXPECT_EQ(submitted("2026-06-01T00:00:00Z").reason, ReasonCode::key_retired_within_grace);
  const auto last_instant = submitted("2026-06-02T00:00:00Z");
  EXPECT_EQ(last_instant.status, Status::verified);
  EXPECT_EQ(last_instant.reason, ReasonCode::key_retired_within_grace);
  const auto first_refused = submitted("2026-06-02T00:00:00.000000001Z");
  EXPECT_EQ(first_refused.status, Status::failed);
  EXPECT_EQ(first_refused.reason, ReasonCode::key_retired);

  const auto anchored = [&](std::string_view time) {
    SignatureContext context;
    context.mode = VerificationMode::historical;
    context.existence = ExistenceProof{utc(time), true};
    return check(policy, trust, signature, context);
  };
  EXPECT_EQ(anchored("2026-06-02T00:00:00Z").reason, ReasonCode::key_retired_proven_before);
  const auto too_late = anchored("2026-06-02T00:00:00.000000001Z");
  EXPECT_EQ(too_late.status, Status::unverifiable);
  EXPECT_EQ(too_late.reason, ReasonCode::key_validity_unproven);

  // A grace of zero ends acceptance at the retirement instant; the bounds are 0 to 366 days.
  const auto immediate = retire_key(base, utc("2026-06-01T00:00:00Z"), 0).value();
  const auto immediate_trust = test::registry_of({immediate});
  EXPECT_EQ(
      check(policy, immediate_trust, signature, test::submission_at("2026-06-01T00:00:00Z")).reason,
      ReasonCode::key_retired_within_grace);
  EXPECT_EQ(check(policy, immediate_trust, signature,
                  test::submission_at("2026-06-01T00:00:00.000000001Z"))
                .reason,
            ReasonCode::key_retired);
  EXPECT_FALSE(retire_key(base, utc("2026-06-01T00:00:00Z"), -1).has_value());
  EXPECT_FALSE(retire_key(base, utc("2026-06-01T00:00:00Z"), 366LL * 86'400 + 1).has_value());
}

// Revocation never improves an outcome. A retired or expired key that is revoked later keeps every
// limit it already had: evidence not proven to exist while the key was acceptable stays
// unverifiable, and a revoked key accepts no submission even inside its retirement grace.
TEST_F(PolicyTest, RevocationTakesPrecedenceAndNeverImprovesAnOutcome) {
  const auto policy = test::test_policy();
  const auto signature = sign("p");
  const auto anchored = [](std::string_view time) {
    SignatureContext context;
    context.mode = VerificationMode::historical;
    context.existence = ExistenceProof{utc(time), true};
    return context;
  };

  // Retired on 1 June (accepted until 2 June), then revoked with effect from 1 August.
  const auto base = test::test_key_record("p", KeyPurpose::batch_signing);
  const auto retired =
      retire_key(base, utc("2026-06-01T00:00:00Z"), kDevelopmentRetirementGraceSeconds).value();
  const auto revoked = revoke_key(retired, utc("2026-09-01T00:00:00Z"), utc("2026-08-01T00:00:00Z"),
                                  "key_compromise")
                           .value();
  ASSERT_EQ(revoked.status, KeyStatus::revoked);
  ASSERT_TRUE(revoked.retirement.has_value());
  const auto retired_trust = test::registry_of({retired});
  const auto revoked_trust = test::registry_of({revoked});

  // Submission inside the retirement grace: the retired key is accepted, the revoked one is not.
  EXPECT_EQ(
      check(policy, retired_trust, signature, test::submission_at("2026-06-01T12:00:00Z")).reason,
      ReasonCode::key_retired_within_grace);
  const auto refused =
      check(policy, revoked_trust, signature, test::submission_at("2026-06-01T12:00:00Z"));
  EXPECT_EQ(refused.status, Status::failed);
  EXPECT_EQ(refused.reason, ReasonCode::key_revoked);

  // Anchored while the key was acceptable and before the revocation took effect: a warning.
  const auto early = check(policy, revoked_trust, signature, anchored("2026-06-01T12:00:00Z"));
  EXPECT_EQ(early.status, Status::warning);
  EXPECT_EQ(early.reason, ReasonCode::key_revoked_later);

  // Anchored after the grace ended but before the revocation took effect. Retired alone, this is
  // unverifiable; the later revocation must not turn it into a warning.
  const auto retired_only =
      check(policy, retired_trust, signature, anchored("2026-07-01T00:00:00Z"));
  EXPECT_EQ(retired_only.status, Status::unverifiable);
  EXPECT_EQ(retired_only.reason, ReasonCode::key_validity_unproven);
  const auto retired_then_revoked =
      check(policy, revoked_trust, signature, anchored("2026-07-01T00:00:00Z"));
  EXPECT_EQ(retired_then_revoked.status, Status::unverifiable);
  EXPECT_EQ(retired_then_revoked.reason, ReasonCode::key_validity_unproven);

  // The revocation boundary is exclusive: anchored at effective_from_utc is not "before" it.
  const auto at_effect = check(policy, revoked_trust, signature, anchored("2026-08-01T00:00:00Z"));
  EXPECT_EQ(at_effect.status, Status::failed);
  EXPECT_EQ(at_effect.reason, ReasonCode::key_revoked);

  // The same for an expired key (valid until 30 June, no trusted current time) revoked later.
  const auto expiring =
      test::test_key_record("p", KeyPurpose::batch_signing, utc("2026-06-30T00:00:00Z"));
  const auto expired_revoked = revoke_key(expiring, utc("2026-09-01T00:00:00Z"),
                                          utc("2026-08-01T00:00:00Z"), "key_compromise")
                                   .value();
  const auto expired_then_revoked = check(policy, test::registry_of({expired_revoked}), signature,
                                          anchored("2026-07-15T00:00:00Z"));
  EXPECT_EQ(expired_then_revoked.status, Status::unverifiable);
  EXPECT_EQ(expired_then_revoked.reason, ReasonCode::key_validity_unproven);
  const auto before_expiry = check(policy, test::registry_of({expired_revoked}), signature,
                                   anchored("2026-06-15T00:00:00Z"));
  EXPECT_EQ(before_expiry.status, Status::warning);
  EXPECT_EQ(before_expiry.reason, ReasonCode::key_revoked_later);
}

// Report v1: a gap is never a pass (prompt 2A section 9 item 11), whether or not the source
// declared it and whether or not the caller allows warnings.
TEST(Verdict, AGapIsNeverAPass) {
  const VerificationItem ok{"s", "c", Status::verified, ReasonCode::link_verified, ""};
  const VerificationItem declared{"s", "record_chain", Status::warning,
                                  ReasonCode::sequence_gap_declared, ""};
  const VerificationItem undeclared{"s", "record_chain", Status::unverifiable,
                                    ReasonCode::sequence_gap_undeclared, ""};
  const VerificationItem duplicate{"s", "record_chain", Status::warning, ReasonCode::duplicate, ""};
  EXPECT_EQ(decide_verdict({ok, declared}, false), Verdict::incomplete);
  EXPECT_EQ(decide_verdict({ok, declared}, true), Verdict::incomplete);
  EXPECT_EQ(decide_verdict({ok, undeclared}, true), Verdict::incomplete);
  // Other warnings still pass when the caller allows warnings.
  EXPECT_EQ(decide_verdict({ok, duplicate}, true), Verdict::pass);
}

TEST(Verdict, RulesOfReportV1) {
  const VerificationItem ok{"s", "c", Status::verified, ReasonCode::signature_valid, ""};
  const VerificationItem warn{"s", "c", Status::warning, ReasonCode::duplicate, ""};
  const VerificationItem unknown{"s", "c", Status::unverifiable, ReasonCode::key_untrusted, ""};
  const VerificationItem bad{"s", "c", Status::failed, ReasonCode::hash_mismatch, ""};
  EXPECT_EQ(decide_verdict({ok}, false), Verdict::pass);
  EXPECT_EQ(decide_verdict({}, false), Verdict::incomplete);
  EXPECT_EQ(decide_verdict({ok, warn}, false), Verdict::incomplete);
  EXPECT_EQ(decide_verdict({ok, warn}, true), Verdict::pass);
  EXPECT_EQ(decide_verdict({ok, unknown}, true), Verdict::incomplete);
  EXPECT_EQ(decide_verdict({ok, unknown, bad}, true), Verdict::fail);
}

TEST(Report, CanonicalJsonIsOrderIndependent) {
  const VerificationItem a{"a", "c", Status::verified, ReasonCode::signature_valid, ""};
  const VerificationItem b{"b", "c", Status::failed, ReasonCode::hash_mismatch, "detail"};
  const auto context =
      report_context(test::test_policy(), test::submission_at("2026-06-01T00:00:00Z"));
  const auto first = canonical_report(make_report(context, {a, b})).value();
  const auto second = canonical_report(make_report(context, {b, a})).value();
  EXPECT_EQ(first, second);
  EXPECT_NE(first.find("\"verdict\":\"fail\""), std::string::npos) << first;
  EXPECT_NE(first.find("\"verification_time_utc\":\"2026-06-01T00:00:00Z\""), std::string::npos);
}

}  // namespace
}  // namespace agentforge::evidence
