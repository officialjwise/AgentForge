#include "agentforge/forensics/verification.hpp"

#include <algorithm>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/forensics/disposition.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/placement.hpp"
#include "vault_fixture.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::to_decimal;
using evidence::Verdict;
using testing::because;
using testing::kTenantA;
using testing::kTenantB;
using testing::SimulatedSource;
using testing::why;

/// Two signed batches and an unsigned one.
class VerificationTest : public testing::VaultFixture {
 protected:
  void SetUp() override {
    VaultFixture::SetUp();
    source_.produce(6);
    expect_accepted(source_, source_.batch(1, 3, 1));
    expect_accepted(source_, source_.batch(4, 6, 2));
    plain_.produce(2);
    expect_accepted(plain_, plain_.unsigned_batch(1, 2, 3));
  }
  [[nodiscard]] TenantVerification verify(
      VerificationScope scope = VerificationScope::logs_and_objects) {
    const auto verified = verify_tenant(*vault_, std::string(kTenantA), scope, actor());
    EXPECT_TRUE(verified) << why(verified);
    return verified ? verified.value() : TenantVerification{};
  }
  [[nodiscard]] static JsonValue report_of(const TenantVerification& verified) {
    const auto report = evidence::parse_json(verified.report);
    EXPECT_TRUE(report);
    EXPECT_EQ(text(report.value(), "verdict"), evidence::to_string(verified.verdict));
    return report.value();
  }
  [[nodiscard]] static std::string count(const JsonValue& report, std::string_view name) {
    const auto* objects = report.find("objects");
    return objects->is_null() ? "none" : text(*objects, name);
  }
  void change_byte(const std::string& path) {
    auto content = files_->content(path);
    content[content.size() / 2] = static_cast<char>(content[content.size() / 2] ^ 0x01);
    files_->overwrite(path, content);
  }
  [[nodiscard]] const HeldBatch& batch(std::uint32_t number) {
    return *ledger().batch(SimulatedSource::batch_id(number));
  }

  SimulatedSource source_;
  SimulatedSource plain_{{.source_id = "col-1", .nonce_digit = 'b'}};
};

// A program that keeps a tenant open verifies it under one lock: nobody writes between the
// opening, the verification and what the program records about the files afterwards.
TEST_F(VerificationTest, AnOpenStoreIsVerifiedUnderTheLockOfItsCaller) {
  const std::string tenant(kTenantA);
  const auto lock = vault_->lock_tenant(tenant);
  ASSERT_TRUE(lock) << why(lock);
  // Whoever takes the lock itself would wait in vain.
  const auto waits = TenantStore::open(*vault_, tenant);
  ASSERT_FALSE(waits);
  EXPECT_EQ(waits.error().code, VaultErrorCode::lock_timeout);
  const auto custody_before = bodies(layout().custody).size();

  const auto opened = TenantStore::open_locked(*vault_, tenant);
  ASSERT_TRUE(opened) << why(opened);
  EXPECT_EQ(opened.value()->ledger().log().head(), store().ledger().log().head());
  const auto verified =
      verify_open_tenant(*opened.value(), VerificationScope::logs_and_objects, actor());

  ASSERT_TRUE(verified) << why(verified);
  EXPECT_EQ(verified.value().verdict, Verdict::pass);
  const auto report = report_of(verified.value());
  EXPECT_EQ(count(report, "originals"), "3");
  EXPECT_EQ(count(report, "envelopes"), "8");
  EXPECT_EQ(count(report, "signatures"), "2");
  EXPECT_EQ(count(report, "problem_count"), "0");
  const auto records = bodies(layout().custody);
  ASSERT_EQ(records.size(), custody_before + 1);
  EXPECT_EQ(text(records.back(), "action"), "verification");
  EXPECT_EQ(text(records.back(), "custody_id"), verified.value().custody_id);
  EXPECT_EQ(text(*records.back().find("details"), "verdict"), "pass");
}

// The same checks as for a store that is opened for the verification alone: nothing is lost.
TEST_F(VerificationTest, AnOpenStoreIsHeldAgainstTheSameChecks) {
  const std::string tenant(kTenantA);
  const auto usual = report_of(verify());
  {
    const auto lock = vault_->lock_tenant(tenant);
    ASSERT_TRUE(lock) << why(lock);
    const auto opened = TenantStore::open_locked(*vault_, tenant);
    ASSERT_TRUE(opened) << why(opened);
    const auto verified =
        verify_open_tenant(*opened.value(), VerificationScope::logs_and_objects, actor());
    ASSERT_TRUE(verified) << why(verified);
    const auto kept_open = report_of(verified.value());
    // One custody record lies between the two, and it is counted. Everything else is the same.
    EXPECT_EQ(evidence::canonicalize(*kept_open.find("objects")).value(),
              evidence::canonicalize(*usual.find("objects")).value());
    EXPECT_EQ(evidence::canonicalize(*kept_open.find("logs")->find("evidence")).value(),
              evidence::canonicalize(*usual.find("logs")->find("evidence")).value());
  }
  // A stored object that changed is found by both in the same way.
  change_byte(files_->files_under(layout().acquired).front());
  const auto usual_now = verify();
  EXPECT_EQ(usual_now.verdict, Verdict::fail);
  const auto lock = vault_->lock_tenant(tenant);
  ASSERT_TRUE(lock) << why(lock);
  const auto opened = TenantStore::open_locked(*vault_, tenant);
  ASSERT_TRUE(opened) << why(opened);
  const auto verified =
      verify_open_tenant(*opened.value(), VerificationScope::logs_and_objects, actor());
  ASSERT_TRUE(verified) << why(verified);
  EXPECT_EQ(verified.value().verdict, Verdict::fail);
  EXPECT_EQ(count(report_of(verified.value()), "problem_count"),
            count(report_of(usual_now), "problem_count"));
}

// In steps it is the same check, also when the lock is free in between and a batch arrives then.
TEST_F(VerificationTest, InStepsItFindsTheSameAndLeavesWhatArrivesToTheNextTime) {
  const auto usual = report_of(verify());
  auto opened = TenantStore::open(*vault_, std::string(kTenantA));
  ASSERT_TRUE(opened) << why(opened);
  auto& kept = *opened.value();
  std::unique_ptr<SteppedVerification> stepped;
  {
    const auto lock = kept.lock_current();
    ASSERT_TRUE(lock) << why(lock);
    stepped = std::make_unique<SteppedVerification>(kept, VerificationScope::logs_and_objects);
  }
  std::size_t steps = 0;
  for (bool more = true; more; ++steps) {
    const auto lock = kept.lock_current();
    ASSERT_TRUE(lock) << why(lock);
    const auto step = stepped->step();
    ASSERT_TRUE(step) << why(step);
    more = step.value();
    ASSERT_LT(steps, 100U);
  }
  EXPECT_GT(steps, 3U) << "one for each batch, and the one that finds none";
  const auto lock = kept.lock_current();
  ASSERT_TRUE(lock) << why(lock);
  const auto verified = stepped->finish(actor());
  ASSERT_TRUE(verified) << why(verified);
  EXPECT_EQ(verified.value().verdict, Verdict::pass);
  const auto report = report_of(verified.value());
  EXPECT_EQ(evidence::canonicalize(*report.find("objects")).value(),
            evidence::canonicalize(*usual.find("objects")).value());
  EXPECT_EQ(evidence::canonicalize(*report.find("logs")->find("evidence")).value(),
            evidence::canonicalize(*usual.find("logs")->find("evidence")).value());
}

TEST_F(VerificationTest, EverythingThatArrivedIsReadAndCounted) {
  const auto custody_before = store().custody().log().head().position;

  const auto verified = verify();

  EXPECT_EQ(verified.verdict, Verdict::pass);
  const auto report = report_of(verified);
  EXPECT_EQ(count(report, "originals"), "3");
  EXPECT_EQ(count(report, "envelopes"), "8");
  EXPECT_EQ(count(report, "signatures"), "2");
  EXPECT_EQ(count(report, "unsigned_batches"), "1");
  EXPECT_EQ(count(report, "originals_disposed"), "0");
  EXPECT_EQ(count(report, "problem_count"), "0");
  EXPECT_EQ(count(report, "bytes"), to_decimal(batch(1).acquired.bytes + batch(1).envelopes.bytes +
                                               batch(2).acquired.bytes + batch(2).envelopes.bytes +
                                               batch(3).acquired.bytes + batch(3).envelopes.bytes));
  EXPECT_TRUE(report.find("error")->is_null());
  EXPECT_EQ(text(*report.find("logs")->find("evidence"), "entries"),
            to_decimal(store().ledger().log().head().position));

  // The custody record names the report by its hash.
  ASSERT_TRUE(store().refresh());
  EXPECT_EQ(store().custody().log().head().position, custody_before + 1);
  auto records = bodies(layout().custody);
  EXPECT_EQ(text(records.back(), "action"), "verification");
  EXPECT_EQ(text(records.back(), "custody_id"), verified.custody_id);
  const auto& details = *records.back().find("details");
  EXPECT_EQ(text(details, "verdict"), "pass");
  EXPECT_EQ(text(details, "report_hash"),
            object_hash(evidence::as_bytes(verified.report)).value().to_string());
}

TEST_F(VerificationTest, TheLogsAloneAreVerifiedWithoutReadingAnObject) {
  change_byte(store().acquired().path_of(batch(1).acquired.hash));

  const auto logs = verify(VerificationScope::logs);
  EXPECT_EQ(logs.verdict, Verdict::pass);
  EXPECT_TRUE(report_of(logs).find("objects")->is_null());

  EXPECT_EQ(verify().verdict, Verdict::fail);
}

TEST_F(VerificationTest, AChangedObjectFailsAndNamesItsBatch) {
  change_byte(store().acquired().path_of(batch(2).acquired.hash));
  change_byte(store().derived().path_of(batch(3).envelopes.hash));

  const auto verified = verify();

  EXPECT_EQ(verified.verdict, Verdict::fail);
  const auto report = report_of(verified);
  EXPECT_EQ(count(report, "problem_count"), "2");
  EXPECT_EQ(count(report, "originals"), "2");
  // The envelopes of batch 2 are still those that were signed.
  EXPECT_EQ(count(report, "signatures"), "2");
  EXPECT_EQ(count(report, "envelopes"), "6");
  const auto& problems = *report.find("objects")->find("problems")->if_array();
  ASSERT_EQ(problems.size(), 2U);
  EXPECT_EQ(text(problems[0], "batch_id"), SimulatedSource::batch_id(2));
  EXPECT_EQ(text(problems[1], "batch_id"), SimulatedSource::batch_id(3));
  // The verdict is in the custody ledger too.
  EXPECT_EQ(text(*bodies(layout().custody).back().find("details"), "verdict"), "fail");
}

TEST_F(VerificationTest, StatementsOfALossAreReadLikeBatches) {
  expect_accepted(plain_, plain_.unsigned_batch(9, 9, 4, SequenceRange{.first = 3, .last = 4}));
  EXPECT_EQ(count(report_of(verify()), "originals"), "4");

  const auto& arrived = ledger().acquisitions().back();
  EXPECT_EQ(arrived.batch_id, SimulatedSource::batch_id(4));
  change_byte(store().acquired().path_of(arrived.object));
  EXPECT_EQ(verify().verdict, Verdict::fail);
}

TEST_F(VerificationTest, ADisposedOriginalIsCountedAndItsEnvelopesStayVerified) {
  auto policy = default_tenant_policy(kTenantA);
  policy.retain_for_seconds = 1;
  ASSERT_TRUE(vault_->set_policy(policy, actor(), because("a test", "CHG-1")));
  sources_->advance(1);
  const auto disposed = dispose_original(store(),
                                         {.batch_id = SimulatedSource::batch_id(1),
                                          .reason = "its period has ended",
                                          .approval_id = "apr_01j0000000e008000000000001"},
                                         actor());
  ASSERT_TRUE(disposed) << why(disposed);
  ASSERT_EQ(disposed.value().refusal, "");

  const auto verified = verify();

  EXPECT_EQ(verified.verdict, Verdict::pass);
  const auto report = report_of(verified);
  EXPECT_EQ(count(report, "originals"), "2");
  EXPECT_EQ(count(report, "originals_disposed"), "1");
  EXPECT_EQ(count(report, "signatures"), "2");
  EXPECT_EQ(count(report, "envelopes"), "8");
}

TEST_F(VerificationTest, AMissingObjectOrAChangedLogFailsWithoutARecord) {
  const auto path = store().derived().path_of(batch(1).envelopes.hash);
  ingestor_.reset();
  ASSERT_TRUE(files_->remove(path));
  const auto missing = verify();
  EXPECT_EQ(missing.verdict, Verdict::fail);
  EXPECT_EQ(missing.custody_id, "");
  EXPECT_EQ(text(*report_of(missing).find("error"), "code"), "log_corrupt");

  for (const auto& directory : {layout().custody, layout().ledger, layout().rejections}) {
    const auto files = files_->files_under(directory);
    if (files.empty() || files_->content(files.front()).empty()) {
      continue;
    }
    const auto intact = files_->content(files.front());
    change_byte(files.front());
    EXPECT_EQ(verify().verdict, Verdict::fail) << directory;
    files_->overwrite(files.front(), intact);
  }
}

TEST_F(VerificationTest, WhatAWriterDidNotFinishIsIncompleteAndNotRepaired) {
  const auto file = files_->files_under(layout().ledger).back();
  ingestor_.reset();
  files_->overwrite(file, files_->content(file) + R"({"body":{"entry_type":"batch_acc)");
  const auto before = files_->fingerprint();

  const auto verified = verify();

  EXPECT_EQ(verified.verdict, Verdict::incomplete);
  EXPECT_EQ(verified.custody_id, "");
  EXPECT_EQ(files_->fingerprint(), before);
}

TEST_F(VerificationTest, WithoutALookThereIsNoVerdict) {
  const auto error = [this](const std::string& tenant) {
    const auto verified =
        verify_tenant(*vault_, tenant, VerificationScope::logs_and_objects, actor());
    EXPECT_FALSE(verified);
    return verified ? VaultErrorCode::internal_error : verified.error().code;
  };
  EXPECT_EQ(error("tnt_01j0000000e00800000000000z"), VaultErrorCode::not_found);
  const auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  EXPECT_EQ(error(std::string(kTenantA)), VaultErrorCode::lock_timeout);
}

// ---- A ledger that its own writer forged ----------------------------------------------------

/// Whoever holds the ledger's key can append entries that chain and are signed. These tests write
/// such entries for objects that are not what the source sent.
class ForgedLedgerTest : public testing::VaultFixture {
 protected:
  void SetUp() override {
    VaultFixture::SetUp();
    source_.produce(5);
    expect_accepted(source_, source_.batch(1, 3, 1));
    for (const auto& body : bodies(layout().ledger)) {
      auto members = *body.if_object();
      std::erase_if(members, [](const evidence::JsonMember& member) {
        return member.name == "entry_type" || member.name == "recorded_at_utc" ||
               member.name == "salt";
      });
      group_.push_back({.type = text(body, "entry_type"), .members = JsonValue(members)});
      if (group_.back().type == "batch_accepted") {
        group_.erase(group_.begin(), group_.end() - 1);
      }
    }
    const auto& held = *ledger().batch(SimulatedSource::batch_id(1));
    original_ = read(store().acquired(), held.acquired);
    stored_ = read_held(store().derived(), held).value();
    // The next vault has the same tenants and has seen nothing.
    sources_ = std::make_unique<testing::TestSources>();
    build(testing::init_request());
  }
  [[nodiscard]] static std::string read(const ObjectStore& objects, const StoredObject& object) {
    const auto bytes = objects.get(object.hash, object.bytes).value();
    return {bytes.begin(), bytes.end()};
  }
  static void name_object(LedgerDraft& draft, const std::string& prefix,
                          const StoredObject& object) {
    draft.members.set(prefix + "_hash", object.hash.to_string());
    draft.members.set(prefix + "_bytes", to_decimal(object.bytes));
  }
  /// Writes the objects and the entries that name them, and gives the only problem found.
  [[nodiscard]] std::string problem_of_forgery() {
    const auto put = [this](ObjectStore& objects, const std::string& bytes) {
      return objects.put(evidence::as_bytes(bytes), store().temporary_name().value()).value();
    };
    name_object(group_.front(), "acquired_object", put(store().acquired(), original_));
    name_object(group_.back(), "derived_object",
                put(store().derived(), encode_derived_batch(stored_).value()));
    group_.back().members.set("accepted_position",
                              to_decimal(store().ledger().log().head().position + 1));
    const auto written = store().ledger().append(group_, sources_->clock.now_utc());
    EXPECT_TRUE(written) << why(written);
    const auto report = verify_objects(store());
    EXPECT_TRUE(report) << why(report);
    if (!report || report.value().problems.size() != 1) {
      ADD_FAILURE() << "expected one problem";
      return "";
    }
    signatures_ = report.value().signatures;
    return report.value().problems.front().what;
  }

  SimulatedSource source_;
  std::vector<LedgerDraft> group_;
  std::string original_;
  DerivedBatch stored_;
  std::uint64_t signatures_ = 0;
};

TEST_F(ForgedLedgerTest, TheUnchangedGroupVerifies) {
  EXPECT_EQ(group_.size(), 5U);
  ASSERT_EQ(encode_derived_batch(stored_).value().empty(), false);
  name_object(group_.front(), "acquired_object",
              store()
                  .acquired()
                  .put(evidence::as_bytes(original_), store().temporary_name().value())
                  .value());
  const auto text_of_derived = encode_derived_batch(stored_).value();
  name_object(group_.back(), "derived_object",
              store()
                  .derived()
                  .put(evidence::as_bytes(text_of_derived), store().temporary_name().value())
                  .value());
  group_.back().members.set("accepted_position",
                            to_decimal(store().ledger().log().head().position + 1));
  ASSERT_TRUE(store().ledger().append(group_, sources_->clock.now_utc()));
  const auto report = verify_objects(store());
  ASSERT_TRUE(report) << why(report);
  EXPECT_TRUE(report.value().verified());
  EXPECT_EQ(report.value().signatures, 1U);
}

TEST_F(ForgedLedgerTest, AnotherSignatureDoesNotHold) {
  auto& value = stored_.manifest->signature.value;
  value[5] = value[5] == 'A' ? 'B' : 'A';
  EXPECT_EQ(problem_of_forgery(), "the signature does not hold for the stored records");
  EXPECT_EQ(signatures_, 0U);
}

TEST_F(ForgedLedgerTest, AnotherManifestIsNotTheOneTheLedgerNames) {
  stored_.manifest = source_.sign(source_.part(4, 5), 1);
  EXPECT_EQ(problem_of_forgery(), "the stored manifest is not the one the ledger names");
}

TEST_F(ForgedLedgerTest, AnOriginalOfAnotherBatchIsFound) {
  const auto others = source_.part(4, 5);
  original_ = encode_signed_batch(source_.sign(others, 1), others, source_.nonce()).value();
  EXPECT_EQ(problem_of_forgery(), "the original does not hold the manifest the ledger names");
}

TEST_F(ForgedLedgerTest, AnotherEnvelopeIsNotTheOneItsEntryNames) {
  stored_.records[1].envelope.set("collector_version", "2.0.0");
  EXPECT_EQ(problem_of_forgery(), "1 envelopes are not those the ledger names");
}

}  // namespace
}  // namespace agentforge::forensics
