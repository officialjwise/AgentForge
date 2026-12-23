#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/access/scope_registration.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/segmented_log.hpp"

// What a tenant's custody ledger says that other parts of the vault depend on (ADR-0040 sections
// 9.5, 10 and 12): cases with their scopes, holds, accesses and their outcomes, exports and
// dispositions. The state is rebuilt from the log at every start and never stored.
namespace agentforge::forensics {

/// Two contents for one version of a case's scope. Every read of the case is refused until a later
/// version resolves it.
struct ScopeConflict {
  std::string conflict_id;
  std::uint64_t scope_version = 0;
  evidence::Sha256Digest registered_digest;
  evidence::Sha256Digest offered_digest;
  evidence::UtcTime recorded_at_utc;
};

/// One version of a case's scope.
struct ScopeVersion {
  evidence::access::CaseScope scope;
  evidence::UtcTime registered_at_utc;
};

struct CaseRecord {
  /// What the registration rules read: versions, digests and an open conflict.
  evidence::access::RegisteredCase registered;
  /// The same versions with their scopes.
  std::vector<ScopeVersion> versions;
  std::optional<ScopeConflict> conflict;
  /// Positions of the custody records that name the case, ascending.
  std::vector<std::uint64_t> records;

  [[nodiscard]] const evidence::access::CaseScope& scope() const { return versions.back().scope; }
};

/// A preservation hold on everything in a case's scope.
struct Hold {
  /// The record that placed it.
  std::string custody_id;
  std::string case_id;
  /// Index of the scope version in force when it was placed. What that version or any later one
  /// covers is held: a narrower scope never takes evidence out of a hold.
  std::size_t first_version = 0;
  bool released = false;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Positions of the records that placed and released it.
  std::vector<std::uint64_t> records{};
  // NOLINTEND(readability-redundant-member-init)
};

/// The access and the number of its attempt.
using AttemptKey = std::pair<std::string, std::int64_t>;

/// An attempt of an access, or an export. An attempt that released nothing, such as a refused one,
/// is its own outcome.
struct ReleaseMark {
  /// The first record about it.
  std::uint64_t position = 0;
  std::string custody_id;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// The record of its outcome. Empty: data left the vault, or was about to, and no record says yet
  /// how that ended.
  std::string outcome_custody_id{};
  // NOLINTEND(readability-redundant-member-init)
};

/// Everything the vault remembers of an access: what each of its attempts must have in common.
struct AccessMark {
  std::string service_id;  // Empty: the development tool.
  std::string idempotency_key;
  std::string case_id;  // Empty: no case.
  std::string operation;
  evidence::Sha256Digest query_hash;

  friend bool operator==(const AccessMark&, const AccessMark&) = default;
};

struct ExportMark {
  std::string case_id;
  std::uint64_t evidence_count = 0;
  /// The originals of the batches in the bundle, as acquired.
  std::vector<evidence::Sha256Digest> originals;
  evidence::Sha256Digest manifest_hash;
  ReleaseMark release;
};

/// An original whose removal was decided and recorded.
struct Disposition {
  std::string custody_id;
  /// Where the evidence ledger says so. After a crash this entry may still be missing.
  std::uint64_t tombstone_position = 0;
  /// The version of the tenant's retention policy it was decided under.
  std::uint64_t policy_version = 0;
};

class CustodyState {
 public:
  /// Where a record is in the log.
  struct Place {
    std::uint64_t position = 0;
    EntryLocation location;
  };

  /// Applies the body of the next record. log_corrupt when a record this program understands does
  /// not have the form of its contract or contradicts an earlier one. A record of an unknown action
  /// stays valid and is only listed.
  [[nodiscard]] VaultResult<void> apply(const evidence::JsonValue& body, const Place& place);
  /// Would the body apply now? Changes nothing.
  [[nodiscard]] VaultResult<void> check(const evidence::JsonValue& body) const;

  /// Commit positions of the evidence ledger that have their acquisition record.
  [[nodiscard]] const std::set<std::uint64_t>& acquired_commits() const noexcept {
    return acquired_commits_;
  }
  /// Positions of registry events that have their custody record.
  [[nodiscard]] const std::set<std::uint64_t>& registry_positions() const noexcept {
    return registry_positions_;
  }

  [[nodiscard]] const CaseRecord* find_case(std::string_view case_id) const;
  [[nodiscard]] const std::map<std::string, CaseRecord, std::less<>>& cases() const noexcept {
    return cases_;
  }
  /// In the order they were placed, released ones included.
  [[nodiscard]] const std::vector<Hold>& holds() const noexcept { return holds_; }
  [[nodiscard]] const Hold* hold(std::string_view custody_id) const;

  /// May this attempt go on? Not when its number was used, and not when the access or its
  /// idempotency key stands for something else.
  [[nodiscard]] bool admits(const AttemptKey& attempt, const AccessMark& access) const;
  [[nodiscard]] const AccessMark* access(std::string_view access_id) const;
  [[nodiscard]] const ReleaseMark* attempt(const AttemptKey& attempt) const;
  /// Positions of the release_attempted records without an outcome, with their times.
  [[nodiscard]] const std::map<std::uint64_t, evidence::UtcTime>& open_releases() const noexcept {
    return open_releases_;
  }
  [[nodiscard]] const std::map<std::string, ExportMark, std::less<>>& exports() const noexcept {
    return exports_;
  }
  /// By batch.
  [[nodiscard]] const std::map<std::string, Disposition, std::less<>>& dispositions()
      const noexcept {
    return dispositions_;
  }
  /// How many of the recovered log ends with these bytes were removed by command.
  [[nodiscard]] std::uint64_t removed_ends(const evidence::Sha256Digest& hash) const;

  /// Of every record, by position from 1.
  [[nodiscard]] const std::vector<EntryLocation>& locations() const noexcept { return locations_; }
  /// The records of the attempts that name this evidence record, outcomes included, ascending. Only
  /// those of the case, or of every access for an empty case_id.
  [[nodiscard]] std::vector<std::uint64_t> records_of_evidence(std::string_view evidence_id,
                                                               std::string_view case_id) const;
  /// The acquisition, verification and disposition records that name this original, ascending.
  [[nodiscard]] std::vector<std::uint64_t> records_of_object(
      const evidence::Sha256Digest& hash) const;

 private:
  /// The rules, one per action (custody_state.cpp).
  friend struct CustodyRules;
  /// What a record changes. It runs only after every check has passed.
  using Change = std::function<void(CustodyState&, const Place&)>;
  [[nodiscard]] VaultResult<Change> change_of(const evidence::JsonValue& body) const;

  std::set<std::uint64_t> acquired_commits_;
  std::set<std::uint64_t> registry_positions_;
  std::map<std::string, CaseRecord, std::less<>> cases_;
  std::vector<Hold> holds_;
  std::map<std::string, AccessMark, std::less<>> accesses_;
  /// By service and idempotency key: the access it stands for.
  std::map<std::pair<std::string, std::string>, std::string> keys_;
  struct Attempt {
    ReleaseMark release;
    /// Positions of every record about it, ascending.
    std::vector<std::uint64_t> records;
  };
  std::map<AttemptKey, Attempt> attempts_;
  std::map<std::uint64_t, evidence::UtcTime> open_releases_;
  std::map<std::string, ExportMark, std::less<>> exports_;
  std::map<std::string, Disposition, std::less<>> dispositions_;
  std::map<evidence::Sha256Digest, std::uint64_t> removed_ends_;
  std::map<std::string, std::vector<AttemptKey>, std::less<>> attempts_by_evidence_;
  std::map<evidence::Sha256Digest, std::vector<std::uint64_t>> records_by_object_;
  std::vector<EntryLocation> locations_;
};

}  // namespace agentforge::forensics
