#pragma once

// The development receiver's durable batch store (Phase 1D; transport spec section 8.1).
//
// Layout under the state directory (directories 0700, files 0600, owned by the process user):
//
//   <state>/collectors/c_<collector_id>/log-<10-digit segment number>.afrl
//   <state>/stream-state.json          (inspection only, written at close; never read back)
//
// Each segment starts with a 12-byte header: the magic "AFRCVLOG", the format version (uint16
// big-endian, 1) and a reserved uint16 (0). Then entries, each:
//
//   uint32 big-endian  payload length L (1 to 1,048,576)
//   L bytes            the BATCH payload exactly as received
//   32 bytes           SHA-256 of "agentforge.sensor.receiver.log-entry.v1", a zero byte, payload
//
// The log is the single source of truth: at open, every collector's segments are replayed in
// order through the stream tracker, so a crash between storing a batch and acknowledging it never
// counts the batch twice (its resend is a duplicate). An entry is appended and fsynced before its
// range is recorded and before the ACK; a new segment's header and directory entry are durable
// before its first entry. A run never appends to a segment of an earlier run. A torn final entry
// of a segment (a crash during the append; never acknowledged) is truncated away at open and
// counted; any other damage makes open fail rather than guess (an acknowledged batch must never
// disappear silently).
//
// Bounds: recovery holds one entry in memory at a time (at most 1 MiB plus 36 bytes) and copies
// in 1 MiB chunks when it truncates; the stream tracker is bounded by StreamTrackerOptions; each
// collector's log is limited to max_collector_bytes, beyond which a batch is rejected with the
// retryable reason storage_unavailable. Segments rotate at max_segment_bytes.

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "agentforge/sensor/transport/stream_tracker.hpp"

namespace agentforge::sensor::receiver {

inline constexpr std::string_view kLogMagic = "AFRCVLOG";
inline constexpr std::uint16_t kLogFormatVersion = 1;
inline constexpr std::size_t kLogHeaderBytes = 12;
/// Length field and checksum around each payload.
inline constexpr std::size_t kLogEntryOverheadBytes = 4 + 32;
/// The smallest segment and collector limits: one header and one entry of the largest payload.
inline constexpr std::uint64_t kMinLogSegmentBytes =
    kLogHeaderBytes + kLogEntryOverheadBytes + transport::kMaxFrameLength;

struct StoreOptions {
  /// The state directory; created (0700) when missing. Must be private to the process user.
  std::string directory;
  /// A segment is rotated before an entry would make it larger. At least kMinLogSegmentBytes.
  std::uint64_t max_segment_bytes{std::uint64_t{16} * 1024 * 1024};
  /// Log bytes per collector, all segments and runs together. At least kMinLogSegmentBytes.
  std::uint64_t max_collector_bytes{std::uint64_t{1} * 1024 * 1024 * 1024};
  transport::StreamTrackerOptions tracker;
  /// Optional, for read-only uses such as an export of the log (log_export.hpp): called by open()
  /// for every entry recovery replays, in log order (collectors in name order, segments in
  /// number order), with the decoded batch and the stream tracker's decision: accepted means the
  /// range was new to the store, duplicate that it was already held. Entries that make open() fail
  /// are not passed. Must not throw.
  std::function<void(const transport::BatchV1& batch, transport::AckStatus decision)>
      on_recovered_batch;
};

/// What open() found and repaired.
struct StoreRecovery {
  std::uint64_t collectors{0};
  std::uint64_t segments{0};
  /// Entries replayed (each a stored batch), duplicates and replay rejections included.
  std::uint64_t entries{0};
  /// Log bytes found, after repairs.
  std::uint64_t bytes{0};
  /// Incomplete final entries removed (a crash during an append; never acknowledged).
  std::uint64_t torn_entries_truncated{0};
  /// Segments removed because they held no entry: a header cut short by a crash at creation, or
  /// a header alone (the run stopped or failed before its first entry).
  std::uint64_t empty_segments_removed{0};
  /// Leftover temporary files of an interrupted atomic write, removed.
  std::uint64_t temporary_files_removed{0};
  /// Entries whose range was already held: a batch stored twice, which happens when an fsync
  /// reported failure although the data reached the disk, and the resend was stored again.
  std::uint64_t duplicate_entries{0};
  /// Entries the tracker refused at replay (stream or range bounds lower than when the entry was
  /// stored). Kept in the log; their ranges are not counted as held.
  std::uint64_t replay_rejected_entries{0};

  friend bool operator==(const StoreRecovery&, const StoreRecovery&) = default;
};

/// What this run did; read with BatchStore::stats().
struct StoreStats {
  std::uint64_t batches_stored{0};
  /// Log bytes written by this run: entries and segment headers.
  std::uint64_t bytes_written{0};
  std::uint64_t segments_created{0};
  /// Batches answered storage_unavailable because a write, fsync or creation failed.
  std::uint64_t storage_failures{0};
  /// Batches answered storage_unavailable because max_collector_bytes was reached.
  std::uint64_t capacity_rejections{0};

  friend bool operator==(const StoreStats&, const StoreStats&) = default;
};

struct StoreDecision {
  transport::AckStatus status{transport::AckStatus::accepted};
  /// Set exactly when status is rejected.
  std::optional<transport::AckReason> reason;
  /// The stream's highest contiguous sequence after this batch was handled.
  std::optional<std::uint64_t> highest_contiguous;
  /// Log bytes this call wrote (the entry, and a new segment's header); 0 unless accepted.
  std::uint64_t bytes_written{0};

  friend bool operator==(const StoreDecision&, const StoreDecision&) = default;
};

class BatchStore {
  struct Impl;
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// Opens or creates the store and recovers it (see the file comment). Fails with
  /// invalid_argument for bad options, invalid_state for a state directory that is not private or
  /// holds unexpected or damaged files, and io_error for file-system failures.
  [[nodiscard]] static Result<std::unique_ptr<BatchStore>> open(
      StoreOptions options, spool::SpoolFileSystem& file_system);

  BatchStore(ConstructionKey key, std::unique_ptr<Impl> impl) noexcept;
  BatchStore(const BatchStore&) = delete;
  BatchStore& operator=(const BatchStore&) = delete;
  BatchStore(BatchStore&&) = delete;
  BatchStore& operator=(BatchStore&&) = delete;
  ~BatchStore();

  /// Classifies the batch's range with the stream tracker. When nothing in it is held: appends
  /// `payload` (the BATCH payload exactly as received, which the caller decoded into `batch`) to
  /// the collector's log, fsyncs it, then records the range and answers accepted. A storage
  /// failure answers rejected storage_unavailable and records nothing. Thread-safe: calls are
  /// serialized, so a range is never stored twice by one run.
  [[nodiscard]] StoreDecision submit(const transport::BatchV1& batch, std::string_view payload);

  [[nodiscard]] std::optional<std::uint64_t> highest_contiguous(
      const transport::StreamIdentity& stream) const;
  /// Streams held under the same (collector_id, boot_id, stream_epoch) with another stream_nonce
  /// (StreamTracker::epoch_reuses; DC-SEN-034).
  [[nodiscard]] std::size_t epoch_reuses(const transport::StreamIdentity& stream) const;
  [[nodiscard]] const StoreRecovery& recovery() const noexcept;
  [[nodiscard]] StoreStats stats() const;
  /// The stream tracker's state (StreamTracker::to_json).
  [[nodiscard]] std::string stream_state_json() const;
  /// Writes stream_state_json() atomically to <state>/stream-state.json, for inspection only.
  [[nodiscard]] Result<void> write_stream_state();
  /// Closes the open segment files. A later submit starts a new segment.
  void close() noexcept;

 private:
  std::unique_ptr<Impl> impl_;
};

}  // namespace agentforge::sensor::receiver
