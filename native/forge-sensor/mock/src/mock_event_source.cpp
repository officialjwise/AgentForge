#include "agentforge/sensor/mock/mock_event_source.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <filesystem>
#include <limits>
#include <memory>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/sensor/fixture_loader.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"

namespace agentforge::sensor::mock {
namespace {

constexpr auto kRelaxed = std::memory_order_relaxed;
constexpr std::uint64_t kNanosPerSecond = 1'000'000'000;
constexpr std::uint64_t kBootRestartNs = 1'000'000;

// Salts keep the per-fault random choices independent of each other.
constexpr std::uint64_t kSaltMalformed = 0x6d616c66;
constexpr std::uint64_t kSaltDrop = 0x64726f70;
constexpr std::uint64_t kSaltDuplicate = 0x64757065;
constexpr std::uint64_t kSaltCorruption = 0x636f7272;

// Byte offsets of header and record fields (raw_event_v1.h asserts the layout).
constexpr std::size_t kVersionOffset = 2;
constexpr std::size_t kSizeOffset = 4;
constexpr std::size_t kFlagsOffset = 28;
constexpr std::size_t kReserved0Offset = 52;
constexpr std::size_t kCommOffset = 80;

std::uint64_t add_saturating(std::uint64_t value, std::uint64_t amount) noexcept {
  return value > std::numeric_limits<std::uint64_t>::max() - amount
             ? std::numeric_limits<std::uint64_t>::max()
             : value + amount;
}

std::uint64_t shift(std::uint64_t value, std::int64_t delta) noexcept {
  if (delta >= 0) {
    return add_saturating(value, static_cast<std::uint64_t>(delta));
  }
  const auto magnitude = static_cast<std::uint64_t>(-(delta + 1)) + 1;
  return value > magnitude ? value - magnitude : 0;
}

template <typename T>
void write_at(RawRecord& record, std::size_t offset, T value) noexcept {
  if (offset + sizeof(T) <= record.bytes.size()) {
    std::memcpy(&record.bytes[offset], &value, sizeof(T));
  }
}

}  // namespace

MockEventSource::CreateResult MockEventSource::from_fixture(const std::filesystem::path& path,
                                                            FaultPlan plan, MockHooks hooks,
                                                            const FixtureLimits& limits) noexcept {
  try {
    auto loaded = load_process_fixture(path, limits);
    if (!loaded.has_value()) {
      return CreateResult::failure(std::move(loaded).error());
    }
    return from_events(std::move(loaded).value().events, std::move(plan), std::move(hooks));
  } catch (...) {
    // Reached only on allocation failure; building the error report may fail too.
    return CreateResult::failure({});
  }
}

MockEventSource::CreateResult MockEventSource::from_events(std::vector<ProcessEventV1> events,
                                                           FaultPlan plan, MockHooks hooks) {
  std::vector<wire::ParsedEvent> base;
  std::vector<FixtureError> errors;
  base.reserve(events.size());
  for (std::size_t index = 0; index < events.size(); ++index) {
    auto wire_form = to_wire_form(events[index], 0);
    if (!wire_form.has_value()) {
      errors.push_back(FixtureError{index + 1, "process.comm",
                                    FixtureErrorCode::constraint_violation,
                                    wire_form.error().message});
      continue;
    }
    base.push_back(wire_form.value());
  }
  if (!errors.empty()) {
    return CreateResult::failure(std::move(errors));
  }
  return CreateResult::success(std::make_unique<MockEventSource>(
      ConstructionKey{}, std::move(base), std::move(plan), std::move(hooks)));
}

MockEventSource::MockEventSource(ConstructionKey /*key*/, std::vector<wire::ParsedEvent> base,
                                 FaultPlan plan, MockHooks hooks)
    : base_(std::move(base)),
      plan_(std::move(plan)),
      hooks_(std::move(hooks)),
      total_(base_.size() * std::max<std::size_t>(plan_.repeat, 1)) {
  std::uint64_t latest = 0;
  for (const auto& event : base_) {
    latest =
        std::max({latest, event.monotonic_ns, event.start_time_ns, event.parent_start_time_ns});
  }
  cycle_period_ns_ = add_saturating(latest, kNanosPerSecond);
  if (plan_.boot_change_at.has_value() && *plan_.boot_change_at < total_) {
    // After a reboot the monotonic clock restarts: rebase so the change record lands near zero.
    const std::uint64_t at_change = event_at(*plan_.boot_change_at).monotonic_ns;
    boot_rebase_ns_ = at_change > kBootRestartNs ? at_change - kBootRestartNs : 0;
  }
  exhausted_.store(total_ == 0, kRelaxed);
}

wire::ParsedEvent MockEventSource::event_at(std::size_t index) const {
  wire::ParsedEvent event = base_[index % base_.size()];
  const auto cycle = static_cast<std::uint64_t>(index / base_.size());
  if (cycle > 0) {
    const std::uint64_t offset =
        cycle > std::numeric_limits<std::uint64_t>::max() / cycle_period_ns_
            ? std::numeric_limits<std::uint64_t>::max()
            : cycle * cycle_period_ns_;
    event.start_time_ns = add_saturating(event.start_time_ns, offset);
    if (event.parent_start_time_ns != 0) {
      event.parent_start_time_ns = add_saturating(event.parent_start_time_ns, offset);
    }
    event.monotonic_ns = add_saturating(event.monotonic_ns, offset);
  }
  if (chosen(plan_.pid_reuse_at, index, 0, 0)) {
    event.pid = base_.front().pid;
    event.tid = event.pid;
  }
  for (const auto& skew : plan_.clock_skews) {
    if (index >= skew.at) {
      event.monotonic_ns = shift(event.monotonic_ns, skew.delta_ns);
    }
  }
  if (boot_rebase_ns_ != 0 && plan_.boot_change_at.has_value() && index >= *plan_.boot_change_at) {
    event.monotonic_ns =
        event.monotonic_ns > boot_rebase_ns_ ? event.monotonic_ns - boot_rebase_ns_ : 0;
  }
  return event;
}

bool MockEventSource::chosen(const std::vector<std::size_t>& positions, std::size_t index,
                             std::uint32_t per_mille, std::uint64_t salt) const {
  if (std::find(positions.begin(), positions.end(), index) != positions.end()) {
    return true;
  }
  if (per_mille == 0) {
    return false;
  }
  SplitMix64 random(plan_.seed ^ salt ^
                    (static_cast<std::uint64_t>(index) * 0x9e3779b97f4a7c15ULL));
  return random.below(1000) < per_mille;
}

RawRecord MockEventSource::corrupt(RawRecord record, std::size_t index) const {
  SplitMix64 random(plan_.seed ^ kSaltCorruption ^ static_cast<std::uint64_t>(index));
  switch (random.below(8)) {
    case 0:
      record.bytes[0] ^= std::byte{0xFF};  // bad magic
      break;
    case 1:
      write_at<std::uint8_t>(record, kVersionOffset, 2);  // unsupported version
      break;
    case 2:
      write_at<std::uint32_t>(record, kSizeOffset, 4096);  // size above the v1 maximum
      break;
    case 3:
      write_at<std::uint32_t>(record, kSizeOffset, 40);  // size does not match the type
      break;
    case 4:
      for (std::size_t offset = 0; offset < AF_RAW_COMM_BYTES; ++offset) {
        record.bytes[kCommOffset + offset] = std::byte{'A'};  // comm without NUL
      }
      break;
    case 5:
      write_at<std::uint32_t>(record, kReserved0Offset, 1);  // non-zero padding
      break;
    case 6:
      write_at<std::uint32_t>(record, kFlagsOffset, 0x80000000U);  // unknown flag
      break;
    default:
      record.length = 10;  // shorter than a header
      break;
  }
  return record;
}

void MockEventSource::produce_next() {
  const std::size_t index = cursor_++;
  if (plan_.boot_change_at.has_value() && *plan_.boot_change_at == index && hooks_.on_boot_change) {
    hooks_.on_boot_change();
  }
  wire::ParsedEvent event = event_at(index);
  // A lost event still used a kernel sequence value, as a kernel drop would.
  event.kernel_seq = ++kernel_seq_;
  if (chosen(plan_.drop_at, index, plan_.drop_per_mille, kSaltDrop)) {
    dropped_.fetch_add(1, kRelaxed);
    return;
  }
  RawRecord record = encode(event);
  if (chosen(plan_.malformed_at, index, plan_.malformed_per_mille, kSaltMalformed)) {
    record = corrupt(record, index);
  }
  pending_.push_back(record);
  if (chosen(plan_.duplicate_at, index, plan_.duplicate_per_mille, kSaltDuplicate)) {
    pending_.push_back(record);
  }
  for (const auto& burst : plan_.bursts) {
    if (burst.at != index) {
      continue;
    }
    for (std::size_t copy = 0; copy < burst.extra; ++copy) {
      wire::ParsedEvent extra = event;
      extra.kernel_seq = ++kernel_seq_;
      pending_.push_back(encode(extra));
    }
  }
}

Result<void> MockEventSource::start(const SourceStartOptions& /*options*/) {
  if (plan_.fail_start) {
    start_failed_.store(true, kRelaxed);
    return Result<void>::failure(
        Error{ErrorCode::start_failed, "injected start failure (fault plan)"});
  }
  stopped_.store(false, kRelaxed);
  started_.store(true, kRelaxed);
  return Result<void>::success();
}

Result<std::size_t> MockEventSource::poll(std::span<RawRecord> out,
                                          std::chrono::milliseconds /*timeout*/) {
  if (!started_.load(kRelaxed) || start_failed_.load(kRelaxed)) {
    return fail<std::size_t>(ErrorCode::invalid_state, "source is not started");
  }
  if (stopped_.load(kRelaxed)) {
    return Result<std::size_t>::success(0);
  }
  std::size_t written = 0;
  while (written < out.size()) {
    if (pending_.empty()) {
      if (cursor_ >= total_) {
        break;
      }
      // A reboot ends the batch: records before and after it never share one poll, so the
      // pipeline sees the new boot ID before any record of the new boot.
      if (written > 0 && plan_.boot_change_at.has_value() && *plan_.boot_change_at == cursor_) {
        break;
      }
      produce_next();
      continue;
    }
    out[written++] = pending_.front();
    pending_.pop_front();
  }
  received_.fetch_add(written, kRelaxed);
  if (pending_.empty() && cursor_ >= total_) {
    exhausted_.store(true, kRelaxed);
  }
  return Result<std::size_t>::success(written);
}

void MockEventSource::stop() noexcept { stopped_.store(true, kRelaxed); }

SourceCapabilities MockEventSource::capabilities() const {
  HookReport hook{"mock.fixture_replay", HookStatus::not_attempted, "synthetic fixture replay"};
  if (start_failed_.load(kRelaxed)) {
    hook.status = HookStatus::failed;
    hook.detail = "injected start failure";
  } else if (started_.load(kRelaxed)) {
    hook.status = HookStatus::attached;
    if (stopped_.load(kRelaxed)) {
      hook.detach_reason = HookDetachReason::stop;  // health 1.4 (DEC-1D-122 D3)
    }
  }
  return SourceCapabilities{{hook}};
}

SourceCounters MockEventSource::counters() const noexcept {
  return SourceCounters{received_.load(kRelaxed), dropped_.load(kRelaxed), 0};
}

bool MockEventSource::exhausted() const noexcept { return exhausted_.load(kRelaxed); }

}  // namespace agentforge::sensor::mock
