#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <vector>

/// Deterministic fault injection for MockEventSource.
///
/// Positions refer to the source's input order: index i is the i-th record of the replay (fixture
/// records repeated `repeat` times). Rates are per mille and drawn from a SplitMix64 generator
/// seeded with `seed`, so a plan produces the same records on every platform and run.
namespace agentforge::sensor::mock {

struct Burst {
  /// Input index after which the burst is delivered.
  std::size_t at{0};
  /// Extra copies of that record, each with its own kernel sequence value.
  std::size_t extra{0};
};

struct ClockSkew {
  /// From this input index on, monotonic timestamps are shifted by delta_ns.
  std::size_t at{0};
  std::int64_t delta_ns{0};
};

struct FaultPlan {
  std::uint64_t seed{0};
  /// Times the fixture is replayed. Each repetition shifts start and monotonic times past the
  /// previous one, so process keys stay distinct.
  std::size_t repeat{1};

  /// Records replaced by a corrupted copy (bad magic, wrong version, bad size, unterminated text,
  /// non-zero padding or unknown flags, chosen by the seed).
  std::vector<std::size_t> malformed_at;
  /// Records withheld and counted as dropped at the source (a source-side gap).
  std::vector<std::size_t> drop_at;
  /// Records delivered twice.
  std::vector<std::size_t> duplicate_at;
  /// Records whose PID is replaced by the first record's PID (start time unchanged): PID reuse.
  std::vector<std::size_t> pid_reuse_at;
  std::vector<Burst> bursts;
  std::vector<ClockSkew> clock_skews;
  /// Input index at which the boot changes: MockHooks::on_boot_change runs before the record is
  /// produced, and later monotonic timestamps restart near zero.
  std::optional<std::size_t> boot_change_at;
  /// start() fails with start_failed; the source then delivers nothing.
  bool fail_start{false};

  std::uint32_t malformed_per_mille{0};
  std::uint32_t drop_per_mille{0};
  std::uint32_t duplicate_per_mille{0};
};

/// SplitMix64: a small, fully specified generator (identical output on every platform, unlike the
/// standard library's distributions).
class SplitMix64 {
 public:
  explicit constexpr SplitMix64(std::uint64_t seed) noexcept : state_(seed) {}

  constexpr std::uint64_t next() noexcept {
    state_ += 0x9e3779b97f4a7c15ULL;
    std::uint64_t value = state_;
    value = (value ^ (value >> 30U)) * 0xbf58476d1ce4e5b9ULL;
    value = (value ^ (value >> 27U)) * 0x94d049bb133111ebULL;
    return value ^ (value >> 31U);
  }

  /// A value in [0, bound); bound must be > 0. The modulo bias is irrelevant for fault rates.
  constexpr std::uint64_t below(std::uint64_t bound) noexcept { return next() % bound; }

 private:
  std::uint64_t state_;
};

}  // namespace agentforge::sensor::mock
