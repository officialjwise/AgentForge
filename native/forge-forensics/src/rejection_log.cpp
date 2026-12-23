#include "agentforge/forensics/rejection_log.hpp"

#include <algorithm>
#include <cstddef>
#include <iterator>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::UtcTime;

constexpr VaultErrorCode kCorrupt = VaultErrorCode::log_corrupt;
constexpr std::size_t kMaxDetailBytes = 256;
constexpr std::uint64_t kMarginFraction = 16;
constexpr std::string_view kCountingBegins =
    "limit reached: more of this kind are counted, not listed";

[[nodiscard]] JsonValue text_or_null(const std::string& text) {
  return text.empty() ? JsonValue(nullptr) : JsonValue(text);
}

// The contract allows printable ASCII. The vault writes every detail itself; this keeps a mistake
// in one of them from making the log unreadable.
[[nodiscard]] std::string bounded_detail(std::string_view detail, bool counting_begins) {
  std::string text(detail);
  if (counting_begins) {
    const std::size_t room = kMaxDetailBytes - kCountingBegins.size() - 2;
    text.resize(std::min(text.size(), room));
    text += text.empty() ? "" : "; ";
    text += kCountingBegins;
  }
  text.resize(std::min(text.size(), kMaxDetailBytes));
  std::ranges::replace_if(
      text, [](char character) { return character < ' ' || character > '~'; }, '?');
  return text;
}

[[nodiscard]] JsonValue listed_body(const Refusal& refusal, bool counting_begins,
                                    const UtcTime& now) {
  return JsonValue::object({
      {"record_type", "rejection"},
      {"recorded_at_utc", evidence::format_utc(now)},
      {"channel", refusal.channel},
      {"reason", refusal.reason},
      {"submitter_id", text_or_null(refusal.submitter_id)},
      {"session_id", text_or_null(refusal.session_id)},
      {"received_hash", refusal.received_hash.has_value()
                            ? JsonValue(refusal.received_hash->to_string())
                            : JsonValue(nullptr)},
      {"received_bytes", evidence::to_decimal(refusal.received_bytes)},
      {"quarantined", refusal.quarantined},
      {"detail", text_or_null(bounded_detail(refusal.detail, counting_begins))},
  });
}

}  // namespace

const RejectionReason* find_rejection_reason(std::string_view name) noexcept {
  const auto* found = std::ranges::find(kRejectionReasons, name, &RejectionReason::name);
  return found == kRejectionReasons.end() ? nullptr : found;
}

VaultResult<void> RejectionCounts::apply(const JsonValue& body) {
  const auto* type = body.find("record_type");
  const auto* name = type == nullptr ? nullptr : type->if_string();
  if (name != nullptr && *name == "rejection") {
    detail::StrictObject object(
        body, "rejection", kCorrupt,
        {"record_type", "recorded_at_utc", "channel", "reason", "submitter_id", "session_id",
         "received_hash", "received_bytes", "quarantined", "detail"});
    static_cast<void>(object.time("recorded_at_utc"));
    const auto reason = object.string("reason");
    static_cast<void>(object.nullable_digest("received_hash"));
    static_cast<void>(object.boolean("quarantined"));
    if (!object.ok()) {
      return object.failure<void>();
    }
    listed[reason] += 1;
    return VaultResult<void>::success();
  }
  if (name == nullptr || *name != "summary") {
    return vault_fail<void>(kCorrupt, "neither a rejection nor a summary");
  }
  detail::StrictObject object(body, "summary", kCorrupt,
                              {"record_type", "recorded_at_utc", "channel", "submitter_id",
                               "first_at_utc", "last_at_utc", "counts", "submissions_identified"});
  static_cast<void>(object.time("recorded_at_utc"));
  if (object.time("last_at_utc") < object.time("first_at_utc")) {
    object.problem("it ends before it starts");
  }
  const auto* items = object.member("counts").if_array();
  if (items == nullptr || items->empty()) {
    object.problem("counts");
  }
  if (!object.ok()) {
    return object.failure<void>();
  }
  for (const auto& item : *items) {
    detail::StrictObject count(item, "summary count", kCorrupt, {"reason", "count"});
    const auto reason = count.string("reason");
    const auto number = count.decimal("count");
    if (!count.ok()) {
      return count.failure<void>();
    }
    summarized[reason] += number;
  }
  return VaultResult<void>::success();
}

VaultResult<std::unique_ptr<RejectionLog>> RejectionLog::open(VaultFileSystem& files,
                                                              LogOptions options,
                                                              RejectionLimits limits) {
  using Opened = VaultResult<std::unique_ptr<RejectionLog>>;
  std::unique_ptr<RejectionLog> rejections(new RejectionLog(limits));
  auto log =
      SegmentedLog::open(files, std::move(options), [&rejections](const StoredEntry& stored) {
        return rejections->counts_.apply(stored.entry.body);
      });
  if (!log) {
    return Opened::failure(std::move(log).error());
  }
  rejections->log_ = std::move(log).value();
  return Opened::success(std::move(rejections));
}

VaultResult<void> RejectionLog::refresh() {
  return log_->refresh(
      [this](const StoredEntry& stored) { return counts_.apply(stored.entry.body); });
}

bool RejectionLog::is_over(const Interval& interval, const UtcTime& now) const {
  // A clock that went back also ends the interval, so a summary never ends before it starts.
  return now < interval.started_at ||
         now >= evidence::add_seconds(interval.started_at, limits_.interval_seconds);
}

bool RejectionLog::lists(const Refusal& refusal, const UtcTime& now) const {
  if (log_->stored_bytes() >= limits_.quota_bytes) {
    return false;
  }
  const auto interval = intervals_.find({refusal.channel, refusal.submitter_id});
  if (interval == intervals_.end() || is_over(interval->second, now)) {
    return true;
  }
  const auto& listed = interval->second.listed;
  const auto found = listed.find(refusal.reason);
  return found == listed.end() || found->second < limits_.listed_per_interval;
}

void RejectionLog::count(const Refusal& refusal, const UtcTime& now) {
  auto& interval = intervals_[{refusal.channel, refusal.submitter_id}];
  if (interval.counted.empty()) {
    interval.first_counted_at = now;
    interval.last_counted_at = now;
  }
  interval.last_counted_at = std::max(interval.last_counted_at, now);
  interval.counted[refusal.reason] += 1;
}

VaultResult<std::uint64_t> RejectionLog::write(JsonValue body) {
  using Written = VaultResult<std::uint64_t>;
  auto next = counts_;
  if (auto valid = next.apply(body); !valid) {
    return vault_fail<std::uint64_t>(VaultErrorCode::internal_error, valid.error().detail);
  }
  std::vector<JsonValue> bodies;
  bodies.push_back(std::move(body));
  const auto stored = log_->append(std::move(bodies));
  if (!stored) {
    return Written::failure(stored.error());
  }
  if (auto synced = log_->sync(); !synced) {
    return Written::failure(synced.error());
  }
  counts_ = std::move(next);
  return Written::success(stored.value().front().entry.position);
}

VaultResult<std::optional<std::uint64_t>> RejectionLog::record(const Refusal& refusal,
                                                               const UtcTime& now) {
  using Recorded = VaultResult<std::optional<std::uint64_t>>;
  if (refusal.channel == kIngestionChannel && find_rejection_reason(refusal.reason) == nullptr) {
    ++unrecorded_;
    return vault_fail<std::optional<std::uint64_t>>(VaultErrorCode::internal_error,
                                                    "an unknown rejection reason");
  }
  const Submitter submitter{refusal.channel, refusal.submitter_id};
  auto found = intervals_.find(submitter);
  if (found == intervals_.end()) {
    found = intervals_.emplace(submitter, Interval{.started_at = now}).first;
  } else if (is_over(found->second, now)) {
    // The counts of the old interval stay when their summary cannot be written now.
    if (auto written = write_summary(submitter, found->second, now); !written) {
      count(refusal, now);
      return Recorded::failure(written.error());
    }
    found->second = Interval{.started_at = now};
  }
  if (!lists(refusal, now)) {
    count(refusal, now);
    return Recorded::success(std::nullopt);
  }
  auto& listed = found->second.listed[refusal.reason];
  const auto position = write(listed_body(refusal, listed + 1 == limits_.listed_per_interval, now));
  if (!position) {
    ++unrecorded_;
    return Recorded::failure(position.error());
  }
  ++listed;
  return Recorded::success(position.value());
}

VaultResult<void> RejectionLog::write_summary(const Submitter& submitter, Interval& interval,
                                              const UtcTime& now) {
  if (interval.counted.empty()) {
    return VaultResult<void>::success();
  }
  if (log_->stored_bytes() >= limits_.quota_bytes + limits_.quota_bytes / kMarginFraction) {
    return vault_fail<void>(VaultErrorCode::out_of_space, "the rejection log is full");
  }
  evidence::JsonArray counts;
  counts.reserve(interval.counted.size());
  for (const auto& [reason, number] : interval.counted) {
    counts.push_back(
        JsonValue::object({{"reason", reason}, {"count", evidence::to_decimal(number)}}));
  }
  const auto written = write(JsonValue::object({
      {"record_type", "summary"},
      {"recorded_at_utc", evidence::format_utc(now)},
      {"channel", submitter.first},
      {"submitter_id", text_or_null(submitter.second)},
      {"first_at_utc", evidence::format_utc(interval.first_counted_at)},
      {"last_at_utc", evidence::format_utc(interval.last_counted_at)},
      {"counts", JsonValue(std::move(counts))},
      {"submissions_identified", false},
  }));
  if (!written) {
    return VaultResult<void>::failure(written.error());
  }
  interval.counted.clear();
  return VaultResult<void>::success();
}

VaultResult<void> RejectionLog::summarize(const UtcTime& now, bool all) {
  auto result = VaultResult<void>::success();
  for (auto next = intervals_.begin(); next != intervals_.end();) {
    if (!all && !is_over(next->second, now)) {
      ++next;
      continue;
    }
    if (auto written = write_summary(next->first, next->second, now); !written) {
      result = std::move(written);
      ++next;
      continue;
    }
    // Before the interval ends, the numbers already listed keep counting towards the limit.
    next = is_over(next->second, now) ? intervals_.erase(next) : std::next(next);
  }
  return result;
}

std::uint64_t RejectionLog::waiting() const noexcept {
  std::uint64_t total = 0;
  for (const auto& [submitter, interval] : intervals_) {
    for (const auto& [reason, number] : interval.counted) {
      total += number;
    }
  }
  return total;
}

}  // namespace agentforge::forensics
