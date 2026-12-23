#pragma once

#include <array>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/segmented_log.hpp"

/// The log of refused submissions (FR-FOR-004, ADR-0040 section 3A): one per tenant and one for
/// submissions no tenant could be assigned to.
namespace agentforge::forensics {

struct RejectionReason {
  std::string_view name;
  /// The refused bytes may themselves be evidence of contradiction or alteration.
  bool quarantine;
};

/// What rejection-reasons.json says. The contract file is the source and a test compares the two.
inline constexpr std::array<RejectionReason, 24> kRejectionReasons{{
    {"frame_too_large", false},
    {"schema_invalid", false},
    {"unknown_collector", false},
    {"collector_suspended", false},
    {"collector_revoked", false},
    {"collector_id_mismatch", false},
    {"tenant_field_in_payload", false},
    {"source_not_owned", false},
    {"key_unknown", false},
    {"key_not_owned", false},
    {"key_wrong_purpose", false},
    {"key_retired_after_grace", false},
    {"key_revoked", false},
    {"test_key_rejected", false},
    {"signature_invalid", true},
    {"merkle_mismatch", true},
    {"content_hash_mismatch", true},
    {"sequence_range_mismatch", false},
    {"chain_break_in_batch", true},
    {"equivocation", true},
    {"batch_conflict", true},
    {"unsigned_batch_rejected", false},
    {"vault_full", false},
    {"internal_error", false},
}};
[[nodiscard]] const RejectionReason* find_rejection_reason(std::string_view name) noexcept;

inline constexpr std::string_view kIngestionChannel = "ingestion";
inline constexpr std::string_view kAccessChannel = "access";

/// One refused submission.
struct Refusal {
  std::string channel{kIngestionChannel};
  std::string reason;
  /// Only when it was authenticated. Empty: null. A claimed identity is never recorded.
  std::string submitter_id;
  std::string session_id;  // Empty: null.
  /// Unset when the bytes were not read to the end.
  std::optional<evidence::Sha256Digest> received_hash;
  std::uint64_t received_bytes = 0;
  /// A copy is kept in the quarantine, under received_hash.
  bool quarantined = false;
  /// Printable ASCII, never content of the submission. Empty: null.
  std::string detail;
};

/// How much of a flood is written one by one. Development values, not a capacity commitment.
struct RejectionLimits {
  /// Per submitter, reason and interval. Counting each reason on its own keeps a flood of one kind
  /// from hiding the first refusals of another.
  std::uint32_t listed_per_interval = 10;
  std::int64_t interval_seconds = 60;
  /// Single records stop at this size of the log. Summaries go on in a margin of one sixteenth.
  std::uint64_t quota_bytes = 0;
};

/// What the log says, by reason.
struct RejectionCounts {
  std::map<std::string, std::uint64_t, std::less<>> listed;
  std::map<std::string, std::uint64_t, std::less<>> summarized;

  [[nodiscard]] VaultResult<void> apply(const evidence::JsonValue& body);
};

/// Not thread-safe. The caller holds the tenant's lock for each refresh and append together.
class RejectionLog {
 public:
  [[nodiscard]] static VaultResult<std::unique_ptr<RejectionLog>> open(VaultFileSystem& files,
                                                                       LogOptions options,
                                                                       RejectionLimits limits);

  [[nodiscard]] const RejectionCounts& counts() const noexcept { return counts_; }
  [[nodiscard]] const SegmentedLog& log() const noexcept { return *log_; }
  [[nodiscard]] VaultResult<void> refresh();
  /// Makes everything read so far durable, also what another process wrote.
  [[nodiscard]] VaultResult<void> sync() { return log_->sync(); }
  void set_quota(std::uint64_t bytes) noexcept { limits_.quota_bytes = bytes; }

  /// Will record() list this refusal on its own? A copy goes to the quarantine only then, because
  /// a summary names no submission.
  [[nodiscard]] bool lists(const Refusal& refusal, const evidence::UtcTime& now) const;
  /// Records a refusal, durably when it is listed. The result is its position, or nullopt when it
  /// was counted for the next summary. After an error the refusal still stands and is counted in
  /// unrecorded().
  [[nodiscard]] VaultResult<std::optional<std::uint64_t>> record(const Refusal& refusal,
                                                                 const evidence::UtcTime& now);
  /// Writes the summaries whose interval is over, or all of them before the log is closed.
  [[nodiscard]] VaultResult<void> summarize(const evidence::UtcTime& now, bool all);

  /// Counted and not yet in a summary. A crash loses this number and nothing else: the last listed
  /// record of the interval says that counting began.
  [[nodiscard]] std::uint64_t waiting() const noexcept;
  /// Refusals that could not be recorded at all, because the log failed or its margin was used up.
  [[nodiscard]] std::uint64_t unrecorded() const noexcept { return unrecorded_; }

 private:
  explicit RejectionLog(RejectionLimits limits) : limits_(limits) {}

  /// One submitter's current interval.
  struct Interval {
    evidence::UtcTime started_at;
    // A member that may be left out has an initializer, or compilers on Linux warn about it.
    // NOLINTBEGIN(readability-redundant-member-init)
    std::map<std::string, std::uint32_t, std::less<>> listed{};
    std::map<std::string, std::uint64_t, std::less<>> counted{};
    evidence::UtcTime first_counted_at{};
    evidence::UtcTime last_counted_at{};
    // NOLINTEND(readability-redundant-member-init)
  };
  using Submitter = std::pair<std::string, std::string>;  // Channel and submitter_id.

  [[nodiscard]] bool is_over(const Interval& interval, const evidence::UtcTime& now) const;
  [[nodiscard]] VaultResult<void> write_summary(const Submitter& submitter, Interval& interval,
                                                const evidence::UtcTime& now);
  [[nodiscard]] VaultResult<std::uint64_t> write(evidence::JsonValue body);
  void count(const Refusal& refusal, const evidence::UtcTime& now);

  RejectionLimits limits_;
  RejectionCounts counts_;
  std::map<Submitter, Interval> intervals_;
  std::uint64_t unrecorded_ = 0;
  std::unique_ptr<SegmentedLog> log_;
};

}  // namespace agentforge::forensics
