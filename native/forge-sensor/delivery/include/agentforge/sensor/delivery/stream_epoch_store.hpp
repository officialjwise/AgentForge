#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

namespace agentforge::sensor::delivery {

/// The store's file in the state directory, and the temporary name of an atomic write.
inline constexpr std::string_view kStreamEpochFileName = "stream-epoch";
inline constexpr std::string_view kStreamEpochTemporaryName = "stream-epoch.tmp";
/// Upper bound of the file; a valid one is far smaller.
inline constexpr std::uint64_t kMaxStreamEpochFileBytes = 256;

/// Durable record of the highest stream epoch the collector reserved (Phase 1D, threat S-8): a
/// stream epoch is never used twice, even across restarts, so a receiver never sees two streams
/// with the same (collector_id, boot_id, stream_epoch).
///
/// The pipeline reserves every epoch before it emits under it (PipelineOptions::
/// reserve_stream_epoch, at start(), at a restart and at a boot change), and the next run starts
/// above the highest reserved one. A reservation is written as a temporary file, synced, renamed
/// over the file and made durable with a directory sync: a crash leaves the old or the new value,
/// never a mixture, and the temporary file is removed at the next open.
///
/// Fails closed: an unreadable, corrupt, non-private or foreign file stops the collector instead
/// of guessing an epoch, and so does a missing file in a state directory that holds spool state
/// (the record was lost; an epoch could repeat). The operator then raises
/// pipeline.initial_stream_epoch above every epoch used before and clears the state directory.
/// The checksum detects corruption, not tampering: whoever can write the state directory can
/// rewrite the file. A state directory rolled back as a whole (a VM snapshot, a backup restore)
/// rolls the record back too; that residual risk is the evidence chain's to detect (Phase 2).
///
/// Thread-safe.
class StreamEpochStore {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// Opens the store in `directory` (created with mode 0700 when missing; the spool's state
  /// directory), which must be private to this user. Writes a record of epoch 0 (none reserved)
  /// when the directory holds no spool state yet. The file system must outlive the store.
  [[nodiscard]] static Result<std::unique_ptr<StreamEpochStore>> open(
      std::string directory, spool::SpoolFileSystem& file_system);

  StreamEpochStore(ConstructionKey key, std::string directory, spool::SpoolFileSystem& file_system,
                   std::uint64_t reserved);
  StreamEpochStore(const StreamEpochStore&) = delete;
  StreamEpochStore& operator=(const StreamEpochStore&) = delete;
  StreamEpochStore(StreamEpochStore&&) = delete;
  StreamEpochStore& operator=(StreamEpochStore&&) = delete;
  ~StreamEpochStore() = default;

  /// The highest epoch reserved so far; 0 when none (epochs start at 1).
  [[nodiscard]] std::uint64_t last_reserved() const;
  /// The epoch the next run starts at: one above the last reserved, or `configured_initial` when
  /// that is higher. Fails with invalid_argument when `configured_initial` is 0 and with
  /// sequence_exhausted when 2^64 - 1 was reserved: epochs never wrap.
  [[nodiscard]] Result<std::uint64_t> next_epoch(std::uint64_t configured_initial) const;
  /// Makes `epoch` durable as the highest reserved one. Fails with invalid_argument unless it is
  /// above the last reserved one (an epoch is never handed out twice), and with the file system's
  /// error when the write fails; the record in memory then stays as it was, so a retry of the same
  /// epoch is allowed.
  [[nodiscard]] Result<void> reserve(std::uint64_t epoch);
  /// reserve() in the form PipelineOptions::reserve_stream_epoch takes. The store must outlive
  /// every pipeline that holds the hook.
  [[nodiscard]] std::function<Result<void>(std::uint64_t)> reservation_hook();

 private:
  [[nodiscard]] Result<void> write(std::uint64_t epoch);

  std::string directory_;
  spool::SpoolFileSystem& file_system_;
  mutable std::mutex mutex_;
  std::uint64_t reserved_;
};

/// The file's text for `epoch`: a version line, the epoch in decimal and the SHA-256 of the two
/// lines before it, each line ending in a newline.
[[nodiscard]] Result<std::string> encode_stream_epoch(std::uint64_t epoch);
/// The epoch of a file's text; nullopt unless the text is exactly what encode_stream_epoch()
/// writes for some epoch.
[[nodiscard]] std::optional<std::uint64_t> decode_stream_epoch(std::string_view text);

}  // namespace agentforge::sensor::delivery
