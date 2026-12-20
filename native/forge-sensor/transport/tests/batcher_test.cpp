#include "agentforge/sensor/transport/batcher.hpp"

#include <chrono>
#include <cstdint>
#include <memory>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "test_support.hpp"

namespace agentforge::sensor::transport {
namespace {

using test::CountingIds;
using test::event;
using test::stream;

constexpr std::uint64_t kStart = 1'000'000'000;
constexpr std::uint64_t kMs = 1'000'000;

class BatcherTest : public ::testing::Test {
 protected:
  std::unique_ptr<Batcher> make(BatcherOptions options = {}) {
    auto created = Batcher::create(options, stream(), clock_, ids_);
    EXPECT_TRUE(created.has_value());
    return std::move(created).value();
  }

  static std::vector<EncodedBatch> added(Batcher& batcher, BatchEvent item) {
    auto result = batcher.add(std::move(item));
    EXPECT_TRUE(result.has_value()) << (result.has_value() ? "" : result.error().message);
    return result.has_value() ? std::move(result).value() : std::vector<EncodedBatch>{};
  }

  // Every closed batch must decode to itself and fit the byte limit.
  static void expect_valid(const EncodedBatch& closed, std::uint32_t max_bytes) {
    EXPECT_LE(closed.payload.size(), max_bytes);
    const auto decoded = decode_frame(Frame{MessageType::batch, closed.payload});
    ASSERT_TRUE(decoded.has_value()) << decoded.error().message;
    EXPECT_EQ(std::get<BatchV1>(decoded.value()), closed.batch);
  }

  FakeClock& clock() { return clock_; }
  CountingIds& ids() { return ids_; }

 private:
  FakeClock clock_{test::boot(), kStart, std::nullopt};
  CountingIds ids_;
};

TEST_F(BatcherTest, RejectsOptionsOutOfRange) {
  const auto rejected = [this](BatcherOptions options) {
    return !Batcher::create(options, stream(), clock(), ids()).has_value();
  };
  EXPECT_TRUE(rejected(BatcherOptions{0, kDefaultMaxBatchBytes}));
  EXPECT_TRUE(rejected(BatcherOptions{kMaxBatchEventsCeiling + 1, kDefaultMaxBatchBytes}));
  EXPECT_TRUE(rejected(BatcherOptions{10, kMinBatchBytes - 1}));
  EXPECT_TRUE(rejected(BatcherOptions{10, kMaxFrameLength}));
  EXPECT_TRUE(rejected(BatcherOptions{10, kMinBatchBytes, std::chrono::milliseconds{0}}));
  EXPECT_TRUE(rejected(BatcherOptions{10, kMinBatchBytes, std::chrono::milliseconds{1}, 0}));
  EXPECT_FALSE(Batcher::create({}, stream(1, "bad id"), clock(), ids()).has_value());
}

TEST_F(BatcherTest, ClosesAtMaxEvents) {
  auto batcher = make(BatcherOptions{3});
  EXPECT_TRUE(added(*batcher, event(1)).empty());
  EXPECT_TRUE(added(*batcher, event(2)).empty());
  const auto closed = added(*batcher, event(3));
  ASSERT_EQ(closed.size(), 1U);
  EXPECT_EQ(closed[0].batch.first_sequence, 1U);
  EXPECT_EQ(closed[0].batch.last_sequence, 3U);
  EXPECT_EQ(closed[0].batch.events.size(), 3U);
  EXPECT_EQ(batcher->pending_events(), 0U);
  EXPECT_EQ(batcher->first_uncovered_sequence(), 4U);
  expect_valid(closed[0], kDefaultMaxBatchBytes);
}

TEST_F(BatcherTest, ClosesBeforeExceedingMaxBytes) {
  const BatcherOptions options{kMaxBatchEventsCeiling, kMinBatchBytes};
  auto batcher = make(options);
  std::vector<EncodedBatch> all;
  for (std::uint64_t sequence = 1; sequence <= 40; ++sequence) {
    for (auto& closed : added(*batcher, event(sequence, 300))) {
      all.push_back(std::move(closed));
    }
  }
  auto last = batcher->flush();
  ASSERT_TRUE(last.has_value());
  ASSERT_TRUE(last.value().has_value());
  all.push_back(std::move(*last.value()));
  ASSERT_GT(all.size(), 2U);
  std::uint64_t expected_first = 1;
  std::size_t events = 0;
  for (const auto& closed : all) {
    expect_valid(closed, options.max_bytes);
    EXPECT_EQ(closed.batch.first_sequence, expected_first);
    expected_first = closed.batch.last_sequence + 1;
    events += closed.batch.events.size();
  }
  EXPECT_EQ(events, 40U);
  EXPECT_EQ(expected_first, 41U);
}

TEST_F(BatcherTest, AnEventTooLargeForAnyBatchIsRefused) {
  auto batcher = make(BatcherOptions{10, kMinBatchBytes});
  const auto result = batcher->add(event(1, kMinBatchBytes));
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, ProtocolErrorCode::batch_too_large);
  EXPECT_EQ(batcher->pending_events(), 0U);
  // The next event's batch covers the refused number, so the receiver sees it as a gap.
  EXPECT_TRUE(added(*batcher, event(2)).empty());
  const auto closed = batcher->flush();
  ASSERT_TRUE(closed.value().has_value());
  EXPECT_EQ(closed.value()->batch.first_sequence, 1U);
  EXPECT_EQ(closed.value()->batch.last_sequence, 2U);
}

TEST_F(BatcherTest, ClosesOnTimeout) {
  auto batcher = make(BatcherOptions{1000, kDefaultMaxBatchBytes, std::chrono::milliseconds{200}});
  EXPECT_FALSE(batcher->deadline_ns().has_value());
  EXPECT_FALSE(batcher->poll().value().has_value());
  EXPECT_TRUE(added(*batcher, event(1)).empty());
  EXPECT_EQ(batcher->deadline_ns(), kStart + 200 * kMs);
  clock().advance(199 * kMs);
  EXPECT_TRUE(added(*batcher, event(2)).empty());
  EXPECT_FALSE(batcher->poll().value().has_value());
  clock().advance(1 * kMs);
  const auto closed = batcher->poll();
  ASSERT_TRUE(closed.has_value());
  ASSERT_TRUE(closed.value().has_value());
  EXPECT_EQ(closed.value()->batch.events.size(), 2U);
  EXPECT_EQ(closed.value()->batch.created_monotonic_ns, kStart + 200 * kMs);
  EXPECT_FALSE(batcher->deadline_ns().has_value());
  // The next batch's age starts with its own first item.
  clock().advance(1000 * kMs);
  EXPECT_TRUE(added(*batcher, event(3)).empty());
  EXPECT_EQ(batcher->deadline_ns(), kStart + 1400 * kMs);
}

TEST_F(BatcherTest, FlushOnStopAndEmptyFlush) {
  auto batcher = make();
  EXPECT_FALSE(batcher->flush().value().has_value());
  EXPECT_TRUE(added(*batcher, event(1)).empty());
  const auto closed = batcher->flush();
  ASSERT_TRUE(closed.value().has_value());
  EXPECT_EQ(closed.value()->batch.events.size(), 1U);
  EXPECT_FALSE(batcher->flush().value().has_value());
  EXPECT_EQ(ids().issued(), 1);
}

TEST_F(BatcherTest, BatchesCoverGapsAndLoss) {
  auto batcher = make(BatcherOptions{2});
  // Sequence 2 and 3 were lost before batching without a marker; 5 to 7 with one.
  EXPECT_TRUE(added(*batcher, event(1)).empty());
  const auto first = added(*batcher, event(4));
  ASSERT_EQ(first.size(), 1U);
  EXPECT_EQ(first[0].batch.first_sequence, 1U);
  EXPECT_EQ(first[0].batch.last_sequence, 4U);
  const auto loss = batcher->add_loss(LossMarker{5, 7, LossStage::pipeline, "queue_full"});
  ASSERT_TRUE(loss.has_value());
  EXPECT_TRUE(loss.value().empty());
  EXPECT_EQ(batcher->pending_last_sequence(), 7U);
  const auto second = added(*batcher, event(8));
  ASSERT_EQ(second.size(), 0U);  // markers do not count as events
  const auto third = added(*batcher, event(9));
  ASSERT_EQ(third.size(), 1U);
  EXPECT_EQ(third[0].batch.first_sequence, 5U);
  EXPECT_EQ(third[0].batch.last_sequence, 9U);
  EXPECT_EQ(third[0].batch.loss_markers.size(), 1U);
  expect_valid(third[0], kDefaultMaxBatchBytes);
}

TEST_F(BatcherTest, LossOnlyBatch) {
  auto batcher = make();
  ASSERT_TRUE(batcher->add_loss(LossMarker{1, 100, LossStage::spool, "spool_budget"}).has_value());
  const auto closed = batcher->flush();
  ASSERT_TRUE(closed.value().has_value());
  EXPECT_TRUE(closed.value()->batch.events.empty());
  EXPECT_EQ(closed.value()->batch.last_sequence, 100U);
  expect_valid(*closed.value(), kDefaultMaxBatchBytes);
}

TEST_F(BatcherTest, RejectsOutOfOrderInput) {
  auto batcher = make();
  EXPECT_TRUE(added(*batcher, event(5)).empty());
  EXPECT_FALSE(batcher->add(event(5)).has_value());
  EXPECT_FALSE(batcher->add(event(4)).has_value());
  EXPECT_FALSE(batcher->add_loss(LossMarker{5, 6, LossStage::pipeline, "x"}).has_value());
  EXPECT_FALSE(batcher->add_loss(LossMarker{8, 7, LossStage::pipeline, "x"}).has_value());
  EXPECT_FALSE(batcher->add_loss(LossMarker{6, 6, LossStage::pipeline, "Bad"}).has_value());
  EXPECT_EQ(batcher->pending_last_sequence(), 5U);
  ASSERT_TRUE(batcher->flush().has_value());
  EXPECT_FALSE(batcher->add(event(3)).has_value());
}

TEST_F(BatcherTest, ResumesAtTheFirstUncoveredSequence) {
  auto batcher =
      make(BatcherOptions{10, kDefaultMaxBatchBytes, std::chrono::milliseconds{200}, 50});
  EXPECT_FALSE(batcher->add(event(49)).has_value());
  EXPECT_TRUE(added(*batcher, event(52)).empty());
  const auto closed = batcher->flush();
  EXPECT_EQ(closed.value()->batch.first_sequence, 50U);
}

TEST_F(BatcherTest, IdFailureKeepsTheBatchOpen) {
  auto batcher = make();
  EXPECT_TRUE(added(*batcher, event(1)).empty());
  ids().fail(true);
  const auto failed = batcher->flush();
  ASSERT_FALSE(failed.has_value());
  EXPECT_EQ(failed.error().code, ProtocolErrorCode::internal_error);
  ids().fail(false);
  const auto closed = batcher->flush();
  ASSERT_TRUE(closed.value().has_value());
  EXPECT_EQ(closed.value()->batch.events.size(), 1U);
}

TEST_F(BatcherTest, SizeBoundsAreUpperBounds) {
  const auto overhead = batch_overhead_bytes(stream());
  BatchV1 widest;
  widest.batch_id = test::id_of(0);
  widest.stream = stream(18446744073709551615ULL);
  widest.first_sequence = 18446744073709551615ULL;
  widest.last_sequence = 18446744073709551615ULL;
  widest.created_monotonic_ns = 18446744073709551615ULL;
  widest.loss_markers = {LossMarker{18446744073709551615ULL, 18446744073709551615ULL,
                                    LossStage::pipeline, std::string(64, 'r')}};
  const auto payload = encode_payload(MessageV1{widest}).value();
  EXPECT_LE(payload.size(), overhead + loss_marker_bytes(64));
}

}  // namespace
}  // namespace agentforge::sensor::transport
