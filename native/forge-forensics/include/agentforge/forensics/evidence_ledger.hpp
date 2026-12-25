#pragma once

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/ledger_state.hpp"
#include "agentforge/forensics/segmented_log.hpp"

namespace agentforge::forensics {

/// An entry before it is written. The ledger adds the time and the salt.
struct LedgerDraft {
  std::string type;
  evidence::JsonValue members;
};

/// A tenant's evidence ledger on disk with its state. Not thread-safe. The caller holds the
/// tenant's lock for each refresh and append together.
class EvidenceLedger {
 public:
  [[nodiscard]] static VaultResult<std::unique_ptr<EvidenceLedger>> open(VaultFileSystem& files,
                                                                         LogOptions options,
                                                                         Sources sources);

  [[nodiscard]] const LedgerState& state() const noexcept { return state_; }
  [[nodiscard]] const SegmentedLog& log() const noexcept { return *log_; }
  [[nodiscard]] VaultResult<void> refresh();
  /// Makes everything read so far durable. A decision that rests on an entry another process wrote
  /// waits for this.
  [[nodiscard]] VaultResult<void> sync() { return log_->sync(); }

  /// Appends the entries in one write and makes them durable. They are checked against the state
  /// first, so an entry that contradicts the ledger is never written.
  [[nodiscard]] VaultResult<std::vector<StoredEntry>> append(const std::vector<LedgerDraft>& drafts,
                                                             const evidence::UtcTime& now);

 private:
  EvidenceLedger(Sources sources, std::string log_id)
      : sources_(sources), state_(std::move(log_id)) {}

  Sources sources_;
  LedgerState state_;
  std::unique_ptr<SegmentedLog> log_;
};

}  // namespace agentforge::forensics
