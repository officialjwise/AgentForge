// What leaves the program for a caller, and what the custody ledger says about it afterwards.

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <ostream>
#include <sstream>
#include <streambuf>
#include <string>
#include <string_view>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "contract_files.hpp"
#include "release_to.hpp"

namespace agentforge::forensics::cli {
namespace {

using evidence::JsonValue;
using evidence::access::AccessErrorCode;
using testing::Fault;
using testing::get_query;
using testing::kCaseA;
using testing::kTenantB;
using testing::list_query;
using testing::Operation;
using testing::OperationKind;

/// Takes a number of bytes and then nothing more, like a pipe whose reader has gone.
class BrokenPipe final : public std::streambuf {
 public:
  explicit BrokenPipe(std::size_t room) : room_(room) {}
  [[nodiscard]] const std::string& taken() const { return taken_; }

 protected:
  int_type overflow(int_type next) override {
    if (taken_.size() >= room_ || traits_type::eq_int_type(next, traits_type::eof())) {
      return traits_type::eof();
    }
    taken_ += traits_type::to_char_type(next);
    return next;
  }

 private:
  std::size_t room_;
  std::string taken_;
};

class ReleaseToTest : public testing::AccessFixture {
 protected:
  void SetUp() override {
    AccessFixture::SetUp();
    source_.produce(3);
    expect_accepted(source_, source_.batch(1, 3, 1));
    register_scope(scope_of());
  }
  [[nodiscard]] ToolStatus serve(const Ask& ask, std::ostream& out,
                                 evidence::Clock* clock = nullptr) {
    const auto wanted = call(ask);
    EvidenceAccess access(store(ask.tenant), options_);
    return serve_to(access, wanted, clock == nullptr ? sources_->clock : *clock, out, err_);
  }
  [[nodiscard]] static Ask list() { return {.operation = "evidence.list", .query = list_query()}; }
  /// The last custody record of an access.
  void expect_last_outcome(std::string_view phase, std::string_view code) {
    const auto records = custody("access");
    ASSERT_FALSE(records.empty());
    EXPECT_EQ(text(records.back(), "phase"), phase);
    EXPECT_EQ(text(records.back(), "outcome_code"), code);
  }

  testing::SimulatedSource source_;
  std::ostringstream err_;
};

TEST_F(ReleaseToTest, ACompleteAnswerIsRecordedAsCompleted) {
  std::ostringstream out;
  EXPECT_EQ(serve(list(), out), ToolStatus::ok);
  const auto answer = evidence::parse_json(out.str());
  ASSERT_TRUE(answer);
  EXPECT_EQ(text(answer.value(), "status"), "served");
  EXPECT_EQ(answer.value().find("result")->find("items")->if_array()->size(), 3U);
  EXPECT_EQ(err_.str(), "");
  expect_last_outcome("release_completed", "ok");
}

TEST_F(ReleaseToTest, AReaderThatGoesAwayLeavesAFailedRelease) {
  for (const std::size_t room : {std::size_t{0}, std::size_t{200}}) {
    BrokenPipe pipe(room);
    std::ostream out(&pipe);
    EXPECT_EQ(serve(list(), out), ToolStatus::release_unfinished);
    EXPECT_EQ(pipe.taken().size(), room);
    expect_last_outcome("release_failed", "response_write_failed");
  }
}

TEST_F(ReleaseToTest, ALateAnswerIsWithheldAndSaysSo) {
  evidence::testing::FixedClock later(
      evidence::add_seconds(sources_->clock.now_utc(), kReleaseDeadlineSeconds));
  std::ostringstream out;
  EXPECT_EQ(serve(list(), out, &later), ToolStatus::vault);
  const auto answer = evidence::parse_json(out.str());
  ASSERT_TRUE(answer);
  EXPECT_EQ(text(*answer.value().find("error"), "code"), "limit_exceeded");
  EXPECT_TRUE(answer.value().find("result")->is_null());
  EXPECT_EQ(out.str().find("evd_"), std::string::npos);
  expect_last_outcome("release_failed", "call_deadline_exceeded");
}

/// Hands on what is written and, when it is flushed, lets the clock reach the limit of the call.
class SlowReader final : public std::stringbuf {
 public:
  explicit SlowReader(testing::TestSources& sources) : sources_(&sources) {}

 protected:
  int sync() override {
    sources_->advance(kReleaseDeadlineSeconds);
    return 0;
  }

 private:
  testing::TestSources* sources_;
};

// Late, too, but here the caller has all of it. Two records that read alike would hide that.
TEST_F(ReleaseToTest, AnAnswerThatLeftBeforeItWasTooLateIsRecordedAsSent) {
  SlowReader reader(*sources_);
  std::ostream out(&reader);
  EXPECT_EQ(serve(list(), out), ToolStatus::release_unfinished);
  EXPECT_NE(reader.str().find("evd_"), std::string::npos);
  expect_last_outcome("release_failed", "response_sent_after_deadline");
}

TEST_F(ReleaseToTest, WithoutARecordOfTheEndThereIsNoSuccess) {
  // The record that the release began is stored, and the next one is not.
  std::size_t appended = 0;
  const auto directory = layout().custody;
  files_->set_fault_plan([&appended, &directory](std::size_t, const Operation& operation) {
    const bool custody =
        operation.kind == OperationKind::append && operation.path.starts_with(directory);
    appended += custody ? 1U : 0U;
    return custody && appended == 2 ? Fault{.kind = Fault::Kind::fail} : Fault{};
  });
  std::ostringstream out;
  EXPECT_EQ(serve(list(), out), ToolStatus::release_unfinished);
  EXPECT_NE(err_.str().find("the outcome could not be recorded"), std::string::npos);
  files_->set_fault_plan({});
}

TEST_F(ReleaseToTest, ARefusalHasItsOwnStatusAndNoOutcome) {
  std::ostringstream out;
  EXPECT_EQ(
      serve({.operation = "evidence.get", .query = get_query(testing::numbered("evd", 9))}, out),
      ToolStatus::refused);
  const auto answer = evidence::parse_json(out.str());
  ASSERT_TRUE(answer);
  EXPECT_EQ(text(*answer.value().find("error"), "code"), "not_found");
  EXPECT_NE(err_.str().find("not_found"), std::string::npos);
  expect_last_outcome("release_refused", "not_found");
}

TEST_F(ReleaseToTest, TheOperatorHearsOfACaseOfAnotherTenantAndTheCallerDoesNot) {
  std::ostringstream out;
  EXPECT_EQ(serve(registration(scope_of(kCaseA, 1, {"src-a"}, kTenantB)), out),
            ToolStatus::refused);
  EXPECT_NE(err_.str().find("OPERATOR"), std::string::npos);
  EXPECT_EQ(out.str().find("another tenant"), std::string::npos);
  EXPECT_EQ(text(*evidence::parse_json(out.str()).value().find("error"), "code"), "not_found");
}

TEST_F(ReleaseToTest, ExitStatusesAreThoseOfTheRegistry) {
  const auto registry = testing::contract("schemas/evidence-access/error-codes.json");
  const auto& codes = *registry.find("error_codes");
  ASSERT_EQ(codes.if_object()->size(), evidence::access::kAccessErrorCodeNames.size());
  for (std::size_t index = 0; index < evidence::access::kAccessErrorCodeNames.size(); ++index) {
    const auto name = evidence::access::kAccessErrorCodeNames[index];
    const auto* entry = codes.find(name);
    ASSERT_NE(entry, nullptr) << name;
    EXPECT_EQ(static_cast<std::int64_t>(status_of(static_cast<AccessErrorCode>(index))),
              *entry->find("exit_code")->if_integer())
        << name;
  }
}

}  // namespace
}  // namespace agentforge::forensics::cli
