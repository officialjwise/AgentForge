#include "agentforge/sensor/signing/signed_file_sink.hpp"

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/testing.hpp"
#include "memory_file_system.hpp"

namespace agentforge::sensor::signing {
namespace {

using evidence::testing::DeterministicRandom;
using evidence::testing::SequentialIdGenerator;
using evidence::testing::utc;

const std::string kOut = "/out";  // NOLINT(cert-err58-cpp)

class SignedFileSinkTest : public ::testing::Test {
 protected:
  void SetUp() override {
    ASSERT_TRUE(store_.create_key(random_, utc("2026-03-01T12:00:00Z")));
    auto signer = BatchSigner::open(store_,
                                    {.collector_id = "col-1",
                                     .source_id = "col-1",
                                     .source_type = "synthetic_fixture",
                                     .collector_version = std::nullopt,
                                     .collector_binary_digest = std::nullopt,
                                     .config_version = std::nullopt},
                                    random_, ids_);
    ASSERT_TRUE(signer);
    signer_ = std::move(signer).value();
    open({});
  }
  void open(SignedFileSinkOptions options) {
    options.directory = kOut;
    options.stream_nonce = std::string(32, 'a');
    options.max_events = 4;
    auto sink = SignedFileSink::create(std::move(options), *signer_, files_, clock_);
    ASSERT_TRUE(sink) << sink.error().message;
    sink_ = std::move(sink).value();
  }
  [[nodiscard]] static std::vector<NormalizedEvent> events(std::uint64_t first, std::uint64_t last,
                                                           std::uint64_t epoch = 1) {
    std::vector<NormalizedEvent> made;
    for (auto sequence = first; sequence <= last; ++sequence) {
      NormalizedEvent event;
      event.event.schema_minor = 2;
      event.event.collector_id = "col-1";
      event.event.boot_id = *BootId::parse("00000000-0000-4000-8000-000000000001");
      event.event.stream_epoch = epoch;
      event.event.sequence = sequence;
      event.event.monotonic_ns = 1'000 + sequence;
      event.event.process.pid = 4'100;
      made.push_back(std::move(event));
    }
    return made;
  }
  [[nodiscard]] std::size_t submit(std::uint64_t first, std::uint64_t last,
                                   std::uint64_t epoch = 1) {
    return sink_->submit(events(first, last, epoch)).value().accepted;
  }
  /// Finished files, in the order of their names.
  [[nodiscard]] std::vector<std::string> written() {
    auto names = files_.list(kOut).value();
    std::erase_if(names, [](const std::string& name) { return !name.ends_with(".jsonl"); });
    std::ranges::sort(names);
    return names;
  }
  [[nodiscard]] std::string content(const std::string& name) const {
    const auto bytes = *files_.contents(kOut + "/" + name);
    return {bytes.begin(), bytes.end()};
  }

  spool::testing::MemoryFileSystem files_;
  FakeClock clock_{*BootId::parse("00000000-0000-4000-8000-000000000001"), 1'000, std::nullopt};
  SigningStore store_{"/state", files_};
  DeterministicRandom random_{"sink"};
  SequentialIdGenerator ids_;
  std::unique_ptr<BatchSigner> signer_;
  std::unique_ptr<SignedFileSink> sink_;
};

TEST_F(SignedFileSinkTest, WritesABatchWhenItIsFull) {
  EXPECT_EQ(submit(1, 9), 9U);
  EXPECT_EQ(written(),
            (std::vector<std::string>{"batch-00000000000000000001-00000000000000000001.jsonl",
                                      "batch-00000000000000000001-00000000000000000005.jsonl"}));
  EXPECT_TRUE(sink_->flush({}));
  EXPECT_EQ(written().size(), 3U);
  EXPECT_EQ(sink_->counters().events_signed, 9U);
  EXPECT_EQ(sink_->counters().batches_written, 3U);
  EXPECT_FALSE(sink_->counters().degraded);
  EXPECT_EQ(files_.status(kOut + "/" + written().front()).value().permissions, 0600U);
}

TEST_F(SignedFileSinkTest, WritesABatchWhenItIsOld) {
  EXPECT_EQ(submit(1, 2), 2U);
  EXPECT_TRUE(sink_->poll({}));
  EXPECT_TRUE(written().empty());
  clock_.advance(1'000'000'000);
  EXPECT_TRUE(sink_->poll({}));
  EXPECT_EQ(written().size(), 1U);
}

TEST_F(SignedFileSinkTest, ANewEpochIsANewChain) {
  EXPECT_EQ(submit(1, 2, 1), 2U);
  EXPECT_EQ(submit(1, 2, 2), 2U);
  EXPECT_TRUE(sink_->flush({}));
  EXPECT_EQ(written().size(), 2U);
  EXPECT_EQ(submit(3, 3, 1), 0U) << "an epoch that ended does not begin again";
  EXPECT_EQ(sink_->counters().events_refused, 1U);
}

/// Every write is tried again with the same bytes, and nothing piles up meanwhile.
TEST_F(SignedFileSinkTest, ASignedBatchWaitsForTheDisk) {
  EXPECT_EQ(submit(1, 4), 4U);
  const auto start = files_.mutating_operations();
  EXPECT_EQ(submit(5, 8), 4U);
  const auto operations = files_.mutating_operations() - start;
  // The first of them make the end of the chain durable, the others write the file.
  std::uint64_t next = 9;
  std::uint64_t failures = 0;
  for (std::size_t step = 0; step < operations; ++step) {
    SCOPED_TRACE(step);
    files_.fail_from(files_.mutating_operations() + step, true);
    static_cast<void>(submit(next, next + 3));
    const auto before = sink_->counters();
    if (before.write_failures > failures) {
      EXPECT_TRUE(before.degraded);
      EXPECT_EQ(submit(next + 4, next + 4), 0U) << "nothing more is taken";
      files_.stop_failing();
      EXPECT_TRUE(sink_->poll({}));
      EXPECT_FALSE(sink_->counters().degraded);
      EXPECT_EQ(sink_->counters().events_failed, before.events_failed);
    }
    files_.stop_failing();
    failures = sink_->counters().write_failures;
    next += 4;
  }
  EXPECT_GT(failures, 0U);
  const auto counters = sink_->counters();
  EXPECT_EQ(counters.events_signed + counters.events_failed, next - 1)
      << "every event is in a signed batch or counted as failed";
  EXPECT_EQ(counters.events_signed, written().size() * 4);
}

TEST_F(SignedFileSinkTest, NothingUnsignedIsEverWritten) {
  ASSERT_TRUE(files_.remove("/state/batch-signing.chain"));
  files_.fail_from(files_.mutating_operations());
  EXPECT_EQ(submit(1, 4), 4U);
  files_.stop_failing();
  EXPECT_TRUE(written().empty());
  EXPECT_EQ(sink_->counters().signing_failures, 1U);
  EXPECT_EQ(sink_->counters().events_failed, 4U);
  EXPECT_TRUE(sink_->counters().degraded);
  EXPECT_EQ(submit(5, 8), 4U);
  ASSERT_EQ(written().size(), 1U);
  EXPECT_NE(content(written().front()).find("\"signature\""), std::string::npos);
}

TEST_F(SignedFileSinkTest, AFullDirectoryStopsTheOutput) {
  EXPECT_EQ(submit(1, 4), 4U);
  const auto size = content(written().front()).size();
  open({.directory = kOut,
        .stream_nonce = {},
        .max_bytes = size + (size / 2)});  // Another run, so another epoch.
  EXPECT_EQ(submit(1, 5, 2), 4U)
      << "the batch that finds no room is kept, the next event is not taken";
  EXPECT_EQ(written().size(), 1U);
  EXPECT_TRUE(sink_->counters().degraded);
  EXPECT_FALSE(sink_->flush({}));
  ASSERT_TRUE(files_.remove(kOut + "/" + written().front()));  // Somebody collected it.
  EXPECT_TRUE(sink_->flush({}));
  EXPECT_EQ(written().size(), 1U);
  EXPECT_FALSE(sink_->counters().degraded);
}

TEST_F(SignedFileSinkTest, OptionsHaveLimits) {
  const SignedFileSinkOptions good{.directory = kOut, .stream_nonce = std::string(32, 'a')};
  const auto expect_refused = [this](SignedFileSinkOptions options) {
    EXPECT_FALSE(SignedFileSink::create(std::move(options), *signer_, files_, clock_));
  };
  auto wrong = good;
  wrong.directory = "";
  expect_refused(wrong);
  wrong = good;
  wrong.stream_nonce = std::string(32, 'A');
  expect_refused(wrong);
  wrong = good;
  wrong.max_events = 0;
  expect_refused(wrong);
  wrong = good;
  wrong.max_delay = std::chrono::milliseconds{0};
  expect_refused(wrong);
  wrong = good;
  wrong.max_bytes = 0;
  expect_refused(wrong);
}

}  // namespace
}  // namespace agentforge::sensor::signing
