#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/custody_state.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/segmented_log.hpp"

/// The custody ledger of a tenant (FR-FOR-003, ADR-0040 sections 3 and 5): who did what with
/// evidence, when and why. Every record is signed and chained.
namespace agentforge::forensics {

enum class Presence : std::uint8_t { never, optional, required };

/// What custody-actions.json says about an action. The contract file is the source and a test
/// compares the two.
struct CustodyActionRule {
  std::string_view name;
  bool phase_required;
  Presence access;
  bool reason_required;
  bool approval_required;
};

inline constexpr std::array<CustodyActionRule, 13> kCustodyActions{{
    {"acquisition", false, Presence::never, false, false},
    {"verification", false, Presence::optional, false, false},
    {"access", true, Presence::required, false, false},
    {"case_scope_registered", false, Presence::optional, false, false},
    {"case_scope_conflict", false, Presence::optional, false, false},
    {"hold_placed", false, Presence::never, true, false},
    {"hold_released", false, Presence::never, true, true},
    {"disposition", false, Presence::never, true, true},
    {"retained_copy_removed", false, Presence::never, true, false},
    {"enrollment_change", false, Presence::never, true, false},
    {"key_change", false, Presence::never, true, false},
    {"export", true, Presence::optional, true, false},
    {"derivative_creation", false, Presence::optional, false, false},
}};
[[nodiscard]] const CustodyActionRule* find_custody_action(std::string_view name) noexcept;

/// The retention policy an action was decided under.
struct PolicyReference {
  std::uint64_t version = 0;
  evidence::Sha256Digest hash;
};

/// What a caller states for one record. The writer adds the identifier, the time and the tool.
struct CustodyEntry {
  std::string action;
  std::string phase;  // Empty: null.
  Actor actor;
  std::string case_id;       // Empty: null.
  std::string purpose;       // Empty: null.
  std::string reason;        // Empty: null.
  std::string approval_id;   // Empty: null.
  std::string outcome_code;  // Empty: null.
  std::optional<std::uint64_t> evidence_count;
  std::vector<evidence::Sha256Digest> object_hashes;
  std::optional<PolicyReference> retention_policy;
  evidence::JsonValue access;  // Null, or the access object.
  evidence::JsonValue details;
};

/// Outcome codes of a disposition or a removal that was refused.
inline constexpr std::string_view kApprovalMissing = "approval_missing";
inline constexpr std::string_view kEvidenceHeld = "evidence_held";
inline constexpr std::string_view kWithinRetention = "within_retention";
inline constexpr std::string_view kAlreadyDisposed = "already_disposed";
inline constexpr std::string_view kBatchNotFound = "batch_not_found";

/// The body of a custody record. invalid_argument when the action is unknown or a rule of
/// custody-actions.json is broken, for example a hold without a reason.
[[nodiscard]] VaultResult<evidence::JsonValue> custody_body(const CustodyEntry& entry,
                                                            std::string_view custody_id,
                                                            const evidence::UtcTime& now,
                                                            const Tool& tool);

/// The custody_id of a record in the log.
[[nodiscard]] std::string custody_id_of(const LogEntry& entry);

/// Why an acquisition record exists: written before the acknowledgement, or at start-up for a batch
/// that had been committed without it.
inline constexpr std::string_view kBasisIngestion = "ingestion";
inline constexpr std::string_view kBasisRecovery = "recovery";

struct Acquisition {
  std::string batch_id;
  std::string collector_id;
  std::string source_id;
  std::uint64_t stream_epoch = 0;
  std::uint64_t first_sequence = 0;
  std::uint64_t last_sequence = 0;
  std::uint64_t commit_position = 0;
  std::string basis;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  // Of the record itself, beside its details.
  evidence::Sha256Digest object{};
  // NOLINTEND(readability-redundant-member-init)
  std::uint64_t evidence_count = 0;
};
[[nodiscard]] evidence::JsonValue acquisition_details(const Acquisition& acquisition);
/// The records of registry events: a changed enrollment, a new or changed key. The reason is the
/// one stated for the event.
[[nodiscard]] CustodyEntry enrollment_change_entry(const Actor& actor, std::string reason,
                                                   std::uint64_t registry_position);
[[nodiscard]] CustodyEntry key_change_entry(const Actor& actor, std::string reason,
                                            std::uint64_t registry_position,
                                            std::string_view key_id);

/// A tenant's custody ledger on disk with its state. The caller holds the tenant's lock.
class CustodyLedger {
 public:
  [[nodiscard]] static VaultResult<std::unique_ptr<CustodyLedger>> open(VaultFileSystem& files,
                                                                        LogOptions options,
                                                                        Sources sources, Tool tool);

  [[nodiscard]] const CustodyState& state() const noexcept { return state_; }
  [[nodiscard]] const SegmentedLog& log() const noexcept { return *log_; }
  [[nodiscard]] VaultResult<void> refresh();
  /// Makes everything read so far durable, also what another process wrote.
  [[nodiscard]] VaultResult<void> sync() { return log_->sync(); }

  /// Appends the records in one write and makes them durable. A successful return is what an
  /// operation waits for before it reports success. invalid_argument, and nothing written, when a
  /// record contradicts the ledger. Each one is compared with the ledger as it is now, so records
  /// that depend on each other are appended one after the other.
  [[nodiscard]] VaultResult<std::vector<StoredEntry>> append(
      const std::vector<CustodyEntry>& entries);

 private:
  CustodyLedger(Sources sources, Tool tool) : sources_(sources), tool_(std::move(tool)) {}
  [[nodiscard]] VaultResult<void> apply(const StoredEntry& stored);

  Sources sources_;
  Tool tool_;
  CustodyState state_;
  std::unique_ptr<SegmentedLog> log_;
};

}  // namespace agentforge::forensics
