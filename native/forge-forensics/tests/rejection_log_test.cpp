#include "agentforge/forensics/rejection_log.hpp"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "contract_files.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::why;

constexpr std::string_view kLogId = "rejections:test-vault:tnt_01j0000000e008000000000001";
constexpr std::uint64_t kRoomy = 1'000'000;

TEST(RejectionReasonsTest, TheTableIsTheContractsTable) {
  const auto file = testing::contract("schemas/evidence/rejection-reasons.json");
  const auto* reasons = file.find("reasons")->if_object();
  ASSERT_NE(reasons, nullptr);
  ASSERT_EQ(reasons->size(), kRejectionReasons.size());
  for (std::size_t index = 0; index < reasons->size(); ++index) {
    EXPECT_EQ((*reasons)[index].name, kRejectionReasons.at(index).name);
    EXPECT_EQ(*(*reasons)[index].value.find("quarantine")->if_bool(),
              kRejectionReasons.at(index).quarantine)
        << (*reasons)[index].name;
  }
  EXPECT_EQ(find_rejection_reason("something_else"), nullptr);
}

TEST(RejectionCountsTest, TheContractsExampleIsReadAsItIsMeant) {
  const auto golden = testing::contract("fixtures/evidence-log/bodies/rejections.json");
  RejectionCounts counts;
  for (const auto& body : *golden.find("bodies")->if_array()) {
    const auto applied = counts.apply(body);
    ASSERT_TRUE(applied) << why(applied);
  }
  EXPECT_EQ(counts.listed.at("equivocation"), 1U);
  EXPECT_EQ(counts.listed.at("request_expired"), 1U);
  EXPECT_EQ(counts.summarized.at("schema_invalid"), 41U);
  EXPECT_EQ(counts.summarized.at("vault_full"), 7U);
  EXPECT_FALSE(counts.listed.contains("vault_full"));
}

class RejectionLogTest : public ::testing::Test {
 protected:
  void SetUp() override {
    files_ = testing::new_file_system();
    ASSERT_TRUE(files_->create_directory(kDirectory));
    ASSERT_TRUE(files_->sync_directory("/lab"));
  }

  void open(RejectionLimits limits = {.quota_bytes = kRoomy}) {
    log_.reset();
    auto opened = RejectionLog::open(*files_, options(), limits);
    ASSERT_TRUE(opened) << why(opened);
    log_ = std::move(opened).value();
  }
  [[nodiscard]] static LogOptions options() {
    return {.kind = LogKind::rejections,
            .log_id = std::string(kLogId),
            .directory = kDirectory,
            .file_prefix = "segment-",
            .segment_bytes = kRoomy};
  }
  [[nodiscard]] static Refusal refusal(std::string_view reason = "schema_invalid",
                                       std::string_view submitter = "col-1") {
    Refusal made;
    made.reason = reason;
    made.submitter_id = submitter;
    made.session_id = std::string(32, 'c');
    made.received_bytes = 7;
    return made;
  }
  // Was it listed?
  bool record(const Refusal& made, std::int64_t second = 0) {
    const auto recorded = log_->record(made, at(second));
    EXPECT_TRUE(recorded) << why(recorded);
    return recorded && recorded.value().has_value();
  }
  [[nodiscard]] static evidence::UtcTime at(std::int64_t second) {
    return evidence::add_seconds(evidence::testing::utc("2026-03-01T12:00:00Z"), second);
  }
  [[nodiscard]] std::vector<JsonValue> bodies() const {
    std::vector<JsonValue> found;
    const auto opened = SegmentedLog::open(*files_, options(), [&found](const StoredEntry& stored) {
      found.push_back(stored.entry.body);
      return VaultResult<void>::success();
    });
    EXPECT_TRUE(opened);
    return found;
  }
  [[nodiscard]] static std::string text(const JsonValue& body, std::string_view name) {
    const auto* value = body.find(name)->if_string();
    return value == nullptr ? "null" : *value;
  }

  static constexpr const char* kDirectory = "/lab/log";
  std::unique_ptr<testing::MemoryFileSystem> files_;
  std::unique_ptr<RejectionLog> log_;
};

TEST_F(RejectionLogTest, AListedRefusalIsDurableAndSaysOnlyWhatIsKnown) {
  open();
  auto anonymous = refusal("unknown_collector", "");
  anonymous.session_id.clear();
  EXPECT_TRUE(record(anonymous));
  EXPECT_TRUE(record(refusal()));
  files_ = files_->after_power_loss();
  const auto kept = bodies();
  ASSERT_EQ(kept.size(), 2U);
  EXPECT_EQ(text(kept[0], "submitter_id"), "null");
  EXPECT_EQ(text(kept[0], "session_id"), "null");
  EXPECT_EQ(text(kept[0], "received_hash"), "null");
  EXPECT_EQ(text(kept[1], "submitter_id"), "col-1");
  EXPECT_EQ(text(kept[1], "received_bytes"), "7");
  open();
  EXPECT_EQ(log_->counts().listed.at("schema_invalid"), 1U);
}

TEST_F(RejectionLogTest, AFloodOfOneKindIsCountedAndHidesNoOther) {
  open();
  for (int count = 0; count < 100; ++count) {
    EXPECT_EQ(record(refusal(), count / 10), count < 10);
  }
  EXPECT_EQ(log_->waiting(), 90U);
  // Another reason and another submitter are still listed one by one.
  EXPECT_TRUE(record(refusal("signature_invalid"), 11));
  EXPECT_TRUE(record(refusal("schema_invalid", "col-2"), 11));
  const auto kept = bodies();
  ASSERT_EQ(kept.size(), 12U);
  EXPECT_EQ(text(kept[8], "detail"), "null");
  EXPECT_NE(text(kept[9], "detail").find("counted, not listed"), std::string::npos);
}

TEST_F(RejectionLogTest, TheNextIntervalBeginsWithTheSummaryOfTheLast) {
  open();
  for (int count = 0; count < 15; ++count) {
    static_cast<void>(record(refusal(), std::int64_t{2} * count));
  }
  EXPECT_FALSE(record(refusal(), 59));
  EXPECT_TRUE(record(refusal(), 60));
  EXPECT_EQ(log_->waiting(), 0U);
  const auto kept = bodies();
  ASSERT_EQ(kept.size(), 12U);
  const auto& summary = kept[10];
  EXPECT_EQ(text(summary, "record_type"), "summary");
  EXPECT_EQ(text(summary, "submitter_id"), "col-1");
  EXPECT_EQ(text(summary, "first_at_utc"), "2026-03-01T12:00:20Z");
  EXPECT_EQ(text(summary, "last_at_utc"), "2026-03-01T12:00:59Z");
  EXPECT_EQ(text(summary.find("counts")->if_array()->front(), "count"), "6");
  EXPECT_EQ(text(kept[11], "record_type"), "rejection");
}

TEST_F(RejectionLogTest, ASummaryOnRequestKeepsTheLimitOfTheInterval) {
  open();
  for (int count = 0; count < 12; ++count) {
    static_cast<void>(record(refusal()));
  }
  ASSERT_TRUE(log_->summarize(at(30), false));
  EXPECT_EQ(log_->waiting(), 2U);
  ASSERT_TRUE(log_->summarize(at(30), true));
  EXPECT_EQ(log_->waiting(), 0U);
  EXPECT_FALSE(record(refusal(), 31));
  EXPECT_EQ(log_->waiting(), 1U);
}

TEST_F(RejectionLogTest, AClockThatGoesBackMakesNoSummaryThatEndsBeforeItStarts) {
  open();
  for (int count = 0; count < 12; ++count) {
    static_cast<void>(record(refusal(), 100));
  }
  EXPECT_TRUE(record(refusal(), 10));
  open();
  EXPECT_EQ(log_->counts().summarized.at("schema_invalid"), 2U);
}

TEST_F(RejectionLogTest, AFullLogStillCountsInItsMargin) {
  RejectionLimits limits;
  limits.quota_bytes = 8'000;
  open(limits);
  int listed = 0;
  for (int submitter = 0; submitter < 60; ++submitter) {
    listed += record(refusal("schema_invalid", "col-" + std::to_string(submitter))) ? 1 : 0;
  }
  EXPECT_GT(listed, 5);
  EXPECT_LT(listed, 40);
  EXPECT_EQ(log_->waiting(), 60U - static_cast<std::uint64_t>(listed));
  EXPECT_GE(log_->log().stored_bytes(), limits.quota_bytes);
  // The margin holds some summaries. The rest stays in memory and the caller learns why.
  const auto before = log_->waiting();
  const auto summarized = log_->summarize(at(61), false);
  ASSERT_FALSE(summarized);
  EXPECT_EQ(summarized.error().code, VaultErrorCode::out_of_space);
  EXPECT_LT(log_->waiting(), before);
  EXPECT_GT(log_->waiting(), 0U);
  log_->set_quota(kRoomy);
  ASSERT_TRUE(log_->summarize(at(61), false));
  EXPECT_EQ(log_->waiting(), 0U);
  EXPECT_EQ(log_->counts().summarized.at("schema_invalid"), before);
}

TEST_F(RejectionLogTest, ARefusalThatCannotBeWrittenIsCountedAsUnrecorded) {
  open();
  files_->set_fault_plan([](std::size_t, const testing::Operation& operation) {
    testing::Fault fault;
    if (operation.kind == testing::OperationKind::append) {
      fault.kind = testing::Fault::Kind::fail;
    }
    return fault;
  });
  EXPECT_FALSE(log_->record(refusal(), at(0)));
  EXPECT_EQ(log_->unrecorded(), 1U);
  EXPECT_TRUE(log_->counts().listed.empty());
}

TEST_F(RejectionLogTest, ADetailIsShortPrintableText) {
  open();
  auto made = refusal();
  made.detail = "line one\nline two \xC3\xA9 " + std::string(400, 'x');
  EXPECT_TRUE(record(made));
  const auto detail = text(bodies().front(), "detail");
  EXPECT_EQ(detail.size(), 256U);
  EXPECT_TRUE(detail.starts_with("line one?line two ?? xxx")) << detail;
}

TEST_F(RejectionLogTest, OnlyReasonsOfTheContractAreWritten) {
  open();
  const auto recorded = log_->record(refusal("a_new_reason"), at(0));
  ASSERT_FALSE(recorded);
  EXPECT_EQ(recorded.error().code, VaultErrorCode::internal_error);
  EXPECT_EQ(log_->unrecorded(), 1U);
  EXPECT_TRUE(bodies().empty());
}

}  // namespace
}  // namespace agentforge::forensics
