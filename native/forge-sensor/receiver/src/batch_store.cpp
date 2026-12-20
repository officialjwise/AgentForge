#include "agentforge/sensor/receiver/batch_store.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <openssl/evp.h>

#include "files.hpp"
#include "strict_reader.hpp"

namespace agentforge::sensor::receiver {
namespace {

using spool::Bytes;
using spool::SpoolFileSystem;
using spool::WritableFile;

constexpr std::string_view kCollectorsDirectory = "collectors";
constexpr std::string_view kCollectorPrefix = "c_";
constexpr std::string_view kSegmentPrefix = "log-";
constexpr std::string_view kSegmentSuffix = ".afrl";
constexpr std::size_t kSegmentDigits = 10;
constexpr std::string_view kStreamStateFile = "stream-state.json";
constexpr std::string_view kEntryLabel = "agentforge.sensor.receiver.log-entry.v1";
constexpr std::size_t kLengthBytes = 4;
constexpr std::size_t kChecksumBytes = 32;
constexpr std::uint64_t kCopyChunkBytes = std::uint64_t{1} << 20U;

using Checksum = std::array<std::uint8_t, kChecksumBytes>;
using DigestContext = std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)>;

Error invalid_state(std::string message) {
  return Error{ErrorCode::invalid_state, std::move(message)};
}

// SHA-256 of the entry label, a zero byte and the payload.
std::optional<Checksum> entry_checksum(std::span<const std::uint8_t> payload) {
  const DigestContext context(EVP_MD_CTX_new(), &EVP_MD_CTX_free);
  if (!context || EVP_DigestInit_ex2(context.get(), EVP_sha256(), nullptr) != 1) {
    return std::nullopt;
  }
  constexpr std::array<std::uint8_t, 1> kSeparator{0};
  if (EVP_DigestUpdate(context.get(), kEntryLabel.data(), kEntryLabel.size()) != 1 ||
      EVP_DigestUpdate(context.get(), kSeparator.data(), kSeparator.size()) != 1 ||
      EVP_DigestUpdate(context.get(), payload.data(), payload.size()) != 1) {
    return std::nullopt;
  }
  Checksum digest{};
  unsigned int length = 0;
  if (EVP_DigestFinal_ex(context.get(), digest.data(), &length) != 1 || length != kChecksumBytes) {
    return std::nullopt;
  }
  return digest;
}

std::uint32_t load_be32(std::span<const std::uint8_t> bytes) noexcept {
  std::uint32_t value = 0;
  for (const std::uint8_t byte : bytes.first(kLengthBytes)) {
    value = (value << 8U) | byte;
  }
  return value;
}

Bytes segment_header() {
  Bytes header(kLogMagic.begin(), kLogMagic.end());
  header.push_back(static_cast<std::uint8_t>(kLogFormatVersion >> 8U));
  header.push_back(static_cast<std::uint8_t>(kLogFormatVersion & 0xFFU));
  header.push_back(0);
  header.push_back(0);
  return header;
}

std::optional<Bytes> encode_entry(std::string_view payload) {
  const auto checksum = entry_checksum(detail::bytes_of(payload));
  if (!checksum.has_value()) {
    return std::nullopt;
  }
  const auto length = static_cast<std::uint32_t>(payload.size());
  Bytes entry;
  entry.reserve(kLogEntryOverheadBytes + payload.size());
  for (const unsigned shift : {24U, 16U, 8U, 0U}) {
    entry.push_back(static_cast<std::uint8_t>((length >> shift) & 0xFFU));
  }
  const auto bytes = detail::bytes_of(payload);
  entry.insert(entry.end(), bytes.begin(), bytes.end());
  entry.insert(entry.end(), checksum->begin(), checksum->end());
  return entry;
}

std::string segment_name(std::uint32_t number) {
  const std::string digits = std::to_string(number);
  return std::string(kSegmentPrefix) + std::string(kSegmentDigits - digits.size(), '0') + digits +
         std::string(kSegmentSuffix);
}

std::optional<std::uint32_t> segment_number(std::string_view name) noexcept {
  if (name.size() != kSegmentPrefix.size() + kSegmentDigits + kSegmentSuffix.size() ||
      !name.starts_with(kSegmentPrefix) || !name.ends_with(kSegmentSuffix)) {
    return std::nullopt;
  }
  std::string_view digits = name;
  digits.remove_prefix(kSegmentPrefix.size());
  digits.remove_suffix(kSegmentSuffix.size());
  std::uint64_t value = 0;
  for (const char digit : digits) {
    if (digit < '0' || digit > '9') {
      return std::nullopt;
    }
    value = value * 10U + static_cast<std::uint64_t>(digit - '0');
  }
  if (value == 0 || value > std::numeric_limits<std::uint32_t>::max()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(value);
}

std::string normalized_directory(std::string directory) {
  while (directory.size() > 1 && directory.back() == '/') {
    directory.pop_back();
  }
  return directory;
}

Result<void> validate(const StoreOptions& options) {
  const auto bad = [](std::string message) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, std::move(message)});
  };
  if (options.directory.empty()) {
    return bad("the state directory is empty");
  }
  if (options.max_segment_bytes < kMinLogSegmentBytes) {
    return bad("max_segment_bytes is below one header and one largest entry");
  }
  if (options.max_collector_bytes < kMinLogSegmentBytes) {
    return bad("max_collector_bytes is below one header and one largest entry");
  }
  return Result<void>::success();
}

struct ActiveSegment {
  std::unique_ptr<WritableFile> file;
  std::string path;
  std::uint64_t bytes{0};
};

struct CollectorLog {
  std::string directory;
  bool directory_ready{false};
  /// The next segment number; 0 once every 32-bit number was used.
  std::uint32_t next_segment{1};
  /// Bytes of all this collector's segments.
  std::uint64_t bytes{0};
  std::optional<ActiveSegment> active;
};

// What one segment's scan found.
struct SegmentScan {
  std::uint64_t valid_bytes{0};
  std::uint64_t entries{0};
  bool torn{false};
};

}  // namespace

struct BatchStore::Impl {
  Impl(StoreOptions store_options, SpoolFileSystem& files, transport::StreamTracker stream_tracker)
      : options(std::move(store_options)),
        file_system(files),
        tracker(std::move(stream_tracker)),
        collectors_path(detail::join(options.directory, kCollectorsDirectory)) {}

  // ----- recovery -----
  [[nodiscard]] Result<void> recover();
  [[nodiscard]] Result<void> remove_root_leftovers();
  [[nodiscard]] Result<void> recover_collector(const std::string& name);
  [[nodiscard]] Result<void> recover_segment(CollectorLog& log, const std::string& collector_id,
                                             const std::string& path);
  [[nodiscard]] Result<SegmentScan> scan_segment(const std::string& collector_id,
                                                 const std::string& path, std::uint64_t size);
  [[nodiscard]] Result<void> require_zero_tail(const std::string& path, std::uint64_t offset,
                                               std::uint64_t size);
  [[nodiscard]] Result<void> check_entry(const std::string& collector_id, const std::string& path,
                                         std::uint64_t offset, std::uint32_t length);
  [[nodiscard]] Result<void> replay(const std::string& collector_id,
                                    std::span<const std::uint8_t> payload, const std::string& path,
                                    std::uint64_t offset);
  [[nodiscard]] Result<void> truncate_segment(const std::string& path, std::uint64_t keep);

  // ----- writing -----
  [[nodiscard]] Result<std::uint64_t> append(const std::string& collector_id,
                                             std::string_view payload);
  [[nodiscard]] Result<void> start_segment(CollectorLog& log);
  void account_failed_file(CollectorLog& log, const std::string& path, std::uint64_t known_bytes);
  void abandon(CollectorLog& log);
  [[nodiscard]] CollectorLog& log_of(const std::string& collector_id);
  void close_all() noexcept;

  StoreOptions options;
  SpoolFileSystem& file_system;
  mutable std::mutex mutex;
  transport::StreamTracker tracker;
  std::string collectors_path;
  StoreRecovery recovery;
  StoreStats stats;
  std::map<std::string, CollectorLog, std::less<>> collectors;
};

// ----- recovery -----

Result<void> BatchStore::Impl::recover() {
  if (auto made = file_system.create_private_directory(options.directory); !made) {
    return made;
  }
  auto root = file_system.status(options.directory);
  if (!root) {
    return Result<void>::failure(std::move(root).error());
  }
  if (auto checked = detail::check_private(root.value(), options.directory, true); !checked) {
    return checked;
  }
  if (auto removed = remove_root_leftovers(); !removed) {
    return removed;
  }
  if (auto made = file_system.create_private_directory(collectors_path); !made) {
    return made;
  }
  auto collectors_status = file_system.status(collectors_path);
  if (!collectors_status) {
    return Result<void>::failure(std::move(collectors_status).error());
  }
  if (auto checked = detail::check_private(collectors_status.value(), collectors_path, true);
      !checked) {
    return checked;
  }
  auto names = file_system.list(collectors_path);
  if (!names) {
    return Result<void>::failure(std::move(names).error());
  }
  std::sort(names.value().begin(), names.value().end());
  for (const auto& name : names.value()) {
    if (auto recovered = recover_collector(name); !recovered) {
      return recovered;
    }
  }
  return Result<void>::success();
}

// The root may hold other files (an operator's notes, a summary); only the receiver's own
// temporary file is removed.
Result<void> BatchStore::Impl::remove_root_leftovers() {
  auto names = file_system.list(options.directory);
  if (!names) {
    return Result<void>::failure(std::move(names).error());
  }
  const std::string temporary =
      std::string(kStreamStateFile) + std::string(detail::kTemporarySuffix);
  for (const auto& name : names.value()) {
    if (name == temporary) {
      if (auto removed = file_system.remove(detail::join(options.directory, name)); !removed) {
        return removed;
      }
      ++recovery.temporary_files_removed;
      return file_system.sync_directory(options.directory);
    }
  }
  return Result<void>::success();
}

Result<void> BatchStore::Impl::recover_collector(const std::string& name) {
  const std::string path = detail::join(collectors_path, name);
  const auto collector_id =
      std::string_view(name).substr(std::min(name.size(), kCollectorPrefix.size()));
  if (!name.starts_with(kCollectorPrefix) || !transport::detail::valid_identifier(collector_id)) {
    return Result<void>::failure(invalid_state("unexpected entry '" + path + "' in the store"));
  }
  auto status = file_system.status(path);
  if (!status) {
    return Result<void>::failure(std::move(status).error());
  }
  if (auto checked = detail::check_private(status.value(), path, true); !checked) {
    return checked;
  }
  auto names = file_system.list(path);
  if (!names) {
    return Result<void>::failure(std::move(names).error());
  }
  std::map<std::uint32_t, std::string> segments;
  bool removed_any = false;
  for (const auto& entry : names.value()) {
    if (entry.ends_with(detail::kTemporarySuffix)) {
      // Left by a truncation that a crash interrupted; the segment itself is intact.
      if (auto removed = file_system.remove(detail::join(path, entry)); !removed) {
        return removed;
      }
      ++recovery.temporary_files_removed;
      removed_any = true;
    } else if (const auto number = segment_number(entry)) {
      segments.emplace(*number, entry);
    } else {
      return Result<void>::failure(
          invalid_state("unexpected file '" + detail::join(path, entry) + "' in the store"));
    }
  }
  CollectorLog log;
  log.directory = path;
  log.directory_ready = true;
  const std::string id(collector_id);
  for (const auto& [number, segment] : segments) {
    if (auto recovered = recover_segment(log, id, detail::join(path, segment)); !recovered) {
      return recovered;
    }
    log.next_segment = number == std::numeric_limits<std::uint32_t>::max() ? 0 : number + 1;
  }
  if (removed_any) {
    if (auto synced = file_system.sync_directory(path); !synced) {
      return synced;
    }
  }
  ++recovery.collectors;
  collectors.emplace(id, std::move(log));
  return Result<void>::success();
}

Result<void> BatchStore::Impl::recover_segment(CollectorLog& log, const std::string& collector_id,
                                               const std::string& path) {
  auto status = file_system.status(path);
  if (!status) {
    return Result<void>::failure(std::move(status).error());
  }
  if (auto checked = detail::check_private(status.value(), path, false); !checked) {
    return checked;
  }
  const std::uint64_t size = status.value().size;
  auto scanned = scan_segment(collector_id, path, size);
  if (!scanned) {
    return Result<void>::failure(std::move(scanned).error());
  }
  const SegmentScan& scan = scanned.value();
  if (scan.torn) {
    ++recovery.torn_entries_truncated;
  }
  if (scan.entries == 0) {
    // A header cut short at creation, or a header alone: the segment never held an entry.
    if (auto removed = file_system.remove(path); !removed) {
      return removed;
    }
    ++recovery.empty_segments_removed;
    return file_system.sync_directory(log.directory);
  }
  if (scan.torn) {
    if (auto truncated = truncate_segment(path, scan.valid_bytes); !truncated) {
      return truncated;
    }
  }
  ++recovery.segments;
  recovery.bytes += scan.valid_bytes;
  log.bytes += scan.valid_bytes;
  return Result<void>::success();
}

Result<SegmentScan> BatchStore::Impl::scan_segment(const std::string& collector_id,
                                                   const std::string& path, std::uint64_t size) {
  using Scanned = Result<SegmentScan>;
  const Bytes expected = segment_header();
  const std::uint64_t header_read = std::min<std::uint64_t>(size, kLogHeaderBytes);
  auto header = file_system.read_range(path, 0, header_read);
  if (!header) {
    return Scanned::failure(std::move(header).error());
  }
  if (!std::equal(header.value().begin(), header.value().end(), expected.begin())) {
    return Scanned::failure(invalid_state("segment '" + path +
                                          "' has another magic or format version; it is left "
                                          "untouched"));
  }
  SegmentScan scan;
  if (size < kLogHeaderBytes) {
    scan.torn = false;  // a header cut short; the caller removes the segment
    return Scanned::success(scan);
  }
  std::uint64_t offset = kLogHeaderBytes;
  while (offset < size) {
    const std::uint64_t remaining = size - offset;
    if (remaining < kLengthBytes) {
      scan.torn = true;
      break;
    }
    auto length_field = file_system.read_range(path, offset, kLengthBytes);
    if (!length_field) {
      return Scanned::failure(std::move(length_field).error());
    }
    const std::uint32_t length = load_be32(length_field.value());
    if (length == 0 || length > transport::kMaxFrameLength) {
      if (auto zero = require_zero_tail(path, offset, size); !zero) {
        return Scanned::failure(std::move(zero).error());
      }
      scan.torn = true;
      break;
    }
    const std::uint64_t entry_bytes = kLogEntryOverheadBytes + length;
    if (remaining < entry_bytes) {
      scan.torn = true;
      break;
    }
    if (auto checked = check_entry(collector_id, path, offset, length); !checked) {
      return Scanned::failure(std::move(checked).error());
    }
    ++scan.entries;
    offset += entry_bytes;
  }
  scan.valid_bytes = offset;
  return Scanned::success(scan);
}

// After an impossible length field (0 or above the protocol limit) at `offset`: a tail of zero
// bytes is a torn append on a file system that extended the file before writing its data; any
// other content is damage.
Result<void> BatchStore::Impl::require_zero_tail(const std::string& path, std::uint64_t offset,
                                                 std::uint64_t size) {
  const std::uint64_t start = offset;
  while (offset < size) {
    const std::uint64_t chunk = std::min(size - offset, kCopyChunkBytes);
    auto bytes = file_system.read_range(path, offset, chunk);
    if (!bytes) {
      return Result<void>::failure(std::move(bytes).error());
    }
    if (!std::all_of(bytes.value().begin(), bytes.value().end(),
                     [](std::uint8_t byte) { return byte == 0; })) {
      return Result<void>::failure(invalid_state("segment '" + path +
                                                 "' has an impossible entry length at offset " +
                                                 std::to_string(start)));
    }
    offset += chunk;
  }
  return Result<void>::success();
}

// The entry at `offset`, whose length field holds `length`: its checksum, then its replay through
// the stream tracker.
Result<void> BatchStore::Impl::check_entry(const std::string& collector_id, const std::string& path,
                                           std::uint64_t offset, std::uint32_t length) {
  auto body = file_system.read_range(path, offset + kLengthBytes, length + kChecksumBytes);
  if (!body) {
    return Result<void>::failure(std::move(body).error());
  }
  const auto bytes = std::span<const std::uint8_t>(body.value());
  const auto payload = bytes.first(length);
  const auto checksum = entry_checksum(payload);
  if (!checksum.has_value()) {
    return Result<void>::failure(Error{ErrorCode::internal_error, "SHA-256 failed"});
  }
  if (!std::equal(checksum->begin(), checksum->end(), bytes.subspan(length).begin())) {
    return Result<void>::failure(invalid_state(
        "segment '" + path + "' fails its checksum at offset " + std::to_string(offset)));
  }
  return replay(collector_id, payload, path, offset);
}

Result<void> BatchStore::Impl::replay(const std::string& collector_id,
                                      std::span<const std::uint8_t> payload,
                                      const std::string& path, std::uint64_t offset) {
  const std::string where = "the entry at offset " + std::to_string(offset) + " of '" + path + "'";
  auto decoded = transport::decode_frame(
      transport::Frame{transport::MessageType::batch, std::string(detail::text_of(payload))});
  const auto* batch =
      decoded.has_value() ? std::get_if<transport::BatchV1>(&decoded.value()) : nullptr;
  if (batch == nullptr) {
    return Result<void>::failure(invalid_state(where + " is not a valid BATCH"));
  }
  if (batch->stream.collector_id != collector_id) {
    return Result<void>::failure(invalid_state(where + " belongs to another collector"));
  }
  ++recovery.entries;
  const auto decision = tracker.check(batch->stream, batch->first_sequence, batch->last_sequence);
  switch (decision.status) {
    case transport::AckStatus::accepted:
      if (auto recorded =
              tracker.record(batch->stream, batch->first_sequence, batch->last_sequence);
          !recorded) {
        return Result<void>::failure(Error{ErrorCode::internal_error, recorded.error().message});
      }
      break;
    case transport::AckStatus::duplicate:
      ++recovery.duplicate_entries;
      break;
    case transport::AckStatus::rejected:
      ++recovery.replay_rejected_entries;
      break;
  }
  if (options.on_recovered_batch) {
    options.on_recovered_batch(*batch, decision.status);
  }
  return Result<void>::success();
}

// Rewrites the first `keep` bytes through a temporary file, so a crash leaves the segment either
// as it was or truncated, never shorter.
Result<void> BatchStore::Impl::truncate_segment(const std::string& path, std::uint64_t keep) {
  const std::string temporary = path + std::string(detail::kTemporarySuffix);
  auto file = file_system.create_file(temporary, spool::CreateMode::truncate);
  if (!file) {
    return Result<void>::failure(std::move(file).error());
  }
  for (std::uint64_t offset = 0; offset < keep;) {
    const std::uint64_t chunk = std::min(keep - offset, kCopyChunkBytes);
    auto bytes = file_system.read_range(path, offset, chunk);
    if (!bytes) {
      (void)file.value()->close();
      return Result<void>::failure(std::move(bytes).error());
    }
    if (auto appended = file.value()->append(bytes.value()); !appended) {
      (void)file.value()->close();
      return appended;
    }
    offset += chunk;
  }
  auto synced = file.value()->sync();
  auto closed = file.value()->close();
  if (!synced) {
    return synced;
  }
  if (!closed) {
    return closed;
  }
  if (auto renamed = file_system.rename(temporary, path); !renamed) {
    return renamed;
  }
  return file_system.sync_directory(detail::parent_directory(path));
}

// ----- writing -----

CollectorLog& BatchStore::Impl::log_of(const std::string& collector_id) {
  auto found = collectors.find(collector_id);
  if (found == collectors.end()) {
    CollectorLog log;
    log.directory = detail::join(collectors_path, std::string(kCollectorPrefix) + collector_id);
    found = collectors.emplace(collector_id, std::move(log)).first;
  }
  return found->second;
}

void BatchStore::Impl::account_failed_file(CollectorLog& log, const std::string& path,
                                           std::uint64_t known_bytes) {
  // A failed write can leave part of its data; count what the file holds now, so that
  // max_collector_bytes stays an upper bound of what is on disk.
  auto status = file_system.status(path);
  if (status && status.value().exists && status.value().size > known_bytes) {
    log.bytes += status.value().size - known_bytes;
  }
}

void BatchStore::Impl::abandon(CollectorLog& log) {
  if (!log.active.has_value()) {
    return;
  }
  (void)log.active->file->close();
  account_failed_file(log, log.active->path, log.active->bytes);
  log.active.reset();
}

Result<void> BatchStore::Impl::start_segment(CollectorLog& log) {
  if (log.next_segment == 0) {
    return Result<void>::failure(
        Error{ErrorCode::capacity_exceeded, "every segment number of the collector is used"});
  }
  if (!log.directory_ready) {
    // create_private_directory makes the new entry durable (it syncs the parent).
    if (auto made = file_system.create_private_directory(log.directory); !made) {
      return made;
    }
    log.directory_ready = true;
  }
  const std::uint32_t number = log.next_segment;
  log.next_segment = number == std::numeric_limits<std::uint32_t>::max() ? 0 : number + 1;
  const std::string path = detail::join(log.directory, segment_name(number));
  auto created = file_system.create_file(path, spool::CreateMode::exclusive);
  if (!created) {
    return Result<void>::failure(std::move(created).error());
  }
  std::unique_ptr<WritableFile> file = std::move(created).value();
  const Bytes header = segment_header();
  auto written = file->append(header);
  if (written) {
    written = file->sync();
  }
  if (written) {
    // The segment's directory entry is durable before its first entry is acknowledged.
    written = file_system.sync_directory(log.directory);
  }
  if (!written) {
    (void)file->close();
    account_failed_file(log, path, 0);
    return written;
  }
  log.active = ActiveSegment{std::move(file), path, kLogHeaderBytes};
  log.bytes += kLogHeaderBytes;
  stats.bytes_written += kLogHeaderBytes;
  ++stats.segments_created;
  return Result<void>::success();
}

Result<std::uint64_t> BatchStore::Impl::append(const std::string& collector_id,
                                               std::string_view payload) {
  CollectorLog& log = log_of(collector_id);
  const std::uint64_t entry_bytes = kLogEntryOverheadBytes + payload.size();
  const bool rotate =
      !log.active.has_value() || log.active->bytes + entry_bytes > options.max_segment_bytes;
  const std::uint64_t growth = entry_bytes + (rotate ? kLogHeaderBytes : 0);
  if (log.bytes + growth > options.max_collector_bytes) {
    ++stats.capacity_rejections;
    return fail<std::uint64_t>(ErrorCode::capacity_exceeded,
                               "the collector's log reached max_collector_bytes");
  }
  const auto entry = encode_entry(payload);
  if (!entry.has_value()) {
    ++stats.storage_failures;
    return fail<std::uint64_t>(ErrorCode::internal_error, "SHA-256 failed");
  }
  std::uint64_t written = 0;
  if (rotate) {
    if (log.active.has_value()) {
      (void)log.active->file->close();
      log.active.reset();
    }
    if (auto started = start_segment(log); !started) {
      ++stats.storage_failures;
      return Result<std::uint64_t>::failure(std::move(started).error());
    }
    written += kLogHeaderBytes;
  }
  if (!log.active.has_value()) {
    // Not reachable: the segment was kept or start_segment() succeeded.
    ++stats.storage_failures;
    return fail<std::uint64_t>(ErrorCode::internal_error, "no active segment");
  }
  ActiveSegment& active = *log.active;
  auto stored = active.file->append(*entry);
  if (stored) {
    stored = active.file->sync();
  }
  if (!stored) {
    // The entry may be torn or of unknown durability: never append after it. Recovery truncates a
    // torn entry, and replays a complete one (its resend is then counted as a duplicate entry).
    abandon(log);
    ++stats.storage_failures;
    return Result<std::uint64_t>::failure(std::move(stored).error());
  }
  active.bytes += entry->size();
  log.bytes += entry->size();
  written += entry->size();
  stats.bytes_written += entry->size();
  ++stats.batches_stored;
  return Result<std::uint64_t>::success(written);
}

void BatchStore::Impl::close_all() noexcept {
  for (auto& [id, log] : collectors) {
    if (log.active.has_value()) {
      (void)log.active->file->close();
      log.active.reset();
    }
  }
}

// ----- BatchStore -----

Result<std::unique_ptr<BatchStore>> BatchStore::open(StoreOptions options,
                                                     SpoolFileSystem& file_system) {
  using Opened = Result<std::unique_ptr<BatchStore>>;
  if (auto valid = validate(options); !valid) {
    return Opened::failure(std::move(valid).error());
  }
  options.directory = normalized_directory(std::move(options.directory));
  auto tracker = transport::StreamTracker::create(options.tracker);
  if (!tracker) {
    return Opened::failure(Error{ErrorCode::invalid_argument, tracker.error().message});
  }
  auto impl = std::make_unique<Impl>(std::move(options), file_system, std::move(tracker).value());
  if (auto recovered = impl->recover(); !recovered) {
    return Opened::failure(std::move(recovered).error());
  }
  return Opened::success(std::make_unique<BatchStore>(ConstructionKey{}, std::move(impl)));
}

BatchStore::BatchStore(ConstructionKey /*key*/, std::unique_ptr<Impl> impl) noexcept
    : impl_(std::move(impl)) {}

BatchStore::~BatchStore() { close(); }

StoreDecision BatchStore::submit(const transport::BatchV1& batch, std::string_view payload) {
  const std::lock_guard lock(impl_->mutex);
  const auto& stream = batch.stream;
  const auto classified = impl_->tracker.check(stream, batch.first_sequence, batch.last_sequence);
  StoreDecision decision;
  decision.status = classified.status;
  decision.reason = classified.reason;
  if (classified.status == transport::AckStatus::accepted) {
    const auto reject = [&decision](transport::AckReason reason) {
      decision.status = transport::AckStatus::rejected;
      decision.reason = reason;
    };
    if (payload.empty() || payload.size() > transport::kMaxFrameLength) {
      reject(transport::AckReason::invalid_batch);
    } else if (auto written = impl_->append(stream.collector_id, payload);
               written &&
               impl_->tracker.record(stream, batch.first_sequence, batch.last_sequence)) {
      decision.bytes_written = written.value();
    } else {
      // A storage failure records nothing. A failed record() is not reachable (check() accepted
      // the range under the same lock); its entry is stored, so a restart replays it and the
      // resend is then a duplicate. Either way the collector retries.
      reject(transport::AckReason::storage_unavailable);
    }
  }
  decision.highest_contiguous = impl_->tracker.highest_contiguous(stream);
  return decision;
}

std::optional<std::uint64_t> BatchStore::highest_contiguous(
    const transport::StreamIdentity& stream) const {
  const std::lock_guard lock(impl_->mutex);
  return impl_->tracker.highest_contiguous(stream);
}

std::size_t BatchStore::epoch_reuses(const transport::StreamIdentity& stream) const {
  const std::lock_guard lock(impl_->mutex);
  return impl_->tracker.epoch_reuses(stream);
}

const StoreRecovery& BatchStore::recovery() const noexcept { return impl_->recovery; }

StoreStats BatchStore::stats() const {
  const std::lock_guard lock(impl_->mutex);
  return impl_->stats;
}

std::string BatchStore::stream_state_json() const {
  const std::lock_guard lock(impl_->mutex);
  return impl_->tracker.to_json();
}

Result<void> BatchStore::write_stream_state() {
  std::string content = stream_state_json();
  content += '\n';
  return detail::write_file_atomically(
      impl_->file_system, detail::join(impl_->options.directory, kStreamStateFile), content);
}

void BatchStore::close() noexcept {
  const std::lock_guard lock(impl_->mutex);
  impl_->close_all();
}

}  // namespace agentforge::sensor::receiver
