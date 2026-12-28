#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/keystore.hpp"

/// One chained log of the vault on disk: numbered segments of JSON Lines (ADR-0040 section 3). The
/// evidence ledger, the custody ledger, the rejection log and the registry log are all this.
///
/// Reading verifies every entry against the one before it, and in a signed log every signature.
/// Writing only appends. A damaged end is reported and never repaired here: what it means depends
/// on the other logs, which start-up recovery knows.
namespace agentforge::forensics {

using evidence::ledger::LogEntry;
using evidence::ledger::LogHead;
using evidence::ledger::LogKind;

struct LogOptions {
  LogKind kind = LogKind::evidence;
  /// evidence::ledger::log_id() of the log.
  std::string log_id;
  std::string directory;
  /// "segment-" or "registry-". Files are named <prefix><six digits or more>.jsonl.
  std::string file_prefix = "segment-";
  /// A segment that has reached this size is sealed before the next append.
  std::uint64_t segment_bytes = 0;
  /// The key of a signed log (custody and registry): it signs new entries, and every entry read
  /// must carry its signature. Null for the other logs. Outlives the log.
  const VaultKey* key = nullptr;
  /// Keep a hash of every line that was verified or written, and hold each line that is read again
  /// against it. For a program that keeps the log open for a long time. About 40 bytes an entry.
  bool remember_lines = false;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Ends of this log that something durable outside it names: an anchored checkpoint, or another
  /// log. open() refuses a log that does not contain them.
  std::vector<LogHead> known_heads{};
  // NOLINTEND(readability-redundant-member-init)
};

/// Where an entry's line is.
struct EntryLocation {
  std::uint64_t segment = 0;
  std::uint64_t offset = 0;
  /// Without the newline.
  std::uint64_t length = 0;

  friend bool operator==(const EntryLocation&, const EntryLocation&) = default;
};

struct StoredEntry {
  LogEntry entry;
  EntryLocation location;
};

/// The end of the newest segment does not hold a whole, valid entry.
struct TailDamage {
  enum class Kind : std::uint8_t {
    /// Bytes without a newline at the end, whatever they hold.
    partial_line,
    /// A complete last line that is not an entry or whose own hashes do not match.
    invalid_line,
  };
  Kind kind = Kind::partial_line;
  std::uint64_t segment = 0;
  /// The segment is valid up to here.
  std::uint64_t offset = 0;
  std::uint64_t bytes = 0;
};
[[nodiscard]] std::string_view to_string(TailDamage::Kind kind) noexcept;

/// Called for every entry in order. An error ends the reading and is returned.
using EntryVisitor = std::function<VaultResult<void>(const StoredEntry&)>;

/// Not thread-safe. One process at a time may append: the caller holds the log's lock for each
/// refresh, append and sync together.
class SegmentedLog {
 public:
  /// Reads and verifies the whole log, passing each entry to `visitor`. An empty directory is an
  /// empty log. log_corrupt for anything that no interrupted append explains, log_truncated when a
  /// known head lies behind the end; a damaged end is not an error here, it is tail_damage().
  [[nodiscard]] static VaultResult<std::unique_ptr<SegmentedLog>> open(VaultFileSystem& files,
                                                                       LogOptions options,
                                                                       const EntryVisitor& visitor);

  [[nodiscard]] const LogOptions& options() const noexcept { return options_; }
  /// The last entry read or appended.
  [[nodiscard]] const LogHead& head() const noexcept { return head_; }
  /// The last entry that a successful sync() of this object covers. An entry that was only read may
  /// come from a process that died before its flush, so reading alone never makes it durable.
  [[nodiscard]] const LogHead& synced_head() const noexcept { return synced_head_; }
  [[nodiscard]] const std::optional<TailDamage>& tail_damage() const noexcept { return damage_; }
  /// Bytes of all segments.
  [[nodiscard]] std::uint64_t stored_bytes() const noexcept { return sealed_bytes_ + size_; }

  /// Reads what another process appended since. log_changed when the log became shorter.
  [[nodiscard]] VaultResult<void> refresh(const EntryVisitor& visitor);

  /// Appends one entry per body, in one write. The entries are not durable before sync(). After a
  /// failure nothing can be appended any more (writer_stopped): the log is opened again through
  /// recovery. log_tail_damaged while the end is damaged.
  [[nodiscard]] VaultResult<std::vector<StoredEntry>> append(
      std::vector<evidence::JsonValue> bodies);
  /// Makes every entry up to head() durable, also the ones another process wrote.
  [[nodiscard]] VaultResult<void> sync();

  /// Reads one entry again and checks it against its own hashes. With remember_lines it must also
  /// be the very line that was verified at that place: log_changed when it is not, and
  /// found_changed() is true from then on.
  [[nodiscard]] VaultResult<LogEntry> read(const EntryLocation& location) const;
  /// The same for a run of entries. Both ends lie in one segment, as the entries of one append do.
  [[nodiscard]] VaultResult<std::vector<LogEntry>> read_run(const EntryLocation& first,
                                                            const EntryLocation& last) const;
  /// Reads the entry at a position again, as read() does. Only with remember_lines: without it, or
  /// when the log has no such entry, invalid_argument.
  [[nodiscard]] VaultResult<LogEntry> read_at(std::uint64_t position) const;

  /// A line that was read again was not the one that was verified. It stays true: whoever keeps the
  /// log open asks this after the reads, because the error itself may have become a refusal.
  [[nodiscard]] bool found_changed() const noexcept { return found_changed_; }
  /// How many lines are remembered.
  [[nodiscard]] std::size_t remembered_lines() const noexcept { return lines_.size(); }
  [[nodiscard]] std::string segment_path(std::uint64_t segment) const;

 private:
  /// A verified line: where it begins in its segment, and the hash of its bytes.
  struct Line {
    std::uint64_t offset = 0;
    evidence::Sha256Digest hash;
  };
  SegmentedLog(VaultFileSystem& files, LogOptions options, LogHead head)
      : files_(&files), options_(std::move(options)), head_(head), synced_head_(head) {}

  [[nodiscard]] VaultResult<void> check_segment_names() const;
  [[nodiscard]] VaultResult<void> read_new_entries(const EntryVisitor& visitor);
  [[nodiscard]] VaultResult<void> read_segment(std::uint64_t file_size, bool last_and_open,
                                               const EntryVisitor& visitor);
  /// nullopt when the line is not an entry in itself, which an interrupted write can cause.
  [[nodiscard]] VaultResult<std::optional<StoredEntry>> check_line(std::string_view line,
                                                                   std::uint64_t offset) const;
  [[nodiscard]] VaultResult<void> accept_line(std::string_view line, bool ends_open_segment,
                                              const EntryVisitor& visitor);
  [[nodiscard]] VaultResult<void> prepare_segment();
  [[nodiscard]] VaultResult<void> open_segment();
  [[nodiscard]] VaultResult<void> flush();
  [[nodiscard]] VaultResult<LogEntry> decode_again(std::string_view line,
                                                   const EntryLocation& location) const;
  /// Remembers a line at the end of what is remembered. Lines come in the order of the log.
  [[nodiscard]] VaultResult<void> remember(std::string_view line, std::uint64_t segment,
                                           std::uint64_t offset);
  [[nodiscard]] VaultResult<void> check_remembered(std::string_view line,
                                                   const EntryLocation& location) const;
  [[nodiscard]] VaultResult<LogEntry> build_entry(const LogHead& head,
                                                  evidence::JsonValue body) const;

  VaultFileSystem* files_;
  LogOptions options_;
  LogHead head_;
  LogHead synced_head_;
  /// The segment being read or written; 0 before the first one exists.
  std::uint64_t segment_ = 0;
  /// Verified bytes of that segment.
  std::uint64_t size_ = 0;
  bool sealed_ = false;
  /// The directory entry of that segment is known to be durable.
  bool directory_synced_ = false;
  std::uint64_t sealed_bytes_ = 0;
  std::unique_ptr<AppendFile> file_;
  std::optional<TailDamage> damage_;
  bool stopped_ = false;
  std::vector<Line> lines_;
  /// Index in lines_ of the first line of each segment.
  std::vector<std::size_t> first_lines_;
  mutable bool found_changed_ = false;
};

}  // namespace agentforge::forensics
