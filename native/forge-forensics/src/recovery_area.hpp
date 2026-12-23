#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/segmented_log.hpp"

/// Where recovery keeps the damaged ends of logs (ADR-0040 section 6). Internal to the library.
namespace agentforge::forensics {

/// A damaged end in the recovery area. Everything but the size is in the name of its file, so a
/// recovery that was itself interrupted can still be recorded.
struct KeptEnd {
  evidence::ledger::LogKind log = evidence::ledger::LogKind::evidence;
  TailDamage::Kind damage = TailDamage::Kind::partial_line;
  /// The position the line would have had.
  std::uint64_t position = 0;
  evidence::Sha256Digest hash;
  std::uint64_t bytes = 0;
};

class RecoveryArea {
 public:
  RecoveryArea(VaultFileSystem& files, std::string directory)
      : files_(&files), directory_(std::move(directory)) {}

  /// Stores the damaged end durably and then takes it off the log. The caller holds the log's lock
  /// and has made sure that no later record rests on the end. The log object stays as it is: the
  /// caller opens the log again.
  [[nodiscard]] VaultResult<void> move_end(const SegmentedLog& log);

  struct Listing {
    std::vector<KeptEnd> ends;
    /// Files with another name, such as the temporary file of an interrupted recovery.
    std::vector<std::string> strays;
  };
  [[nodiscard]] VaultResult<Listing> list() const;

  /// The name of a kept end with this hash, the one with the lowest position first. nullopt: there
  /// is none.
  [[nodiscard]] VaultResult<std::optional<std::string>> find(
      const evidence::Sha256Digest& hash) const;
  /// Removes one file. Only an explicit, custody-recorded command does (disposition.hpp).
  [[nodiscard]] VaultResult<void> remove(const std::string& name) const;

 private:
  /// The file is there from an interrupted recovery: the same bytes, perhaps not flushed.
  [[nodiscard]] VaultResult<void> confirm(const std::string& name, ByteView bytes);

  VaultFileSystem* files_;
  std::string directory_;
};

}  // namespace agentforge::forensics
