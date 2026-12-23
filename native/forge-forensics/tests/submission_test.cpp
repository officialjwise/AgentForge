#include "agentforge/forensics/submission.hpp"

#include <string>
#include <string_view>
#include <variant>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "simulated_source.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::SimulatedSource;

class SignedBatchFileTest : public ::testing::Test {
 protected:
  void SetUp() override {
    source_.produce(3);
    text_ = encoded(source_);
  }
  [[nodiscard]] static std::string encoded(const SimulatedSource& source) {
    return encode_signed_batch(source.sign(source.records(), 1), source.records(), source.nonce())
        .value();
  }
  void expect_refused(std::string text, std::string_view detail,
                      std::string_view reason = "schema_invalid") {
    const auto before = text;
    const auto read = read_signed_batch(text);
    const auto* refused = std::get_if<Refused>(&read);
    ASSERT_NE(refused, nullptr) << detail;
    EXPECT_EQ(refused->reason, reason) << detail;
    EXPECT_NE(refused->detail.find(detail), std::string::npos) << refused->detail;
    // The caller still has the bytes, to record what was refused.
    EXPECT_EQ(text, before) << detail;
  }
  [[nodiscard]] std::string head_with(std::string_view name, JsonValue value) const {
    auto head = evidence::parse_json(text_.substr(0, first_line())).value();
    head.set(name, std::move(value));
    return evidence::canonicalize(head).value() + text_.substr(first_line());
  }
  [[nodiscard]] std::size_t first_line() const { return text_.find('\n'); }

  SimulatedSource source_;
  std::string text_;
};

TEST_F(SignedBatchFileTest, GivesBackWhatWasWritten) {
  auto text = text_;
  const auto read = read_signed_batch(text);
  const auto* submission = std::get_if<Submission>(&read);
  ASSERT_NE(submission, nullptr);
  EXPECT_EQ(submission->received, text_);
  EXPECT_EQ(submission->batch_id, SimulatedSource::batch_id(1));
  EXPECT_EQ(submission->collector_id, "col-1");
  EXPECT_EQ(submission->stream, source_.stream());
  EXPECT_EQ(submission->stream_nonce, source_.nonce());
  EXPECT_EQ(submission->covered, (SequenceRange{.first = 1, .last = 3}));
  ASSERT_EQ(submission->records.size(), 3U);
  for (std::size_t index = 0; index < 3; ++index) {
    EXPECT_EQ(evidence::source_record_hash(submission->records[index]).value(),
              evidence::source_record_hash(source_.records()[index]).value());
  }
}

// One JSON document may have 1 MiB. A batch may be larger, because every record is a line.
TEST_F(SignedBatchFileTest, ABatchCanBeLargerThanOneDocument) {
  SimulatedSource source;
  source.produce(1'600);
  auto text = encoded(source);
  ASSERT_GT(text.size(), std::size_t{1} << 20U);
  const auto read = read_signed_batch(text);
  ASSERT_TRUE(std::holds_alternative<Submission>(read)) << std::get<Refused>(read).detail;
  EXPECT_EQ(std::get<Submission>(read).records.size(), 1'600U);
}

TEST_F(SignedBatchFileTest, AnythingElseIsRefusedWithItsPlace) {
  expect_refused("", "no complete first line");
  expect_refused(text_.substr(0, first_line()), "no complete first line");
  expect_refused(text_.substr(0, first_line() + 1), "no records");
  expect_refused(text_.substr(0, text_.size() - 1), "record 2: no complete line");
  expect_refused(text_ + "\n", "record 3");
  expect_refused("not json\n" + text_, "json");
  expect_refused(head_with("type", "agentforge.other"), "type");
  expect_refused(head_with("version", "2"), "version");
  expect_refused(head_with("stream_nonce", "abc"), "stream_nonce");
  expect_refused(head_with("stream_nonce", std::string(32, 'A')), "stream_nonce");
  expect_refused(head_with("signed_manifest", nullptr), "signed_manifest");
  expect_refused(head_with("more", 1), "unexpected or missing members");
  expect_refused(std::string(kMaxSignedBatchBytes + 1, ' '), "too large");
}

TEST_F(SignedBatchFileTest, ARecordCannotNameATenant) {
  auto record = source_record_to_json(source_.records().back());
  auto event = *record.find("event");
  event.set("tenant_id", "tnt_01j0000000e008000000000002");
  record.set("event", event);
  const auto start = text_.rfind('\n', text_.size() - 2) + 1;
  expect_refused(text_.substr(0, start) + evidence::canonicalize(record).value() + "\n", "record 2",
                 "tenant_field_in_payload");
}

TEST(LossStatementTest, OnlyALossMarkerIsOne) {
  SimulatedSource source;
  source.produce(1);
  source.state_loss(SequenceRange{.first = 5, .last = 9}, std::nullopt);
  source.state_loss(std::nullopt, 7);
  EXPECT_FALSE(loss_statement(source.records()[0], 0).has_value());
  const auto range = loss_statement(source.records()[1], 1);
  ASSERT_TRUE(range.has_value());
  EXPECT_EQ(range->range, (SequenceRange{.first = 5, .last = 9}));
  EXPECT_EQ(range->count, std::nullopt);
  EXPECT_EQ(range->leaf_index, 1U);
  EXPECT_EQ(range->stage, "kernel");
  const auto count = loss_statement(source.records()[2], 2);
  ASSERT_TRUE(count.has_value());
  EXPECT_EQ(count->range, std::nullopt);
  EXPECT_EQ(count->count, 7U);
  auto heartbeat = source.records()[2];
  heartbeat.event.set("lifecycle_type", "heartbeat");
  EXPECT_FALSE(loss_statement(heartbeat, 0).has_value());
}

}  // namespace
}  // namespace agentforge::forensics
