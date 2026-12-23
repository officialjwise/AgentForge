#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/segmented_log.hpp"

// What a tenant's evidence ledger says (ADR-0040 sections 3, 6 and 7): which batches are committed,
// what each stream holds and misses, and how far checkpoints reach. The state is rebuilt from the
// log at every start and never stored, so it cannot disagree with the log.
namespace agentforge::forensics {

/// An inclusive range of sequence numbers.
struct SequenceRange {
  std::uint64_t first = 0;
  std::uint64_t last = 0;

  [[nodiscard]] bool contains(const SequenceRange& other) const noexcept {
    return first <= other.first && other.last <= last;
  }
  [[nodiscard]] bool overlaps(const SequenceRange& other) const noexcept {
    return first <= other.last && other.first <= last;
  }
  friend bool operator==(const SequenceRange&, const SequenceRange&) = default;
};

/// A committed batch. Only these are evidence.
struct HeldBatch {
  std::string batch_id;
  /// Unset for an unsigned batch.
  std::optional<evidence::Sha256Digest> manifest_hash;
  std::string collector_id;
  evidence::StreamKey stream;
  std::string stream_nonce;
  /// From its first record to its last.
  SequenceRange range;
  /// What the submission accounted for. Wider only for an unsigned batch.
  SequenceRange covered;
  std::uint32_t record_count = 0;
  /// The batch as it arrived, and the envelopes the vault built from it.
  StoredObject acquired;
  StoredObject envelopes;
  std::uint64_t accepted_position = 0;
  std::uint64_t commit_position = 0;
  /// Where its envelope_ref entries are. They lie in one segment.
  EntryLocation first_ref;
  EntryLocation last_ref;
  std::string first_evidence_id;
  std::string last_evidence_id;
  evidence::Sha256Digest first_record_hash;
  evidence::Sha256Digest last_record_hash;
  bool signature_verified = false;
  /// The rules the batch was checked under when it arrived.
  std::string verification_policy_version;
  evidence::UtcTime accepted_at_utc;
  evidence::UtcTime retention_basis_utc;
  std::uint64_t retention_policy_version = 0;
  /// The entry that says the original was removed by an explicit disposition. 0: it was not.
  /// Everything else about the batch remains.
  std::uint64_t tombstone_position = 0;

  [[nodiscard]] bool disposed() const noexcept { return tombstone_position > 0; }
};

/// An unsigned batch that held only statements about lost records.
struct BatchWithoutRecords {
  std::string collector_id;
  evidence::StreamKey stream;
  std::string stream_nonce;
  SequenceRange covered;
  StoredObject acquired;
  std::uint64_t position = 0;
};

/// The log a damaged end was moved from, and the hash of its bytes.
using MovedEndKey = std::pair<std::string, evidence::Sha256Digest>;

/// One run of a source under an epoch: the collector and the nonce of its transport stream.
using StreamRun = std::pair<std::string, std::string>;

/// What a run has delivered. It answers the collector and says nothing about gaps in evidence.
struct RunCoverage {
  /// Every number from 1 to here was accounted for by a batch.
  std::uint64_t contiguous = 0;
  /// Ranges beyond the first hole: from their first to their last number.
  std::map<std::uint64_t, std::uint64_t> ahead;
};

/// The highest sequence a stream holds, with the hash of its record.
struct StreamTail {
  std::uint64_t sequence = 0;
  evidence::Sha256Digest record_hash;

  friend bool operator==(const StreamTail&, const StreamTail&) = default;
};

struct OpenGap {
  SequenceRange range;
  /// The gap_detected entry. A gap that was filled in part leaves pieces with one position.
  std::uint64_t position = 0;
  bool declared = false;
};

/// What the ledger says about the link from an epoch to an earlier one.
struct EpochLink {
  bool linked = false;
  /// Of epoch_link_missing; empty when linked.
  std::string reason;
  std::optional<evidence::PreviousEpoch> stated;

  friend bool operator==(const EpochLink&, const EpochLink&) = default;
};

/// Why an epoch is not linked, as epoch_link_missing spells it.
inline constexpr std::string_view kLinkStateLost = "source_state_lost";
inline constexpr std::string_view kLinkNotHeld = "previous_epoch_not_held";
inline constexpr std::string_view kLinkEndDiffers = "end_differs";
inline constexpr std::string_view kLinkEarlierEpochHeld = "earlier_epoch_held";
inline constexpr std::string_view kLinkNotStated = "not_stated";

/// Compares the end a source states for an earlier epoch with the end the vault holds.
[[nodiscard]] EpochLink judge_epoch_link(const evidence::PreviousEpoch& stated,
                                         const std::optional<StreamTail>& held);

struct StreamState {
  /// Committed batches by their first sequence. Their ranges are disjoint.
  std::map<std::uint64_t, std::size_t> batches;
  /// By first sequence, disjoint from each other and from the batches.
  std::map<std::uint64_t, OpenGap> open_gaps;
  /// Ranges that signed loss markers of the source name.
  std::vector<SequenceRange> declared_losses;
  /// The nonces of the runs seen under this epoch, the first one first.
  std::vector<std::string> nonces;
  std::optional<EpochLink> link;
  /// The open heartbeat_missing entry.
  std::optional<std::uint64_t> heartbeat_missing;
  std::map<StreamRun, RunCoverage> coverage;
};

/// A checkpoint the ledger names.
struct CheckpointMark {
  /// Entries it covers.
  std::uint64_t position = 0;
  evidence::Sha256Digest hash;
  std::uint64_t entry_position = 0;
  evidence::UtcTime recorded_at_utc;
  LogHead custody_head;
  LogHead rejections_head;
};

class LedgerState {
 public:
  explicit LedgerState(std::string log_id) : log_id_(std::move(log_id)) {}

  /// Applies the next entry. log_corrupt when it contradicts the entries before it: the log's
  /// hashes may be right, but this vault never writes such an entry.
  [[nodiscard]] VaultResult<void> apply(const StoredEntry& stored);
  /// Would these bodies, appended together after `head`, all apply? Changes nothing. The writer
  /// asks before it writes, so a mistake in it never reaches the log.
  [[nodiscard]] VaultResult<void> preview(const LogHead& head,
                                          std::span<const evidence::JsonValue> bodies) const;

  /// In the order of their commits, which is also the order of their evidence IDs.
  [[nodiscard]] const std::vector<HeldBatch>& batches() const noexcept { return batches_; }
  [[nodiscard]] const HeldBatch* batch(std::string_view batch_id) const;
  [[nodiscard]] const BatchWithoutRecords* batch_without_records(std::string_view batch_id) const;
  /// Everything that arrived and was stored, in the order of its ledger entries: committed
  /// batches, batches without records and restated ranges. Each needs one acquisition record in
  /// the custody ledger. `basis` is empty: whoever writes the record states it.
  [[nodiscard]] const std::vector<Acquisition>& acquisitions() const noexcept {
    return acquisitions_;
  }
  /// The batch whose evidence IDs include this one, or null.
  [[nodiscard]] const HeldBatch* batch_of_evidence(std::string_view evidence_id) const;

  [[nodiscard]] const std::map<evidence::StreamKey, StreamState>& streams() const noexcept {
    return streams_;
  }
  [[nodiscard]] const StreamState* stream(const evidence::StreamKey& key) const;
  [[nodiscard]] std::optional<StreamTail> tail(const evidence::StreamKey& key) const;
  /// Up to which sequence one run's batches arrived without a hole. nullopt when nothing of the
  /// run is held from 1, or when it is not the first run under its epoch: the collector would
  /// otherwise delete batches the vault never received.
  [[nodiscard]] std::optional<std::uint64_t> coverage(const evidence::StreamKey& key,
                                                      const std::string& collector_id,
                                                      const std::string& nonce) const;

  /// An accepted batch that has no commit yet. Between two appends: a crash left it.
  struct Unfinished {
    std::string batch_id;
    std::uint64_t accepted_position = 0;
  };
  [[nodiscard]] std::optional<Unfinished> unfinished() const;

  /// The highest evidence ID given out, also by aborted batches. Empty before the first.
  [[nodiscard]] const std::string& last_evidence_id() const noexcept { return last_evidence_id_; }
  /// The last one.
  [[nodiscard]] const std::optional<CheckpointMark>& checkpoint() const noexcept {
    return checkpoint_;
  }
  /// Every one, the first one first.
  [[nodiscard]] const std::vector<CheckpointMark>& checkpoints() const noexcept {
    return checkpoints_;
  }
  /// Where each entry is: the one at position n is number n - 1.
  [[nodiscard]] const std::vector<EntryLocation>& locations() const noexcept { return locations_; }
  /// When the first entry was recorded that no checkpoint covers. Unset: there is none.
  [[nodiscard]] const std::optional<evidence::UtcTime>& uncovered_since() const noexcept {
    return uncovered_since_;
  }
  /// True when some entry names the object: as acquired, as derived, or as an orphan already
  /// listed.
  [[nodiscard]] bool names_object(const evidence::Sha256Digest& hash) const {
    return named_objects_.contains(hash);
  }
  /// Bytes of the objects the ledger names and has not disposed of. An orphan counts as nothing:
  /// its entry does not state a size.
  [[nodiscard]] std::uint64_t object_bytes() const noexcept { return object_bytes_; }
  /// The objects the ledger names, with their sizes; 0 when it does not count the object: an
  /// original that was disposed of, or an orphan.
  [[nodiscard]] const std::map<evidence::Sha256Digest, std::uint64_t>& named_objects()
      const noexcept {
    return named_objects_;
  }
  /// The log ends that recovery entries say were moved, each with the number of such entries.
  [[nodiscard]] const std::map<MovedEndKey, std::uint64_t>& moved_ends() const noexcept {
    return moved_ends_;
  }
  /// The highest position of the rejection log that a conflict names. 0: none does.
  [[nodiscard]] std::uint64_t last_rejection_position() const noexcept {
    return last_rejection_position_;
  }
  /// The last capacity level recorded for a quota: warning, critical, full, or empty.
  [[nodiscard]] std::string_view capacity_level(std::string_view quota) const;
  /// Conflicts recorded so far.
  [[nodiscard]] std::uint64_t conflicts() const noexcept { return conflicts_; }
  /// Entries of a type this program does not know. Their hashes were checked.
  [[nodiscard]] std::uint64_t unknown_entries() const noexcept { return unknown_entries_; }

 private:
  /// What an entry does once it counts. An entry between batch_accepted and batch_commit counts
  /// only with the commit.
  using Change = std::function<void(LedgerState&)>;
  struct Pending {
    HeldBatch batch;
    std::uint32_t refs = 0;
    std::uint64_t last_sequence = 0;
    std::string last_evidence_id;
    std::vector<Change> changes;
    /// A recovery entry follows it, so only batch_aborted can.
    bool interrupted = false;
  };
  struct Entry {
    std::uint64_t position = 0;
    evidence::Sha256Digest previous;
    EntryLocation location;
    const evidence::JsonValue* body = nullptr;
  };

  /// Checks one entry against the state and `pending`, and gives what it changes. The state itself
  /// is not touched; `pending` is.
  [[nodiscard]] VaultResult<Change> check(const Entry& entry,
                                          std::optional<Pending>& pending) const;
  /// One per entry type, all with the signature the table in check() needs.
  [[nodiscard]] static VaultResult<Change> check_accepted(const LedgerState& ledger,
                                                          const Entry& entry,
                                                          std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_ref(const LedgerState& ledger, const Entry& entry,
                                                     std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_commit(const LedgerState& ledger,
                                                        const Entry& entry,
                                                        std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_aborted(const LedgerState& ledger,
                                                         const Entry& entry,
                                                         std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_without_records(const LedgerState& ledger,
                                                                 const Entry& entry,
                                                                 std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_duplicate(const LedgerState& ledger,
                                                           const Entry& entry,
                                                           std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_restated(const LedgerState& ledger,
                                                          const Entry& entry,
                                                          std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_conflict(const LedgerState& ledger,
                                                          const Entry& entry,
                                                          std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_gap(const LedgerState& ledger, const Entry& entry,
                                                     std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_gap_filled(const LedgerState& ledger,
                                                            const Entry& entry,
                                                            std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_linked(const LedgerState& ledger,
                                                        const Entry& entry,
                                                        std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_link_missing(const LedgerState& ledger,
                                                              const Entry& entry,
                                                              std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_epoch_reused(const LedgerState& ledger,
                                                              const Entry& entry,
                                                              std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_heartbeat_missing(const LedgerState& ledger,
                                                                   const Entry& entry,
                                                                   std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_heartbeat_resumed(const LedgerState& ledger,
                                                                   const Entry& entry,
                                                                   std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_loss(const LedgerState& ledger, const Entry& entry,
                                                      std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_capacity(const LedgerState& ledger,
                                                          const Entry& entry,
                                                          std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_checkpoint(const LedgerState& ledger,
                                                            const Entry& entry,
                                                            std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_recovery(const LedgerState& ledger,
                                                          const Entry& entry,
                                                          std::optional<Pending>& pending);
  [[nodiscard]] static VaultResult<Change> check_tombstone(const LedgerState& ledger,
                                                           const Entry& entry,
                                                           std::optional<Pending>& pending);

  void note_coverage(const StoredEntry& stored);
  void name_object(const StoredObject& object);
  void insert(HeldBatch batch);
  void add_acquisition(const std::string& batch_id, const std::string& collector_id,
                       const evidence::StreamKey& stream, const SequenceRange& range,
                       std::uint64_t position, const evidence::Sha256Digest& object,
                       std::uint64_t evidence_count);
  void cover(const evidence::StreamKey& stream, const StreamRun& run, const SequenceRange& range);
  void fill_gap(const evidence::StreamKey& stream, const SequenceRange& range);

  std::string log_id_;
  std::vector<HeldBatch> batches_;
  std::map<std::string, std::size_t, std::less<>> by_id_;
  std::map<std::string, BatchWithoutRecords, std::less<>> without_records_;
  std::vector<Acquisition> acquisitions_;
  std::map<evidence::StreamKey, StreamState> streams_;
  std::optional<Pending> pending_;
  std::string last_evidence_id_;
  std::optional<CheckpointMark> checkpoint_;
  std::vector<CheckpointMark> checkpoints_;
  std::vector<EntryLocation> locations_;
  std::optional<evidence::UtcTime> uncovered_since_;
  /// With their sizes.
  std::map<evidence::Sha256Digest, std::uint64_t> named_objects_;
  std::uint64_t object_bytes_ = 0;
  std::map<MovedEndKey, std::uint64_t> moved_ends_;
  std::uint64_t last_rejection_position_ = 0;
  std::map<std::string, std::string, std::less<>> capacity_;
  std::uint64_t conflicts_ = 0;
  std::uint64_t unknown_entries_ = 0;
};

}  // namespace agentforge::forensics
