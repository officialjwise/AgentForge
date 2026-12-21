#pragma once

#include <filesystem>
#include <memory>
#include <utility>
#include <vector>

#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence {

/// The system UTC clock (std::chrono::system_clock). Lives in this target, not in the integrity
/// library, which never reads a clock.
class SystemClock final : public Clock {
 public:
  [[nodiscard]] UtcTime now_utc() override;
};

/// Development anchor sink: writes each signed checkpoint and its receipt to a local directory.
///
/// NOT independent: whoever controls the evidence store usually controls this directory too, so
/// receipts say `independent: false` and policy v1 does not let them establish time unless the
/// caller allows non-independent anchors. Production anchors (a separate evidence account with
/// S3 Object Lock, optionally an RFC 3161 timestamp authority) are Phase 9B.
///
/// Files, named by the checkpoint hash's hex: <hex>.checkpoint.json (canonical signed checkpoint)
/// and <hex>.receipt.json (canonical receipt). Each is written to a temporary file opened with
/// O_CREAT | O_EXCL | O_NOFOLLOW and mode 0600, synchronized, renamed into place, and the
/// directory synchronized. Anchoring the same checkpoint again returns the stored receipt.
class LocalFileAnchorSink final : public AnchorSink {
 public:
  /// Opens (creating with mode 0700 if missing) an absolute directory that is not a symbolic
  /// link, is owned by the current user, grants no group or other permissions, and lies outside
  /// every forbidden root (for example the vault root). anchor_rejected otherwise, io_error for
  /// file system failures.
  [[nodiscard]] static Result<std::unique_ptr<LocalFileAnchorSink>> open(
      const std::filesystem::path& directory, Clock& clock,
      const std::vector<std::filesystem::path>& forbidden_roots);

  [[nodiscard]] Result<AnchorReceipt> anchor(const SignedCheckpoint& checkpoint) override;

  /// Reads an anchored checkpoint back. Missing files are io_error. A truncated, unparsable or
  /// altered file, or a receipt that does not match the checkpoint or its file name, is
  /// anchor_rejected: a partial write is reported, never trusted.
  [[nodiscard]] Result<std::pair<SignedCheckpoint, AnchorReceipt>> read(
      const Sha256Digest& checkpoint_hash) const;

  [[nodiscard]] const std::filesystem::path& directory() const noexcept { return directory_; }

 private:
  LocalFileAnchorSink(std::filesystem::path directory, Clock& clock)
      : directory_(std::move(directory)), clock_(clock) {}

  std::filesystem::path directory_;
  Clock& clock_;  // NOLINT(cppcoreguidelines-avoid-const-or-ref-data-members): injected, outlives
};

}  // namespace agentforge::evidence
