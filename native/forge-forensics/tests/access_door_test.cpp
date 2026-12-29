#include "agentforge/forensics/access_door.hpp"

#include <chrono>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/forensics/unattributed.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::access::AccessErrorCode;
using testing::because;
using testing::kCaseA;
using testing::kTenantA;
using testing::list_query;
using testing::why;

/// The vault's own registry says who may ask.
class AccessDoorTest : public testing::AccessFixture {
 protected:
  [[nodiscard]] static ServiceEnrollment service(std::vector<evidence::Ed25519PublicKey> keys) {
    return {.service_id = service_id(),
            .signing_keys = std::move(keys),
            .valid_until_utc = std::nullopt,
            .test_keys = true};
  }
  [[nodiscard]] static evidence::Ed25519PublicKey public_key(bool other = false) {
    return service_key(other).public_key().value();
  }
  [[nodiscard]] static std::string key_id(bool other = false) {
    return evidence::derive_key_id("ed25519", public_key(other)).value();
  }
  void enroll_service_with(std::vector<evidence::Ed25519PublicKey> keys) {
    const auto enrolled =
        enroll_service(*vault_, service(std::move(keys)), actor(), because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
  }
  [[nodiscard]] VaultErrorCode enroll_error(const ServiceEnrollment& request,
                                            const Justification& justification) {
    const auto enrolled = enroll_service(*vault_, request, actor(), justification);
    EXPECT_FALSE(enrolled);
    return enrolled ? VaultErrorCode::internal_error : enrolled.error().code;
  }
  [[nodiscard]] std::string question() {
    return document({.operation = "evidence.list", .query = list_query()});
  }
  /// The code of the refusal, or empty.
  [[nodiscard]] std::string answer_to(std::string_view document) {
    const auto received = receive_request(*vault_, document);
    EXPECT_NE(received.refusal.has_value(), received.call.has_value());
    return received.refusal.has_value() ? std::string(to_string(received.refusal->code)) : "";
  }
  [[nodiscard]] std::vector<JsonValue> without_tenant() const {
    return bodies(vault_->layout().unattributed_rejections());
  }
};

TEST_F(AccessDoorTest, AnEnrolledServiceIsHeard) {
  EXPECT_EQ(answer_to(question()), "caller_not_authenticated");
  enroll_service_with({public_key()});

  const auto text = question();
  const auto received = receive_request(*vault_, text);

  ASSERT_FALSE(received.refusal.has_value());
  EXPECT_EQ(received.tenant_id, kTenantA);
  EXPECT_EQ(received.call->context.case_id, kCaseA);
  EXPECT_EQ(received.call->context.caller->service_id, service_id());
  EXPECT_EQ(received.call->context.received_bytes, text.size());
  // One refusal is on record, and nothing about the request that counts.
  ASSERT_EQ(without_tenant().size(), 1U);
}

// Between the two the program opens the logs of the tenant.
TEST_F(AccessDoorTest, TheDeadlineOfACallCountsFromItsReceipt) {
  enroll_service_with({public_key()});
  register_scope(scope_of());
  const auto received_at = sources_->clock.now_utc();
  const auto in_time = receive_request(*vault_, question());
  const auto late = receive_request(*vault_, question());
  ASSERT_TRUE(in_time.call.has_value() && late.call.has_value());

  sources_->advance(kReleaseDeadlineSeconds - 1);
  const auto served = serve(*in_time.call);
  EXPECT_EQ(served.code(), "");
  EXPECT_EQ(served.answer.release_until,
            evidence::add_seconds(received_at, kReleaseDeadlineSeconds));

  sources_->advance(1);
  EXPECT_EQ(serve(*late.call).code(), "limit_exceeded");
  EXPECT_EQ(this->text(custody("access").back(), "phase"), "release_refused");
}

// A program that reads the request first and opens the vault afterwards says when it had the
// request. Freshness and the limit both count from then, so a slow opening neither expires a
// request that was fresh nor gains the call any time.
TEST_F(AccessDoorTest, AReceiptTimeThatIsGivenCountsForFreshnessAndForTheLimit) {
  enroll_service_with({public_key()});
  register_scope(scope_of());
  options_.deadline_seconds = 20;
  const auto received_at = sources_->clock.now_utc();
  const auto first = question();
  const auto second = question();
  const auto third = question();
  sources_->advance(11);  // Past the ten seconds that a request lives.

  EXPECT_EQ(answer_to(first), "request_expired") << "without a receipt time, now counts";
  const auto received = receive_request(*vault_, second, received_at);

  ASSERT_TRUE(received.call.has_value()) << received.refusal->detail;
  const auto served = serve(*received.call);
  EXPECT_EQ(served.code(), "");
  EXPECT_EQ(served.answer.release_until, evidence::add_seconds(received_at, 20));
  ASSERT_TRUE(finish(served));

  // Nine more seconds, and a call that was received twenty seconds ago is over its limit.
  const auto late = receive_request(*vault_, third, received_at);
  ASSERT_TRUE(late.call.has_value());
  sources_->advance(9);
  EXPECT_EQ(serve(*late.call).code(), "limit_exceeded");
}

// The limit that `access --time-limit-seconds` sets. What passed before the logs were open, the
// wait for the lock included, is part of it.
TEST_F(AccessDoorTest, AShorterLimitRefusesRecordsAndReleasesNothing) {
  enroll_service_with({public_key()});
  register_scope(scope_of());
  options_.deadline_seconds = 6;
  const auto received_at = sources_->clock.now_utc();
  const auto in_time = receive_request(*vault_, question());
  const auto late = receive_request(*vault_, question());
  ASSERT_TRUE(in_time.call.has_value() && late.call.has_value());

  sources_->advance(5);
  const auto served = serve(*in_time.call);
  EXPECT_EQ(served.code(), "");
  EXPECT_EQ(served.answer.release_until, evidence::add_seconds(received_at, 6));
  ASSERT_TRUE(finish(served));

  sources_->advance(1);
  const auto records = custody("access").size();
  const auto refused = serve(*late.call);
  EXPECT_EQ(refused.code(), "limit_exceeded");
  EXPECT_TRUE(refused.answer.result.is_null());
  EXPECT_FALSE(refused.answer.release_until.has_value());
  // One record, and it is the refusal: no release was begun.
  ASSERT_EQ(custody("access").size(), records + 1);
  EXPECT_EQ(this->text(custody("access").back(), "phase"), "release_refused");
  EXPECT_EQ(this->text(custody("access").back(), "outcome_code"), "limit_exceeded");
  EXPECT_TRUE(store().custody().state().open_releases().empty());

  // The tenant's lock is free, and the next call in time is served.
  EXPECT_TRUE(vault_->lock_tenant(kTenantA));
  const auto next = receive_request(*vault_, question());
  ASSERT_TRUE(next.call.has_value());
  EXPECT_EQ(serve(*next.call).code(), "");
}

// Two programs and one tenant: the second waits for the lock of the first.
TEST_F(AccessDoorTest, ALockIsNotWaitedForBeyondTheEndOfACall) {
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  vault_->wait_for_locks_until(std::chrono::steady_clock::now() + std::chrono::milliseconds(200));
  VaultErrorCode first = VaultErrorCode::internal_error;
  std::chrono::steady_clock::duration waited{};
  bool second = false;
  std::thread other([&] {
    const auto began = std::chrono::steady_clock::now();
    const auto refused = vault_->lock_tenant(kTenantA);
    waited = std::chrono::steady_clock::now() - began;
    first = refused ? VaultErrorCode::internal_error : refused.error().code;
    held.value().reset();
    // The end has passed: a free lock is still taken, at the first try.
    second = static_cast<bool>(vault_->lock_tenant(kTenantA));
  });
  other.join();
  EXPECT_EQ(first, VaultErrorCode::lock_timeout);
  EXPECT_GE(waited, std::chrono::milliseconds(150));
  EXPECT_LT(waited, std::chrono::milliseconds(3'000)) << "the usual wait is five seconds";
  EXPECT_TRUE(second);
}

// A long limit does not make a lock wait longer than it always did.
TEST_F(AccessDoorTest, ALongLimitDoesNotLengthenTheWaitForALock) {
  const auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  vault_->wait_for_locks_until(std::chrono::steady_clock::now() + std::chrono::seconds(30));
  VaultErrorCode code = VaultErrorCode::internal_error;
  std::chrono::steady_clock::duration waited{};
  std::thread other([&] {
    const auto began = std::chrono::steady_clock::now();
    const auto refused = vault_->lock_tenant(kTenantA);
    waited = std::chrono::steady_clock::now() - began;
    code = refused ? VaultErrorCode::internal_error : refused.error().code;
  });
  other.join();
  EXPECT_EQ(code, VaultErrorCode::lock_timeout);
  EXPECT_GE(waited, std::chrono::milliseconds(4'500));
  EXPECT_LT(waited, std::chrono::milliseconds(10'000));
}

TEST_F(AccessDoorTest, WhoDidNotAuthenticateIsOnRecordWithoutATenant) {
  const auto unknown = question();
  EXPECT_EQ(answer_to(unknown), "caller_not_authenticated");
  EXPECT_EQ(answer_to("{}"), "request_invalid");
  EXPECT_EQ(answer_to(""), "request_invalid");
  EXPECT_EQ(answer_to(std::string(kMaxRequestBytes + 1, ' ')), "request_invalid");

  const auto entries = without_tenant();
  ASSERT_FALSE(entries.empty());
  EXPECT_EQ(this->text(entries.front(), "channel"), "access");
  EXPECT_EQ(this->text(entries.front(), "reason"), "caller_not_authenticated");
  EXPECT_EQ(this->text(entries.front(), "received_hash"),
            object_hash(evidence::as_bytes(unknown)).value().to_string());
  // Nothing reached a tenant.
  EXPECT_TRUE(rejected("access").empty());
  EXPECT_TRUE(custody("access").empty());
}

TEST_F(AccessDoorTest, OnlyKeysOfAnActiveEnrollmentCount) {
  enroll_service_with({public_key(), public_key(true)});
  EXPECT_EQ(answer_to(question()), "");

  // Suspended, and active again.
  const auto set = [this](EnrollmentStatus status) {
    return set_enrollment_status(*vault_, SubmitterType::service, service_id(), status, actor(),
                                 because("a test"));
  };
  ASSERT_TRUE(set(EnrollmentStatus::suspended));
  EXPECT_EQ(answer_to(question()), "caller_not_authenticated");
  ASSERT_TRUE(set(EnrollmentStatus::active));
  EXPECT_EQ(answer_to(question()), "");

  // Replaced by the other key: the first one is registered still, and named by nothing.
  enroll_service_with({public_key(true)});
  EXPECT_EQ(answer_to(question()), "caller_not_authenticated");
  EXPECT_NE(vault_->registry().state().service_key(key_id()), nullptr);

  enroll_service_with({public_key()});
  EXPECT_EQ(answer_to(question()), "");
  ASSERT_TRUE(set(EnrollmentStatus::revoked));
  EXPECT_EQ(answer_to(question()), "caller_not_authenticated");
  EXPECT_EQ(enroll_error(service({public_key()}), because("again")),
            VaultErrorCode::already_registered);
}

TEST_F(AccessDoorTest, ARevokedKeyCountsNoMore) {
  enroll_service_with({public_key()});
  const auto revoke = [this](const std::string& id, const std::string& code) {
    return revoke_service_key(*vault_, id, code, actor(), because("a test"));
  };
  EXPECT_EQ(revoke(key_id(true), "key_compromised").error().code, VaultErrorCode::not_registered);
  EXPECT_EQ(revoke(key_id(), "Not a code").error().code, VaultErrorCode::invalid_argument);
  EXPECT_EQ(answer_to(question()), "");

  const auto revoked = revoke(key_id(), "key_compromised");
  ASSERT_TRUE(revoked) << why(revoked);
  EXPECT_EQ(revoked.value().revocation->reason, "key_compromised");
  EXPECT_EQ(answer_to(question()), "caller_not_authenticated");
  EXPECT_EQ(revoke(key_id(), "key_compromised").error().code, VaultErrorCode::already_registered);
}

TEST_F(AccessDoorTest, AKeyStopsAtItsEnd) {
  auto request = service({public_key()});
  request.valid_until_utc = evidence::add_seconds(sources_->clock.now_utc(), 60);
  ASSERT_TRUE(enroll_service(*vault_, request, actor(), because("a test")));
  EXPECT_EQ(answer_to(question()), "");
  sources_->advance(60);
  EXPECT_EQ(answer_to(question()), "caller_not_authenticated");
}

TEST_F(AccessDoorTest, AServiceNeedsAReasonAKeyAndItsOwnKeys) {
  EXPECT_EQ(enroll_error(service({public_key()}), {}), VaultErrorCode::invalid_argument);
  EXPECT_EQ(enroll_error(service({}), because("a test")), VaultErrorCode::invalid_argument);
  EXPECT_EQ(enroll_error(service({public_key(), public_key()}), because("a test")),
            VaultErrorCode::invalid_argument);
  auto wrong = service({public_key()});
  wrong.service_id = "col-1";
  EXPECT_EQ(enroll_error(wrong, because("a test")), VaultErrorCode::invalid_argument);
  // None of these left a key behind.
  EXPECT_TRUE(vault_->registry().state().service_keys().empty());

  enroll_service_with({public_key()});
  auto thief = service({public_key()});
  thief.service_id = service_id(true);
  EXPECT_FALSE(enroll_service(*vault_, thief, actor(), because("a test")));
  EXPECT_EQ(answer_to(question()), "");
}

TEST_F(AccessDoorTest, TestKeysNeedAVaultThatTakesThem) {
  auto request = testing::init_request();
  request.config.allow_test_keys = false;
  ingestor_.reset();
  vault_.reset();
  files_ = testing::new_file_system();
  ASSERT_TRUE(init_vault(*files_, std::move(request), sources_->get()));
  open_vault();
  EXPECT_EQ(enroll_error(service({public_key()}), because("a test")),
            VaultErrorCode::invalid_argument);
}

TEST_F(AccessDoorTest, ATenantTheVaultDoesNotHaveLooksLikeAnUnknownCase) {
  enroll_service_with({public_key()});
  const std::string stranger = "tnt_01j0000000e008000000000007";
  const auto received = receive_request(
      *vault_, document({.operation = "evidence.list", .query = list_query(), .tenant = stranger}));
  ASSERT_TRUE(received.call.has_value());
  EXPECT_EQ(received.tenant_id, stranger);

  const auto refused = refuse_unknown_tenant(*vault_, received.call->context);

  EXPECT_EQ(refused.refusal.code, AccessErrorCode::case_not_registered);
  EXPECT_FALSE(refused.refusal.registered_scope_version.has_value());
  EXPECT_TRUE(refused.recorded);
  const auto entries = without_tenant();
  ASSERT_EQ(entries.size(), 1U);
  EXPECT_EQ(text(entries.front(), "reason"), "case_not_registered");
}

TEST_F(AccessDoorTest, AServiceAsksAboutTheSourcesOfACaseOnly) {
  enroll_service_with({public_key()});
  const auto asked = document(confirmation());
  EXPECT_EQ(answer_to(asked), "");
  const auto with_case = [&asked](std::string_view value) {
    const auto named = R"("case_id":")" + std::string(kCaseA) + '"';
    auto changed = asked;
    EXPECT_NE(changed.find(named), std::string::npos);
    return changed.replace(changed.find(named), named.size(), R"("case_id":)" + std::string(value));
  };
  // Without a case it is no request, before anybody looks at who signed it.
  for (const std::string_view value : {R"("")", "null", R"("case")"}) {
    EXPECT_EQ(answer_to(with_case(value)), "request_invalid") << value;
  }
  // With another case it is one, and the signature does not belong to it.
  EXPECT_EQ(answer_to(with_case('"' + std::string(testing::kCaseB) + '"')),
            "caller_not_authenticated");
}

TEST_F(AccessDoorTest, TheAnswerToAStrangerRepeatsNothing) {
  const auto answer = encode_unauthenticated({.code = AccessErrorCode::request_expired,
                                              .detail = "for the operator only",
                                              .registered_scope_version = std::nullopt});
  ASSERT_TRUE(answer);
  EXPECT_EQ(answer.value(),
            R"({"access_id":null,"access_response_version":"1","attempt":null,"custody_id":null,)"
            R"("error":{"code":"request_expired","registered_scope_version":null},)"
            R"("operation":null,"result":null,"status":"refused"})"
            "\n");
  EXPECT_EQ(testing::schema_problem(evidence::parse_json(answer.value()).value(),
                                    "schemas/evidence-access/access-response.v1.schema.json"),
            "");
}

}  // namespace
}  // namespace agentforge::forensics
