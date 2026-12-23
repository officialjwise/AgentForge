#pragma once

#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/format.hpp"

/// Durable, bounded, encrypted spool of the ForgeSensor collector (ADR-0023 decisions 6 to 9;
/// on-disk format in native/forge-sensor/spool/FORMAT.md).
///
/// The pipeline's consumer appends batches; the sender reads unacknowledged records and reports
/// acknowledgments. A record leaves the spool only after a durable acknowledgment (or a
/// quarantine). When the byte budget is reached, new batches are dropped and a loss marker is
/// persisted in their place; the caller is never blocked waiting for space.
///
/// Threads: one writer (append, flush) and one reader (read_pending, acknowledge, quarantine) may
/// run concurrently; usage() is safe from any thread. close() is called once, after both stopped.
namespace agentforge::sensor::spool {

enum class SyncMode : std::uint8_t {
  /// fsync after every appended batch before append returns (default). A record the sender can
  /// read is durable on the collector host.
  every_batch,
  /// fsync when `sync_interval` has passed since the last one, and on flush and close. Weaker: a
  /// crash can lose batches appended since the last fsync, and the sender can read and deliver a
  /// record that is not yet durable locally. Measured for DC-SEN-023; not the default.
  interval,
};

struct SpoolOptions {
  /// State directory; created with mode 0700 when missing.
  std::string directory;
  /// The collector ID, written into every segment header (1 to 128 printable ASCII characters).
  std::string collector_id;
  /// Upper bound of the bytes of all segment files together.
  std::uint64_t budget_bytes{std::uint64_t{64} * 1024 * 1024};
  /// Upper bound of one segment file.
  std::uint64_t segment_bytes{std::uint64_t{4} * 1024 * 1024};
  /// Upper bound of one record payload (a batch); larger batches are refused as invalid.
  std::size_t max_payload_bytes{std::size_t{1024} * 1024};
  SyncMode sync_mode{SyncMode::every_batch};
  std::chrono::milliseconds sync_interval{1000};
  /// False only in tests: records carry a SHA-256 checksum instead of AES-256-GCM.
  bool encryption{true};
  /// Upper bound of quarantine/: copies of unauthenticated records and whole quarantined segments,
  /// what earlier runs kept included. A record copy beyond it is skipped (counted); a segment
  /// beyond it makes open fail with capacity_exceeded and stays in place (P-2).
  std::uint64_t max_quarantine_bytes{std::uint64_t{1024} * 1024};
  /// DC-SEN-036: room kept free for the collector's final records (BatchInput::terminal), beyond
  /// the two loss-marker slots. Ordinary batches, markers that open an episode and loss-ledger
  /// replays leave it free; only terminal batches use it. 0 keeps no such room.
  std::uint64_t terminal_reserve_bytes{0};
};

/// A batch handed to the spool. The payload is opaque to the spool.
struct BatchInput {
  RecordId batch_id;
  BootId boot_id;
  std::uint64_t stream_epoch{0};
  /// The stream's nonce (RecordMeta::stream_nonce).
  std::array<std::uint8_t, kStreamNonceBytes> stream_nonce{};
  std::uint64_t first_sequence{0};
  std::uint64_t last_sequence{0};
  std::uint32_t event_count{0};
  std::uint64_t created_monotonic_ns{0};
  std::span<const std::uint8_t> payload;
  /// DC-SEN-036: one of the collector's final records (after the stop drain), which may use the
  /// terminal reserve.
  bool terminal{false};
};

/// Position of a record: segment ID, then record index. Positions only grow.
struct Position {
  std::uint32_t segment_id{0};
  std::uint64_t record_index{0};
  friend auto operator<=>(const Position&, const Position&) = default;
};

/// Where the reader is. A default cursor starts at the oldest unsettled record; resetting it
/// (after a reconnect) makes every record that is not durably acknowledged readable again.
struct SpoolCursor {
  std::optional<Position> after;
};

struct SpoolRecord {
  Position position;
  RecordMeta meta;
  Bytes payload;
};

enum class AppendOutcome : std::uint8_t {
  stored,
  /// Not stored: the budget is reached. A loss marker records it.
  dropped,
};

struct AppendResult {
  AppendOutcome outcome{AppendOutcome::stored};
  /// Loss-marker records written by this call (a closing marker before a stored batch, or the
  /// opening marker of a drop episode).
  std::uint32_t markers_written{0};
};

enum class AckOutcome : std::uint8_t {
  /// The record is now settled (durable) or noted (not durable).
  applied,
  /// Already settled; acknowledgments are idempotent.
  already_settled,
  /// No such record in the spool (for example trimmed before a restart).
  unknown_record,
};

/// What the spool found at open about the run before it (C2, DEC-1D-123; FORMAT.md "Run marker").
///   none         a new state directory: there was no previous run
///   closed       the previous run closed the spool cleanly
///   open         the previous run did not close it (a crash, a kill, or a close that found loss
///                still held in memory alone)
///   absent       an existing state directory without a run marker: written by a build without
///                one, or the marker was removed; whether the previous run closed is unknown
///   invalid      the run marker failed its checksum, has another key ID or an unknown layout
///   interrupted  a write of the run marker was cut short (its temporary file was left)
///   unreadable   the run marker could not be read
/// Only none and closed establish that nothing of the previous run is missing without a record.
enum class PreviousRun : std::uint8_t {
  none,
  closed,
  open,
  absent,
  invalid,
  interrupted,
  unreadable
};

inline constexpr std::array<std::string_view, 7> kPreviousRunNames{
    "none", "closed", "open", "absent", "invalid", "interrupted", "unreadable"};

struct SpoolUsage {
  std::uint64_t budget_bytes{0};
  std::uint64_t used_bytes{0};
  std::uint32_t segments{0};
  std::uint64_t pending_records{0};
  std::uint64_t pending_bytes{0};
  std::optional<std::uint64_t> oldest_pending_created_monotonic_ns;
  std::uint64_t appended_batches{0};
  std::uint64_t durable_acks{0};
  std::uint64_t non_durable_acks{0};
  /// Records that failed authentication or parsing at recovery; never returned for sending.
  std::uint64_t unauthenticated_records{0};
  /// Authentic second copies of a record found at recovery: a batch appended again after a failed
  /// write or fsync whose data reached the disk after all. Never sent twice; not an integrity
  /// failure.
  std::uint64_t duplicate_records{0};
  /// Whole segments whose header was unreadable, moved to quarantine/.
  std::uint64_t quarantined_segments{0};
  /// Records quarantined after a non-retryable rejection by the receiver.
  std::uint64_t rejected_records{0};
  /// Incomplete records at the end of a segment (a write cut short by a crash).
  std::uint64_t torn_records{0};
  /// Records whose index skipped ahead at recovery (an earlier record is missing).
  std::uint64_t record_index_gaps{0};
  std::uint64_t quarantine_bytes{0};
  /// Unauthenticated records not copied to quarantine/ because its bound was reached.
  std::uint64_t quarantine_copies_skipped{0};
  std::uint64_t dropped_batches{0};
  std::uint64_t dropped_events{0};
  std::uint64_t loss_markers_written{0};
  /// Loss markers that could not be written (no space or an I/O error); the loss is still counted
  /// in dropped_batches and dropped_events, and its range goes to the loss ledger (P-1).
  std::uint64_t loss_markers_unwritten{0};
  /// P-1: loss ranges held in the loss ledger, waiting for space to be written as markers.
  std::uint64_t loss_ledger_entries{0};
  /// Markers written from the loss ledger once space returned (also in loss_markers_written).
  std::uint64_t loss_ledger_markers_written{0};
  /// Unmarked loss ranges the ledger could not hold because it was full; their loss is counted
  /// only in dropped_batches and dropped_events and shows at the receiver as a sequence gap.
  std::uint64_t loss_ledger_overflow{0};
  /// Failed writes of the ledger file; the ledger in memory is kept and written again later.
  std::uint64_t loss_ledger_write_failures{0};
  /// True when the ledger file was invalid at open (checksum, key or layout): the ranges it held
  /// are not described, and show at the receiver only as sequence gaps.
  bool loss_ledger_reset{false};
  /// DC-SEN-036: the configured terminal reserve, and the terminal batches stored and dropped.
  std::uint64_t terminal_reserve_bytes{0};
  std::uint64_t terminal_batches_stored{0};
  std::uint64_t terminal_batches_dropped{0};
  /// True when the commit state was missing or invalid at open, so every record was unsettled.
  bool commit_state_reset{false};
  /// P-d (capacity methodology P-3, DC-SEN-026), cumulative since open. Every durable
  /// acknowledgment and every quarantine rewrites the whole commit state file, with two fsyncs
  /// (the file, then the directory). Writes that completed, and their bytes; writes that failed
  /// or were refused for too many out-of-order entries (the settlement then stays pending and is
  /// retried).
  std::uint64_t commit_state_writes{0};
  std::uint64_t commit_state_bytes_written{0};
  std::uint64_t commit_state_write_failures{0};
  /// Size in bytes of the last commit state written, or 0 before the first write.
  std::uint64_t commit_state_last_bytes{0};
  /// Out-of-order entries: records settled or quarantined beyond the contiguous settled pointer,
  /// which the commit state lists one by one. In the last write, and the most in any write.
  std::uint64_t commit_state_out_of_order{0};
  std::uint64_t commit_state_out_of_order_max{0};
  /// C2 (DEC-1D-123): the run marker's finding at open, and whether it leaves the previous run's
  /// end unknown: true for every finding but none and closed. It stays for the whole run. It means
  /// a possible loss of unknown extent without a record, never a count, and its absence is never
  /// a claim that nothing was lost.
  PreviousRun previous_run{PreviousRun::none};
  bool previous_run_unclean{false};
  /// C2: failed writes of the run marker at close (the marker then stays open, so the next open
  /// reports the run as unclean).
  std::uint64_t run_marker_write_failures{0};
  bool encryption{true};
};

class Spool {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// Opens or creates the spool in options.directory and recovers its state. The file system must
  /// outlive the spool. Fails when the directory or the key file has permissions broader than the
  /// owner or another owner, when the segment counter is missing while a key exists (a nonce could
  /// repeat), or when a file was written by a newer major format.
  [[nodiscard]] static Result<std::unique_ptr<Spool>> open(SpoolOptions options,
                                                           SpoolFileSystem& file_system);

  Spool(ConstructionKey key, SpoolOptions options, SpoolFileSystem& file_system);
  Spool(const Spool&) = delete;
  Spool& operator=(const Spool&) = delete;
  Spool(Spool&&) = delete;
  Spool& operator=(Spool&&) = delete;
  ~Spool();

  /// Stores the batch, or drops it with a loss marker when the budget is reached. An error means
  /// an I/O or crypto failure: the batch is not stored and the active segment is abandoned.
  [[nodiscard]] Result<AppendResult> append(const BatchInput& batch);
  /// Up to max_records unsettled records after the cursor, oldest first; advances the cursor.
  [[nodiscard]] Result<std::vector<SpoolRecord>> read_pending(SpoolCursor& cursor,
                                                              std::size_t max_records);
  /// A durable acknowledgment settles the record, persists the commit state and trims segments
  /// whose records are all settled. A non-durable one changes nothing on disk.
  [[nodiscard]] Result<AckOutcome> acknowledge(const RecordId& id, bool durable);
  /// Settles a record the receiver rejected for good; it is never sent again.
  [[nodiscard]] Result<AckOutcome> quarantine(const RecordId& id);
  /// Writes a pending closing loss marker and makes everything appended durable.
  [[nodiscard]] Result<void> flush();
  /// flush(), then closes the active segment. Further calls fail.
  [[nodiscard]] Result<void> close();
  [[nodiscard]] SpoolUsage usage() const;

 private:
  enum class EntryState : std::uint8_t {
    pending,
    settled,
    quarantined,
    unauthenticated,
    duplicate
  };
  struct Entry {
    Position position;
    RecordId id;
    RecordKind kind{RecordKind::batch};
    EntryState state{EntryState::pending};
    std::uint64_t offset{0};
    std::uint64_t length{0};
    std::uint64_t created_monotonic_ns{0};
  };
  struct SegmentInfo {
    std::string path;
    Bytes header_bytes;
    SegmentHeader header;
    std::uint64_t size{0};
  };
  struct DropEpisode {
    bool open{false};
    /// Drops after the opening marker, not yet persisted.
    std::uint32_t pending_batches{0};
    std::uint32_t pending_events{0};
    std::uint64_t first_sequence{0};
    std::uint64_t last_sequence{0};
    BootId boot_id;
    std::uint64_t stream_epoch{0};
    std::array<std::uint8_t, kStreamNonceBytes> stream_nonce{};
    std::uint64_t created_monotonic_ns{0};
  };
  /// A loss range no marker recorded yet (P-1), kept in the loss ledger file.
  struct LedgerEntry {
    BootId boot_id;
    std::uint64_t stream_epoch{0};
    std::array<std::uint8_t, kStreamNonceBytes> stream_nonce{};
    std::uint64_t first_sequence{0};
    std::uint64_t last_sequence{0};
    std::uint32_t batches{0};
    std::uint32_t events{0};
    std::uint64_t created_monotonic_ns{0};
  };
  class ActiveSegment;

  [[nodiscard]] Result<void> recover();
  [[nodiscard]] Result<void> load_key_and_counter();
  [[nodiscard]] Result<void> scan_segment(std::uint32_t segment_id, const std::string& name);
  void scan_records(const std::string& name, const SegmentInfo& segment,
                    std::span<const std::uint8_t> bytes);
  [[nodiscard]] Result<void> quarantine_segment(const std::string& name, std::uint64_t size);
  [[nodiscard]] Result<void> count_quarantine();
  [[nodiscard]] Result<AppendResult> drop(const BatchInput& batch);
  void quarantine_copy(const std::string& name, std::span<const std::uint8_t> bytes);
  [[nodiscard]] Result<void> load_commit_state();
  [[nodiscard]] Result<void> persist_commit_state();
  [[nodiscard]] Result<void> persist_counter(std::uint32_t next_segment_id);
  [[nodiscard]] Result<void> write_atomically(const std::string& name,
                                              std::span<const std::uint8_t> bytes);
  [[nodiscard]] Result<void> trim();
  [[nodiscard]] Result<void> rotate(std::uint64_t stream_epoch);
  [[nodiscard]] Result<void> write_record(const RecordMeta& meta,
                                          std::span<const std::uint8_t> payload);
  /// A loss marker of the stream of `stream` (its boot ID, epoch and nonce).
  [[nodiscard]] Result<void> write_marker(const RecordMeta& stream, std::uint64_t first,
                                          std::uint64_t last, std::uint32_t batches,
                                          std::uint32_t events, std::uint64_t created);
  /// The episode's stream as the metadata write_marker() takes.
  [[nodiscard]] static RecordMeta stream_of(const DropEpisode& episode);
  [[nodiscard]] Result<std::uint32_t> close_episode();
  [[nodiscard]] Result<void> load_ledger();
  // C2: begin_run reads the previous run's marker into usage_ (it fails for a newer major format)
  // and marks this run open, failing if it cannot; persist_run_marker writes `state` atomically.
  [[nodiscard]] Result<void> begin_run(bool store_existed, bool interrupted_write);
  [[nodiscard]] Result<void> read_previous_run(bool store_existed, bool interrupted_write);
  [[nodiscard]] Result<void> persist_run_marker(std::uint8_t state);
  /// Writes the ledger file: the closed entries, and the open episode's unmarked range when
  /// with_pending is set. A failure is counted and retried later, never returned.
  void persist_ledger(bool with_pending);
  /// persist_ledger, retried once at once when it fails (C1, DEC-1D-123): for the writes after
  /// which the ledger is the only record of a range, so that one transient fault does not leave the
  /// range in memory alone until the next append or flush. Each failed attempt is counted.
  void persist_ledger_retrying(bool with_pending);
  /// Moves the open episode's unmarked range into the ledger; false when the ledger is full.
  bool record_unmarked(const DropEpisode& episode);
  /// Writes ledger entries as markers while the two reserved marker slots stay free.
  std::uint32_t replay_ledger();
  void note_ledger_size();
  [[nodiscard]] Result<void> sync_active();
  void abandon_active();
  [[nodiscard]] std::uint64_t marker_slot_bytes() const noexcept;
  [[nodiscard]] bool fits(std::uint64_t bytes, std::uint64_t keep_free) const;
  [[nodiscard]] Result<AckOutcome> settle(const RecordId& id, EntryState state);
  [[nodiscard]] std::string path_of(const std::string& name) const;

  SpoolOptions options_;
  SpoolFileSystem& file_system_;
  std::unique_ptr<SpoolKey> key_;
  std::array<std::uint8_t, kKeyIdBytes> key_id_{};
  bool closed_{false};

  // Writer side (append, flush, close). Lock order: writer_mutex_ or commit_mutex_, then
  // state_mutex_; never the other way round.
  std::mutex writer_mutex_;
  std::unique_ptr<ActiveSegment> active_;
  std::uint32_t next_segment_id_{1};
  DropEpisode episode_;
  std::chrono::steady_clock::time_point last_sync_;
  // Loss ledger (writer side): closed entries, whether the file also holds the open episode's
  // range, whether the file is behind memory, and when it was last written.
  std::vector<LedgerEntry> ledger_;
  bool ledger_holds_pending_{false};
  bool ledger_dirty_{false};
  std::optional<std::chrono::steady_clock::time_point> last_ledger_write_;

  // Reader side (acknowledge, quarantine, trim, commit state).
  std::mutex commit_mutex_;

  // Shared state.
  mutable std::mutex state_mutex_;
  std::deque<Entry> entries_;
  std::map<RecordId, Position> index_;
  std::map<std::uint32_t, SegmentInfo> segments_;
  std::optional<std::uint32_t> active_segment_id_;
  std::optional<Position> settled_through_;
  SpoolUsage usage_;
};

}  // namespace agentforge::sensor::spool
