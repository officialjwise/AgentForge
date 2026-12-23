#pragma once

#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/custody_state.hpp"
#include "agentforge/forensics/tenant_store.hpp"

/// What an export of a case holds, and which log entries its excerpts show (ADR-0040 section 10A).
/// Internal to the library. The caller holds the tenant's lock from the selection to the release.
namespace agentforge::forensics {

/// The exported records of one batch.
struct ExportedBatch {
  const HeldBatch* batch = nullptr;
  /// Their places in the batch, ascending.
  std::vector<std::uint32_t> leaves;

  [[nodiscard]] bool whole() const { return leaves.size() == batch->record_count; }
};

/// The records of an export.
struct ExportedRecords {
  TenantStore* store = nullptr;
  const CaseRecord* of_case = nullptr;
  evidence::exports::ExportMode mode = evidence::exports::ExportMode::redacted;
  /// Every record in the scope of the case, or only those that were asked for.
  bool whole_case = true;
  /// In the order of their commits.
  std::vector<ExportedBatch> batches;
  /// Their identifiers, when only some were asked for.
  std::set<std::string, std::less<>> chosen;

  [[nodiscard]] const ExportedBatch* find(std::string_view batch_id) const;
  [[nodiscard]] std::uint64_t record_count() const;
  /// Do the bytes of this batch go into the bundle?
  [[nodiscard]] bool has_original(const ExportedBatch& exported) const {
    return mode == evidence::exports::ExportMode::full && exported.whole() &&
           !exported.batch->disposed();
  }
    /// May the bundle show the hash of the batch's bytes? The bytes of a signed batch hold random
  /// values. Those of an unsigned one do not: whoever has their hash could try what they said,
  /// unless the bundle says all of it anyway.
  [[nodiscard]] bool may_show_hash(const ExportedBatch& exported) const {
    return exported.batch->manifest_hash.has_value() ||
           (mode == evidence::exports::ExportMode::full && exported.whole());
  }
};

/// The records of the case, or those among them that `evidence_ids` names. nullopt: one of these is
/// not in the scope of the case.
[[nodiscard]] VaultResult<std::optional<ExportedRecords>> choose_records(
    TenantStore& store, const CaseRecord& of_case, evidence::exports::ExportMode mode,
    const std::vector<std::string>& evidence_ids);

/// Lines of a file of the bundle, as long as there is room for them.
class LineSink {
 public:
  /// `room` is shared by all files of a bundle and counts down.
  explicit LineSink(std::uint64_t& room) : room_(&room) {}
  /// false: the bundle would be too large. Nothing more is kept from then on.
  bool add(std::string_view line);
  [[nodiscard]] const std::string& text() const noexcept { return text_; }
  [[nodiscard]] std::string take() && { return std::move(text_); }

 private:
  std::uint64_t* room_;
  std::string text_;
};

struct LedgerExcerpts {
  evidence::exports::Excerpt evidence;
  evidence::exports::Excerpt custody;
};

/// Files of a bundle that come from the logs.
struct LedgerFiles {
  LineSink* evidence = nullptr;
  LineSink* custody = nullptr;
  LineSink* checkpoints = nullptr;
  LineSink* receipts = nullptr;
};

/// Writes both excerpts and every checkpoint of the evidence ledger up to the end of its excerpt.
/// The last checkpoint covers every entry about the exported records: the caller wrote one when
/// none did.
[[nodiscard]] VaultResult<LedgerExcerpts> write_excerpts(const ExportedRecords& records,
                                                         const LedgerFiles& files);

}  // namespace agentforge::forensics
