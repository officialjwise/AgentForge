#include "agentforge/sensor/transport/stream_tracker.hpp"

#include <algorithm>
#include <cstdint>
#include <limits>
#include <random>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "test_support.hpp"

namespace agentforge::sensor::transport {
namespace {

using test::id_of;
using test::stream;

constexpr std::uint64_t kMax = std::numeric_limits<std::uint64_t>::max();
const StreamDecision kAccepted{AckStatus::accepted, std::nullopt};
const StreamDecision kDuplicate{AckStatus::duplicate, std::nullopt};

StreamDecision rejected(AckReason reason) { return StreamDecision{AckStatus::rejected, reason}; }

StreamTracker make(StreamTrackerOptions options = {}) {
  return StreamTracker::create(options).value();
}

// The receiver's sequence: check, then record when accepted.
StreamDecision deliver(StreamTracker& tracker, const StreamIdentity& id, std::uint64_t first,
                       std::uint64_t last) {
  const StreamDecision decision = tracker.check(id, first, last);
  if (decision.status == AckStatus::accepted) {
    EXPECT_TRUE(tracker.record(id, first, last).has_value());
  }
  return decision;
}

TEST(StreamTracker, InOrderBatchesAdvanceTheContiguousPrefix) {
  StreamTracker tracker = make();
  const auto id = stream();
  EXPECT_FALSE(tracker.highest_contiguous(id).has_value());
  EXPECT_EQ(deliver(tracker, id, 1, 10), kAccepted);
  EXPECT_EQ(tracker.highest_contiguous(id), 10U);
  EXPECT_EQ(deliver(tracker, id, 11, 11), kAccepted);
  EXPECT_EQ(tracker.highest_contiguous(id), 11U);
  EXPECT_EQ(tracker.range_count(id), 0U);
}

TEST(StreamTracker, OutOfOrderRangesMergeIntoThePrefix) {
  StreamTracker tracker = make();
  const auto id = stream();
  EXPECT_EQ(deliver(tracker, id, 21, 30), kAccepted);
  EXPECT_EQ(deliver(tracker, id, 11, 15), kAccepted);
  EXPECT_FALSE(tracker.highest_contiguous(id).has_value());
  EXPECT_EQ(tracker.range_count(id), 2U);
  EXPECT_EQ(deliver(tracker, id, 16, 20), kAccepted);  // joins both neighbours
  EXPECT_EQ(tracker.range_count(id), 1U);
  EXPECT_EQ(deliver(tracker, id, 1, 10), kAccepted);  // the prefix absorbs the range
  EXPECT_EQ(tracker.highest_contiguous(id), 30U);
  EXPECT_EQ(tracker.range_count(id), 0U);
}

TEST(StreamTracker, ClassifiesDuplicatesAndOverlaps) {
  StreamTracker tracker = make();
  const auto id = stream();
  ASSERT_EQ(deliver(tracker, id, 1, 10), kAccepted);
  ASSERT_EQ(deliver(tracker, id, 21, 30), kAccepted);
  EXPECT_EQ(tracker.check(id, 1, 10), kDuplicate);
  EXPECT_EQ(tracker.check(id, 3, 4), kDuplicate);
  EXPECT_EQ(tracker.check(id, 21, 30), kDuplicate);
  EXPECT_EQ(tracker.check(id, 25, 25), kDuplicate);
  EXPECT_EQ(tracker.check(id, 10, 11), rejected(AckReason::sequence_overlap));
  EXPECT_EQ(tracker.check(id, 15, 21), rejected(AckReason::sequence_overlap));
  EXPECT_EQ(tracker.check(id, 30, 31), rejected(AckReason::sequence_overlap));
  EXPECT_EQ(tracker.check(id, 5, 40), rejected(AckReason::sequence_overlap));
  EXPECT_EQ(tracker.check(id, 11, 20), kAccepted);
  EXPECT_EQ(tracker.check(id, 0, 1), rejected(AckReason::invalid_batch));
  EXPECT_EQ(tracker.check(id, 9, 8), rejected(AckReason::invalid_batch));
  EXPECT_FALSE(tracker.record(id, 3, 4).has_value());
  // Streams are independent.
  EXPECT_EQ(tracker.check(stream(2), 1, 10), kAccepted);
  EXPECT_EQ(tracker.check(stream(1, "collector-02"), 1, 10), kAccepted);
}

TEST(StreamTracker, RecognizesEveryResend) {
  // Batches of random sizes delivered in a shuffled order, then every batch sent again in a
  // different order: each original is accepted once and every resend is a duplicate.
  // A fixed seed keeps the test reproducible; nothing here needs unpredictability.
  std::mt19937_64 generator(20261208);  // NOLINT(cert-msc32-c,cert-msc51-cpp)
  StreamTracker tracker = make();
  const auto id = stream();
  std::vector<std::pair<std::uint64_t, std::uint64_t>> batches;
  std::uint64_t next = 1;
  for (int index = 0; index < 2000; ++index) {
    const std::uint64_t size = 1 + generator() % 50;
    batches.emplace_back(next, next + size - 1);
    next += size;
  }
  std::shuffle(batches.begin(), batches.end(), generator);
  for (const auto& [first, last] : batches) {
    ASSERT_EQ(deliver(tracker, id, first, last), kAccepted);
  }
  EXPECT_EQ(tracker.highest_contiguous(id), next - 1);
  EXPECT_EQ(tracker.range_count(id), 0U);
  std::shuffle(batches.begin(), batches.end(), generator);
  std::size_t duplicates = 0;
  for (const auto& [first, last] : batches) {
    duplicates += tracker.check(id, first, last) == kDuplicate ? 1U : 0U;
  }
  EXPECT_EQ(duplicates, batches.size());
}

TEST(StreamTracker, RecognizesResendsWhileRangesAreOpen) {
  StreamTracker tracker = make();
  const auto id = stream();
  for (std::uint64_t first = 101; first <= 1001; first += 100) {
    ASSERT_EQ(deliver(tracker, id, first, first + 49), kAccepted);
  }
  for (std::uint64_t first = 101; first <= 1001; first += 100) {
    EXPECT_EQ(tracker.check(id, first, first + 49), kDuplicate);
  }
  EXPECT_EQ(tracker.range_count(id), 10U);
}

TEST(StreamTracker, BoundsAreEnforcedAndRetryable) {
  StreamTracker tracker = make(StreamTrackerOptions{2, 2});
  const auto id = stream();
  ASSERT_EQ(deliver(tracker, id, 10, 10), kAccepted);
  ASSERT_EQ(deliver(tracker, id, 20, 20), kAccepted);
  EXPECT_EQ(tracker.check(id, 30, 30), rejected(AckReason::range_limit_exceeded));
  EXPECT_TRUE(is_retryable(AckReason::range_limit_exceeded));
  // A range that joins a neighbour or extends the prefix is still accepted.
  EXPECT_EQ(deliver(tracker, id, 21, 21), kAccepted);
  EXPECT_EQ(deliver(tracker, id, 9, 9), kAccepted);
  EXPECT_EQ(deliver(tracker, id, 1, 3), kAccepted);
  EXPECT_EQ(tracker.range_count(id), 2U);
  ASSERT_EQ(deliver(tracker, stream(2), 1, 1), kAccepted);
  EXPECT_EQ(tracker.check(stream(3), 1, 1), rejected(AckReason::stream_limit_exceeded));
  EXPECT_EQ(tracker.stream_count(), 2U);
  EXPECT_FALSE(StreamTracker::create(StreamTrackerOptions{0, 1}).has_value());
  EXPECT_FALSE(StreamTracker::create(StreamTrackerOptions{1, 0}).has_value());
}

TEST(StreamTracker, HandlesTheTopOfTheSequenceSpace) {
  StreamTracker tracker = make();
  const auto id = stream();
  EXPECT_EQ(deliver(tracker, id, kMax - 1, kMax), kAccepted);
  EXPECT_EQ(tracker.check(id, kMax, kMax), kDuplicate);
  EXPECT_EQ(deliver(tracker, id, 1, kMax - 2), kAccepted);
  EXPECT_EQ(tracker.highest_contiguous(id), kMax);
  EXPECT_EQ(tracker.check(id, 5, kMax), kDuplicate);
}

TEST(StreamTracker, PersistsAndRestores) {
  StreamTracker tracker = make();
  ASSERT_EQ(deliver(tracker, stream(1), 1, 10), kAccepted);
  ASSERT_EQ(deliver(tracker, stream(1), 15, 20), kAccepted);
  ASSERT_EQ(deliver(tracker, stream(2), 5, 5), kAccepted);
  const std::string saved = tracker.to_json();
  EXPECT_EQ(saved,
            std::string(
                R"({"format":"agentforge.sensor.receiver_stream_state","version":2,"streams":[)") +
                R"({"collector_id":"collector-01","boot_id":")" + test::kBootText +
                R"(","stream_epoch":"1","stream_nonce":")" + test::kNonceText +
                R"(","highest_contiguous_sequence":"10","ranges":[)"
                R"({"first_sequence":"15","last_sequence":"20"}]},)"
                R"({"collector_id":"collector-01","boot_id":")" +
                test::kBootText + R"(","stream_epoch":"2","stream_nonce":")" + test::kNonceText +
                R"(","highest_contiguous_sequence":null,"ranges":[)"
                R"({"first_sequence":"5","last_sequence":"5"}]}]})");
  const auto restored = StreamTracker::from_json(saved, {});
  ASSERT_TRUE(restored.has_value()) << restored.error().message;
  EXPECT_EQ(restored.value().to_json(), saved);
  EXPECT_EQ(restored.value().check(stream(1), 15, 20), kDuplicate);
  EXPECT_EQ(restored.value().highest_contiguous(stream(1)), 10U);
  EXPECT_FALSE(restored.value().highest_contiguous(stream(2)).has_value());
  // Bounds apply on load.
  EXPECT_FALSE(StreamTracker::from_json(saved, StreamTrackerOptions{1, 10}).has_value());
  EXPECT_TRUE(StreamTracker::from_json(make().to_json(), {}).has_value());
}

// DC-SEN-034: a collector whose state directory was restored from an older copy can hand out a
// stream epoch again. Its new run draws another stream nonce, so the receiver keeps the two streams
// apart: nothing of the new run is answered as a duplicate of the old run's events, and the old
// run's coverage never stands for the new run's (a HELLO_ACK would otherwise trim unsent records).
TEST(StreamTracker, AnEpochReusedUnderAnotherNonceIsANewStream) {
  StreamTracker tracker = make();
  const StreamIdentity before = stream(4);
  StreamIdentity restored = stream(4);
  restored.stream_nonce = id_of(0x70);
  ASSERT_EQ(deliver(tracker, before, 1, 10), kAccepted);
  EXPECT_EQ(tracker.epoch_reuses(before), 0U);

  // The new run's first HELLO_ACK reports nothing held, so nothing is trimmed unsent.
  EXPECT_FALSE(tracker.highest_contiguous(restored).has_value());
  EXPECT_EQ(tracker.epoch_reuses(restored), 1U) << "the reuse is visible before any batch";
  // Its batches cover the same numbers as the old run's and are accepted, not duplicates.
  EXPECT_EQ(tracker.check(restored, 1, 10), kAccepted);
  ASSERT_EQ(deliver(tracker, restored, 1, 6), kAccepted);
  EXPECT_EQ(tracker.highest_contiguous(restored), 6U);
  EXPECT_EQ(tracker.highest_contiguous(before), 10U) << "the old stream is unchanged";
  EXPECT_EQ(tracker.stream_count(), 2U);
  EXPECT_EQ(tracker.epoch_reuses(before), 1U);
  EXPECT_EQ(tracker.epoch_reuses(restored), 1U);
  // A resend of the new run's batch is still recognized as a duplicate within its own stream.
  EXPECT_EQ(tracker.check(restored, 1, 6), kDuplicate);
  // Other epochs, boots and collectors are not reuses.
  EXPECT_EQ(tracker.epoch_reuses(stream(5)), 0U);
  EXPECT_EQ(tracker.epoch_reuses(stream(4, "collector-02")), 0U);

  // Persisted and restored, the two streams stay apart.
  const auto reloaded = StreamTracker::from_json(tracker.to_json(), {});
  ASSERT_TRUE(reloaded.has_value()) << reloaded.error().message;
  EXPECT_EQ(reloaded.value().highest_contiguous(before), 10U);
  EXPECT_EQ(reloaded.value().highest_contiguous(restored), 6U);
  EXPECT_EQ(reloaded.value().check(restored, 7, 10), kAccepted);
}

TEST(StreamTracker, LoadRejectsInvalidState) {
  const std::string head =
      R"({"format":"agentforge.sensor.receiver_stream_state","version":2,"streams":[)";
  const auto with_stream = [&head](const std::string& contiguous, const std::string& ranges) {
    return head + R"({"collector_id":"c","boot_id":")" + test::kBootText +
           R"(","stream_epoch":"1","stream_nonce":")" + test::kNonceText +
           R"(","highest_contiguous_sequence":)" + contiguous + R"(,"ranges":[)" + ranges + "]}]}";
  };
  const auto range = [](const char* first, const char* last) {
    return std::string(R"({"first_sequence":")") + first + R"(","last_sequence":")" + last +
           R"("})";
  };
  ASSERT_TRUE(StreamTracker::from_json(with_stream(R"("5")", range("7", "9")), {}).has_value());
  const std::vector<std::string> invalid{
      "", "[]",
      head,  // truncated
      R"({"format":"other","version":1,"streams":[]})",
      R"({"format":"agentforge.sensor.receiver_stream_state","version":3,"streams":[]})",
      // Version 1 has no stream nonce (DC-SEN-034): refused, never guessed.
      R"({"format":"agentforge.sensor.receiver_stream_state","version":1,"streams":[]})",
      R"({"format":"agentforge.sensor.receiver_stream_state","version":2,"streams":[],"x":1})",
      R"({"format":"agentforge.sensor.receiver_stream_state","version":2,"version":2,"streams":[]})",
      head + R"({"collector_id":"c","boot_id":")" + test::kBootText +
          R"(","stream_epoch":"1","highest_contiguous_sequence":"5","ranges":[]}]})",  // no nonce
      with_stream(R"("0")", ""),               // zero is never a prefix
      with_stream("5", ""),                    // number, not decimal string
      with_stream(R"("5")", range("6", "9")),  // touches the prefix
      with_stream(R"("5")", range("9", "7")),  // inverted
      with_stream(R"("5")", range("7", "9") + "," + range("10", "12")),  // adjacent
      with_stream(R"("5")", range("10", "12") + "," + range("7", "8")),  // unsorted
      with_stream(R"("5")", range("7", "9") + "," + range("8", "12")),   // overlapping
      with_stream("null", range("1", "3")),                              // range at 1 is the prefix
  };
  for (const auto& text : invalid) {
    const auto loaded = StreamTracker::from_json(text, {});
    EXPECT_FALSE(loaded.has_value()) << text;
    if (!loaded.has_value()) {
      EXPECT_EQ(loaded.error().code, ProtocolErrorCode::malformed_message);
    }
  }
  const std::string one = with_stream(R"("5")", "");
  const std::string twice = head + one.substr(head.size(), one.size() - head.size() - 2) + "," +
                            one.substr(head.size(), one.size() - head.size() - 2) + "]}";
  EXPECT_FALSE(StreamTracker::from_json(twice, {}).has_value());
}

}  // namespace
}  // namespace agentforge::sensor::transport
