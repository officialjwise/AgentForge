#include "agentforge/forensics/registry.hpp"

#include <cstdint>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/retention_policy.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::testing::test_key;
using evidence::testing::utc;
using testing::kTenantA;
using testing::kTenantB;
using testing::why;

const evidence::UtcTime kNow = utc("2026-03-01T12:00:00Z");
const evidence::UtcTime kBefore = utc("2026-03-01T11:59:59Z");

[[nodiscard]] JsonValue event_body(const RegistryEvent& event,
                                   const std::string& change_ref = "ADR-0040",
                                   evidence::UtcTime at = kNow) {
  return JsonValue::object(
      {{"event_type", event.type},
       {"recorded_at_utc", evidence::format_utc(at)},
       {"actor", actor_to_json(vault_actor("golden-vault"))},
       {"reason", "test"},
       {"change_ref", change_ref.empty() ? JsonValue(nullptr) : JsonValue(change_ref)},
       {"details", event.details}});
}

class RegistryStateTest : public ::testing::Test {
 protected:
  void SetUp() override {
    accept(vault_created_event(evidence::Sha256Digest{}));
    accept(key_registered_event(collector_key("k1", "collector-1")));
  }
  void accept(const RegistryEvent& event, evidence::UtcTime at = kNow) {
    const auto applied = state_.apply(event_body(event, "ADR-0040", at));
    EXPECT_TRUE(applied) << why(applied);
  }
  void refuse(const RegistryEvent& event, evidence::UtcTime at = kNow) {
    const auto applied = state_.apply(event_body(event, "ADR-0040", at));
    ASSERT_FALSE(applied);
    EXPECT_EQ(applied.error().code, VaultErrorCode::registry_invalid);
  }
  [[nodiscard]] static evidence::KeyRecord collector_key(std::string_view label,
                                                         const std::string& collector) {
    return evidence::make_key_record(
               test_key(label).public_key().value(), evidence::KeyPurpose::batch_signing,
               evidence::KeyOwnerType::collector, collector, kNow, std::nullopt, true)
        .value();
  }
  [[nodiscard]] static EnrollmentRecord collector(std::uint64_t version = 1) {
    EnrollmentRecord record;
    record.submitter_id = "collector-1";
    record.version = version;
    record.tenant_id = kTenantA;
    record.certificate_spki_sha256 = std::string(testing::kSpki);
    record.signing_key_ids = {collector_key("k1", "collector-1").key_id};
    record.source_ids = {"src-a", "src-b"};
    record.enrolled_at_utc = kNow;
    return record;
  }
  [[nodiscard]] static RegistryEvent enrolled(const EnrollmentRecord& record) {
    return enrollment_changed_event(record).value();
  }

  RegistryState state_{"golden-vault"};
};

TEST_F(RegistryStateTest, CreationIsTheFirstEventAndOnlyTheFirst) {
  refuse(vault_created_event(evidence::Sha256Digest{}));
  RegistryState empty("golden-vault");
  EXPECT_FALSE(empty.apply(event_body(key_registered_event(collector_key("k1", "c")))));
}

TEST_F(RegistryStateTest, EnrollmentsGoUpOneVersionAtATimeAndStayInTheirTenant) {
  accept(enrolled(collector()));
  ASSERT_NE(state_.enrollment(SubmitterType::collector, "collector-1"), nullptr);
  EXPECT_EQ(state_.enrollment(SubmitterType::service, "collector-1"), nullptr);
  EXPECT_EQ(state_.tenants(), std::vector<std::string>{std::string(kTenantA)});

  refuse(enrolled(collector(1)));
  refuse(enrolled(collector(3)));
  auto moved = collector(2);
  moved.tenant_id = kTenantB;
  refuse(enrolled(moved));
  auto redated = collector(2);
  redated.enrolled_at_utc = evidence::add_seconds(kNow, 1);
  refuse(enrolled(redated));
  auto foreign_key = collector(2);
  foreign_key.signing_key_ids = {collector_key("k2", "collector-1").key_id};
  refuse(enrolled(foreign_key));

  auto revoked = collector(2);
  revoked.status = EnrollmentStatus::revoked;
  accept(enrolled(revoked));
  refuse(enrolled(collector(3)));
}

TEST_F(RegistryStateTest, ASourceStaysWithTheTenantThatEnrolledIt) {
  EXPECT_FALSE(state_.ever_enrolled(kTenantA, "src-a"));
  accept(enrolled(collector()));
  auto replaced = collector(2);
  replaced.source_ids = {"src-c"};
  accept(enrolled(replaced));
  auto revoked = replaced;
  revoked.version = 3;
  revoked.status = EnrollmentStatus::revoked;
  accept(enrolled(revoked));
  for (const std::string_view source : {"src-a", "src-b", "src-c"}) {
    EXPECT_TRUE(state_.ever_enrolled(kTenantA, source)) << source;
    EXPECT_FALSE(state_.ever_enrolled(kTenantB, source)) << source;
  }
  EXPECT_FALSE(state_.ever_enrolled(kTenantA, "src-d"));
  EXPECT_FALSE(state_.ever_enrolled(kTenantA, "src"));
  EXPECT_FALSE(state_.ever_enrolled("", "src-a"));
}

TEST_F(RegistryStateTest, AnEnrollmentThatIsRefusedAddsNoSource) {
  accept(enrolled(collector()));
  auto moved = collector(2);
  moved.tenant_id = kTenantB;
  moved.source_ids = {"src-x"};
  refuse(enrolled(moved));
  auto foreign_key = collector(2);
  foreign_key.signing_key_ids = {collector_key("k2", "collector-1").key_id};
  foreign_key.source_ids = {"src-x"};
  refuse(enrolled(foreign_key));
  auto skipped = collector(3);
  skipped.source_ids = {"src-x"};
  refuse(enrolled(skipped));
  EXPECT_FALSE(state_.ever_enrolled(kTenantA, "src-x"));
  EXPECT_FALSE(state_.ever_enrolled(kTenantB, "src-x"));
  EXPECT_TRUE(state_.ever_enrolled(kTenantA, "src-a"));
}

TEST_F(RegistryStateTest, AServiceBringsNoSource) {
  const std::string service_id = "svc_01j0000000e008000000000005";
  const auto key =
      make_service_key(test_key("svc").public_key().value(), service_id, kNow, std::nullopt, true)
          .value();
  accept(service_key_registered_event(key));
  EnrollmentRecord service;
  service.submitter_type = SubmitterType::service;
  service.submitter_id = service_id;
  service.version = 1;
  service.signing_key_ids = {key.key_id};
  service.enrolled_at_utc = kNow;
  auto with_source = service;
  with_source.source_ids = {"src-x"};
  refuse(enrolled(with_source));
  auto with_tenant = with_source;
  with_tenant.tenant_id = kTenantA;
  refuse(enrolled(with_tenant));
  accept(enrolled(service));
  EXPECT_FALSE(state_.ever_enrolled(kTenantA, "src-x"));
  EXPECT_FALSE(state_.ever_enrolled("", "src-x"));
}

TEST_F(RegistryStateTest, AnotherCollectorsKeyIsRefused) {
  accept(key_registered_event(collector_key("k2", "collector-2")));
  auto record = collector();
  record.signing_key_ids = {collector_key("k2", "collector-2").key_id};
  refuse(enrolled(record));
}

TEST_F(RegistryStateTest, EnrollmentDocumentsAreStrict) {
  for (const auto& change : std::vector<std::pair<std::string, JsonValue>>{
           {"tenant_id", nullptr},
           {"tenant_id", "tnt_01J0000000E008000000000001"},
           {"source_ids", evidence::JsonArray{}},
           {"source_ids", evidence::JsonArray{JsonValue("b"), JsonValue("a")}},
           {"source_ids", evidence::JsonArray{JsonValue("a"), JsonValue("a")}},
           {"certificate_spki_sha256", nullptr},
           {"certificate_spki_sha256", "AAAA"},
           {"enrollment_version", "0"},
           {"enrollment_version", "01"},
           {"status", "paused"},
           {"submitter_type", "user"},
           {"submitter_id", "has space"},
           {"enrolled_at_utc", "2026-03-01T12:00:00.0Z"}}) {
    evidence::JsonObject members;
    const auto original = enrollment_to_json(collector());
    for (const auto& member : *original.if_object()) {
      members.push_back(
          member.name == change.first ? evidence::JsonMember{member.name, change.second} : member);
    }
    EXPECT_FALSE(decode_enrollment(JsonValue(std::move(members)))) << change.first;
  }
  EXPECT_TRUE(decode_enrollment(enrollment_to_json(collector())));
}

TEST_F(RegistryStateTest, AKeyMovesForwardOnly) {
  const auto active = collector_key("k1", "collector-1");
  refuse(key_registered_event(active));
  const auto retired = evidence::retire_key(active, kNow, 60).value();
  const auto revoked = evidence::revoke_key(retired, kNow, kNow, "suspected").value();
  accept(key_status_changed_event(retired));
  refuse(key_status_changed_event(retired));
  refuse(key_status_changed_event(active));
  accept(key_status_changed_event(revoked));
  refuse(key_status_changed_event(retired));
  EXPECT_EQ(state_.key(active.key_id)->status, evidence::KeyStatus::revoked);
  // The registration of a revoked key under its old name is refused as well.
  refuse(key_registered_event(active));
  refuse(key_status_changed_event(collector_key("unknown", "collector-1")));
}

TEST_F(RegistryStateTest, OnlyTheVaultOwnsItsPurposes) {
  const auto make = [](evidence::KeyPurpose purpose, evidence::KeyOwnerType owner,
                       const std::string& id) {
    return key_registered_event(evidence::make_key_record(test_key("k9").public_key().value(),
                                                          purpose, owner, id, kNow, std::nullopt,
                                                          true)
                                    .value());
  };
  refuse(make(evidence::KeyPurpose::custody_signing, evidence::KeyOwnerType::collector, "c"));
  refuse(make(evidence::KeyPurpose::custody_signing, evidence::KeyOwnerType::vault, "other"));
  refuse(make(evidence::KeyPurpose::batch_signing, evidence::KeyOwnerType::vault, "golden-vault"));
  accept(
      make(evidence::KeyPurpose::custody_signing, evidence::KeyOwnerType::vault, "golden-vault"));
}

TEST_F(RegistryStateTest, PoliciesFollowOneAnotherAndAreNeverBackdated) {
  PolicyVersion first{.version = 1, .hash = {}, .effective_from_utc = kNow};
  accept(policy_changed_event(kTenantA, first, std::nullopt));
  PolicyVersion second{
      .version = 2, .hash = {}, .effective_from_utc = evidence::add_seconds(kNow, 100)};
  refuse(policy_changed_event(kTenantA, second, std::nullopt));
  refuse(policy_changed_event(kTenantA, first, first.hash));
  auto backdated = second;
  backdated.effective_from_utc = kBefore;
  refuse(policy_changed_event(kTenantA, backdated, first.hash));
  accept(policy_changed_event(kTenantA, second, first.hash));
  EXPECT_EQ(state_.policy_at(kTenantA, kNow)->version, 1U);
  EXPECT_EQ(state_.policy_at(kTenantA, evidence::add_seconds(kNow, 99))->version, 1U);
  EXPECT_EQ(state_.policy_at(kTenantA, evidence::add_seconds(kNow, 100))->version, 2U);
  // A clock that went back does not leave the tenant without a policy.
  EXPECT_EQ(state_.policy_at(kTenantA, kBefore)->version, 1U);
  EXPECT_EQ(state_.policy_at(kTenantB, kNow), nullptr);
  // A policy change without a change_ref is refused.
  PolicyVersion third{.version = 3, .hash = {}, .effective_from_utc = second.effective_from_utc};
  EXPECT_FALSE(state_.apply(event_body(policy_changed_event(kTenantA, third, second.hash), "")));
}

TEST_F(RegistryStateTest, ServiceKeysEndEarlierOrAreRevoked) {
  const std::string service = "svc_01j0000000e008000000000005";
  auto key = make_service_key(test_key("svc").public_key().value(), service, kNow,
                              evidence::add_seconds(kNow, 1'000), true)
                 .value();
  accept(service_key_registered_event(key));
  refuse(service_key_registered_event(key));
  auto later = key;
  later.valid_until_utc = evidence::add_seconds(kNow, 2'000);
  refuse(service_key_changed_event(later));
  auto endless = key;
  endless.valid_until_utc.reset();
  refuse(service_key_changed_event(endless));
  auto earlier = key;
  earlier.valid_until_utc = evidence::add_seconds(kNow, 500);
  accept(service_key_changed_event(earlier));
  auto revoked = earlier;
  revoked.revocation = ServiceKeyRevocation{.revoked_at_utc = kNow, .reason = "compromised"};
  accept(service_key_changed_event(revoked));
  refuse(service_key_changed_event(earlier));
  // One key never has two uses.
  refuse(key_registered_event(collector_key("svc", "collector-1")));
}

TEST_F(RegistryStateTest, AnUnknownEventIsNotSkipped) {
  refuse({.type = "something_new", .details = JsonValue::object({})});
}

TEST_F(RegistryStateTest, TheGoldenLogIsUnderstood) {
  std::ifstream file(std::string(AGENTFORGE_CONTRACTS_DIR) +
                     "/fixtures/evidence-log/bodies/registry.json");
  const std::string text((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
  const auto document = evidence::parse_json(text);
  ASSERT_TRUE(document);
  const auto* bodies = document.value().find("bodies")->if_array();
  ASSERT_NE(bodies, nullptr);
  // The golden log shows the form of every event and not a history that could have happened: its
  // hashes are made up. Every event must fail for such a reason and never for its form.
  RegistryState golden("golden-vault");
  std::size_t accepted = 0;
  for (const auto& body : *bodies) {
    const auto applied = golden.apply(body);
    if (applied) {
      ++accepted;
      continue;
    }
    EXPECT_EQ(applied.error().detail.find("missing"), std::string::npos) << why(applied);
    EXPECT_EQ(applied.error().detail.find(" is not a"), std::string::npos) << why(applied);
  }
  EXPECT_GE(accepted, 4U);
}

TEST(RetentionPolicyTest, DefaultsKeepEverythingAndRoundTrip) {
  const auto tenant = default_tenant_policy(kTenantA);
  EXPECT_FALSE(tenant.retain_for_seconds.has_value());
  for (const auto& policy : {default_vault_policy(), tenant}) {
    const auto decoded = decode_policy(policy_to_json(policy));
    ASSERT_TRUE(decoded) << why(decoded);
    EXPECT_EQ(decoded.value(), policy);
    EXPECT_TRUE(encode_policy(policy));
  }
  EXPECT_TRUE(check_policies(default_vault_policy(), tenant));
}

TEST(RetentionPolicyTest, ContradictionsAreRefused) {
  auto vault = default_vault_policy();
  vault.critical_percent = vault.warning_percent;
  EXPECT_FALSE(encode_policy(vault));
  vault = default_vault_policy();
  vault.tenant_bytes = 5;
  EXPECT_FALSE(encode_policy(vault));
  vault = default_vault_policy();
  vault.vault_bytes.reset();
  EXPECT_FALSE(encode_policy(vault));

  auto tenant = default_tenant_policy(kTenantA);
  tenant.retain_for_seconds = 0;
  EXPECT_FALSE(encode_policy(tenant));
  tenant = default_tenant_policy(kTenantA);
  tenant.scope = "tnt_wrong";
  EXPECT_FALSE(encode_policy(tenant));
  tenant = default_tenant_policy(kTenantA);
  tenant.tenant_bytes = kDefaultVaultBytes + 1;
  EXPECT_TRUE(encode_policy(tenant));
  EXPECT_FALSE(check_policies(default_vault_policy(), tenant));
  tenant = default_tenant_policy(kTenantA);
  tenant.warning_percent = 95;
  EXPECT_TRUE(encode_policy(tenant));
  EXPECT_FALSE(check_policies(default_vault_policy(), tenant));
}

}  // namespace
}  // namespace agentforge::forensics
