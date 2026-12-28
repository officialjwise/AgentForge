#pragma once

#include <memory>
#include <optional>
#include <string>
#include <utility>

#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/keystore.hpp"

namespace agentforge::forensics {

struct AnchoredCheckpoint {
  evidence::SignedCheckpoint checkpoint;
  evidence::Sha256Digest hash;

  /// The end of the ledger the checkpoint names.
  [[nodiscard]] evidence::ledger::LogHead head() const {
    return {.position = checkpoint.checkpoint.position,
            .entry_hash = checkpoint.checkpoint.head_hash};
  }
};

/// The development anchor of one evidence ledger: a directory outside the vault that holds every
/// signed checkpoint and its receipt (ADR-0040 section 8, ADR-0026).
///
/// NOT independent: whoever controls the vault usually controls this directory too, so receipts say
/// `independent: false`. It shows that a ledger lost its end or was rewritten only while the
/// directory itself was left alone.
///
/// Files are named by the position they cover, so the newest is found without reading the others
/// and one position never gets two checkpoints. Everything goes through the vault's file system:
/// the same flush as the ledger, and the same tests that stop it at every step.
class LedgerAnchor final : public evidence::AnchorSink {
 public:
  struct Options {
    /// The anchor directory of the vault. It exists.
    std::string directory;
    std::string tenant_id;
    std::string ledger_id;
    /// Only checkpoints signed with this key count. Outlives the anchor.
    const VaultKey* key = nullptr;
    evidence::Clock* clock = nullptr;
  };
  /// Creates the tenant's directory when it is missing.
  [[nodiscard]] static VaultResult<std::unique_ptr<LedgerAnchor>> open(VaultFileSystem& files,
                                                                       Options options);

  /// Stores the checkpoint and gives its receipt. Storing the same one again completes what an
  /// interrupted call left, or returns the receipt there is. anchor_rejected when the position has
  /// another checkpoint, or when a stored file is altered.
  [[nodiscard]] evidence::Result<evidence::AnchorReceipt> anchor(
      const evidence::SignedCheckpoint& checkpoint) override;
  /// The same with the vault's own error, which can say what evidence::Error has no code for:
  /// lock_timeout, when the time of a call ran out. That says nothing about the anchor.
  [[nodiscard]] VaultResult<evidence::AnchorReceipt> store(
      const evidence::SignedCheckpoint& checkpoint);
  /// What anchor() makes of an error of store().
  [[nodiscard]] static evidence::Error error_of_anchor(const VaultError& error);

  /// The checkpoint with the highest position, read again from the directory and checked: its form,
  /// its ledger, its name and its signature. anchor_invalid when any of them is wrong.
  [[nodiscard]] VaultResult<std::optional<AnchoredCheckpoint>> newest();

 private:
  LedgerAnchor(VaultFileSystem& files, Options options)
      : files_(&files),
        options_(std::move(options)),
        directory_(options_.directory + "/" + options_.tenant_id) {}

  [[nodiscard]] VaultResult<std::optional<std::string>> read_text(const std::string& name) const;

  VaultFileSystem* files_;
  Options options_;
  std::string directory_;
};

}  // namespace agentforge::forensics
