#pragma once

#include <algorithm>
#include <array>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor {

/// What a full queue does with a new item. Contract spelling in kOverflowPolicyNames.
///
/// block_with_timeout must never be used where the producer is a kernel callback or any other
/// path that must not wait (Phase 1B reads the ring buffer on a userspace thread, which may wait).
enum class OverflowPolicy : std::uint8_t { drop_newest, drop_oldest, block_with_timeout };

inline constexpr std::array<std::string_view, 3> kOverflowPolicyNames{"drop_newest", "drop_oldest",
                                                                      "block_with_timeout"};

[[nodiscard]] std::string_view to_string(OverflowPolicy policy) noexcept;
[[nodiscard]] std::optional<OverflowPolicy> parse_overflow_policy(std::string_view text) noexcept;

enum class PushOutcome : std::uint8_t {
  /// Stored.
  enqueued,
  /// Stored after discarding the oldest item (drop_oldest).
  enqueued_dropped_oldest,
  /// Discarded because the queue was full (drop_newest).
  dropped_newest,
  /// Discarded because the queue stayed full for the whole timeout (block_with_timeout).
  timed_out,
  /// Discarded because the queue is closed.
  closed,
};

/// Every counter only grows, except depth. Each pushed item ends in exactly one of: popped,
/// dropped_oldest, cleared or still queued (depth); each rejected push in exactly one of
/// dropped_newest, block_timeouts or rejected_closed.
struct QueueCounters {
  std::size_t capacity{0};
  std::size_t depth{0};
  std::size_t high_watermark{0};
  std::uint64_t pushed{0};
  std::uint64_t popped{0};
  std::uint64_t dropped_newest{0};
  std::uint64_t dropped_oldest{0};
  std::uint64_t block_timeouts{0};
  std::uint64_t rejected_closed{0};
  std::uint64_t cleared{0};

  /// Items that were accepted or offered and will never be popped.
  [[nodiscard]] std::uint64_t lost() const noexcept {
    return dropped_newest + dropped_oldest + block_timeouts + rejected_closed + cleared;
  }

  friend bool operator==(const QueueCounters&, const QueueCounters&) = default;
};

/// A bounded multi-producer, multi-consumer FIFO with an explicit overflow policy.
///
/// Memory is fixed at construction: `capacity` slots of T are allocated once and reused, so the
/// queue's own footprint is capacity * sizeof(T) plus a constant; heap memory owned by the items
/// themselves (strings) is bounded by what each item may hold. All members are safe from any
/// thread; one mutex guards the state, and the counters are read under it.
template <typename T>
class BoundedQueue {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  static constexpr std::size_t kMaxCapacity = std::size_t{1} << 20U;

  /// Fails with invalid_argument unless 1 <= capacity <= kMaxCapacity.
  [[nodiscard]] static Result<std::unique_ptr<BoundedQueue>> create(
      std::size_t capacity, OverflowPolicy policy,
      std::chrono::milliseconds block_timeout = std::chrono::milliseconds{10}) {
    if (capacity == 0 || capacity > kMaxCapacity) {
      return fail<std::unique_ptr<BoundedQueue>>(ErrorCode::invalid_argument,
                                                 "queue capacity must be 1 to 1048576");
    }
    if (block_timeout.count() < 0) {
      return fail<std::unique_ptr<BoundedQueue>>(ErrorCode::invalid_argument,
                                                 "block timeout must not be negative");
    }
    return Result<std::unique_ptr<BoundedQueue>>::success(
        std::make_unique<BoundedQueue>(ConstructionKey{}, capacity, policy, block_timeout));
  }

  BoundedQueue(ConstructionKey /*key*/, std::size_t capacity, OverflowPolicy policy,
               std::chrono::milliseconds block_timeout)
      : slots_(capacity), policy_(policy), block_timeout_(block_timeout) {
    counters_.capacity = capacity;
  }

  BoundedQueue(const BoundedQueue&) = delete;
  BoundedQueue& operator=(const BoundedQueue&) = delete;
  BoundedQueue(BoundedQueue&&) = delete;
  BoundedQueue& operator=(BoundedQueue&&) = delete;
  ~BoundedQueue() = default;

  /// Offers an item; the outcome says whether it was stored. Only block_with_timeout waits.
  PushOutcome push(T&& item) {
    std::unique_lock lock(mutex_);
    if (closed_) {
      ++counters_.rejected_closed;
      return PushOutcome::closed;
    }
    PushOutcome outcome = PushOutcome::enqueued;
    if (size_ == slots_.size()) {
      switch (policy_) {
        case OverflowPolicy::drop_newest:
          ++counters_.dropped_newest;
          return PushOutcome::dropped_newest;
        case OverflowPolicy::drop_oldest:
          slots_[head_] = T{};
          head_ = (head_ + 1) % slots_.size();
          --size_;
          ++counters_.dropped_oldest;
          outcome = PushOutcome::enqueued_dropped_oldest;
          break;
        case OverflowPolicy::block_with_timeout:
          if (!not_full_.wait_for(lock, block_timeout_,
                                  [this] { return closed_ || size_ < slots_.size(); })) {
            ++counters_.block_timeouts;
            return PushOutcome::timed_out;
          }
          if (closed_) {
            ++counters_.rejected_closed;
            return PushOutcome::closed;
          }
          break;
      }
    }
    slots_[(head_ + size_) % slots_.size()] = std::move(item);
    ++size_;
    ++counters_.pushed;
    counters_.high_watermark = std::max(counters_.high_watermark, size_);
    lock.unlock();
    not_empty_.notify_one();
    return outcome;
  }

  /// Moves up to out.size() items into `out`, waiting at most `timeout` for the first one.
  /// Returns 0 on timeout, or when the queue is closed and empty.
  std::size_t pop_batch(std::span<T> out, std::chrono::milliseconds timeout) {
    if (out.empty()) {
      return 0;
    }
    std::unique_lock lock(mutex_);
    not_empty_.wait_for(lock, timeout, [this] { return closed_ || size_ > 0; });
    const std::size_t count = std::min(out.size(), size_);
    for (std::size_t index = 0; index < count; ++index) {
      out[index] = std::move(slots_[head_]);
      slots_[head_] = T{};
      head_ = (head_ + 1) % slots_.size();
    }
    size_ -= count;
    counters_.popped += count;
    lock.unlock();
    if (count > 0) {
      not_full_.notify_all();
    }
    return count;
  }

  [[nodiscard]] std::optional<T> try_pop() {
    std::unique_lock lock(mutex_);
    if (size_ == 0) {
      return std::nullopt;
    }
    std::optional<T> item(std::move(slots_[head_]));
    slots_[head_] = T{};
    head_ = (head_ + 1) % slots_.size();
    --size_;
    ++counters_.popped;
    lock.unlock();
    not_full_.notify_all();
    return item;
  }

  /// Rejects further pushes and wakes every waiter. Items already queued can still be popped.
  void close() noexcept {
    {
      const std::lock_guard lock(mutex_);
      closed_ = true;
    }
    not_empty_.notify_all();
    not_full_.notify_all();
  }

  /// Discards every queued item and returns how many; they are counted as cleared.
  std::size_t clear() {
    std::unique_lock lock(mutex_);
    const std::size_t count = size_;
    for (std::size_t index = 0; index < count; ++index) {
      slots_[(head_ + index) % slots_.size()] = T{};
    }
    head_ = 0;
    size_ = 0;
    counters_.cleared += count;
    lock.unlock();
    not_full_.notify_all();
    return count;
  }

  /// Reopens a closed, empty queue for a restarted pipeline. Counters keep growing.
  void reopen() noexcept {
    const std::lock_guard lock(mutex_);
    closed_ = false;
  }

  [[nodiscard]] std::size_t size() const {
    const std::lock_guard lock(mutex_);
    return size_;
  }
  [[nodiscard]] std::size_t capacity() const noexcept { return slots_.size(); }
  [[nodiscard]] OverflowPolicy policy() const noexcept { return policy_; }
  [[nodiscard]] bool closed() const {
    const std::lock_guard lock(mutex_);
    return closed_;
  }

  [[nodiscard]] QueueCounters counters() const {
    const std::lock_guard lock(mutex_);
    QueueCounters snapshot = counters_;
    snapshot.depth = size_;
    return snapshot;
  }

 private:
  mutable std::mutex mutex_;
  std::condition_variable not_empty_;
  std::condition_variable not_full_;
  std::vector<T> slots_;
  std::size_t head_{0};
  std::size_t size_{0};
  bool closed_{false};
  OverflowPolicy policy_;
  std::chrono::milliseconds block_timeout_;
  QueueCounters counters_;
};

}  // namespace agentforge::sensor
