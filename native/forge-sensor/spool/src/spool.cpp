#include "agentforge/sensor/spool/spool.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <openssl/crypto.h>
#include <openssl/evp.h>

#include "byte_io.hpp"

namespace agentforge::sensor::spool {
namespace {

constexpr std::string_view kKeyFile{"spool.key"};
constexpr std::string_view kCounterFile{"next-segment-id"};
constexpr std::string_view kCommitFile{"commit"};
constexpr std::string_view kLedgerFile{"loss-ledger"};
constexpr std::string_view kRunMarkerFile{"run-marker"};
constexpr std::string_view kQuarantineDirectory{"quarantine"};
constexpr std::string_view kSegmentPrefix{"segment-"};
constexpr std::string_view kSegmentSuffix{".afs"};
constexpr std::string_view kTemporarySuffix{".tmp"};
constexpr std::size_t kSegmentIdDigits = 10;

constexpr std::array<std::uint8_t, 8> kCounterMagic{'A', 'F', 'S', 'P', 'C', 'T', 'R', 0};
constexpr std::array<std::uint8_t, 8> kCommitMagic{'A', 'F', 'S', 'P', 'C', 'M', 'T', 0};
constexpr std::string_view kCounterLabel{"agentforge.sensor.spool.counter.v1"};
constexpr std::string_view kCommitLabel{"agentforge.sensor.spool.commit.v1"};
// P-1 loss ledger: header (magic, version, key ID, entry count), then fixed-size entries.
constexpr std::array<std::uint8_t, 8> kLedgerMagic{'A', 'F', 'S', 'P', 'L', 'D', 'G', 0};
constexpr std::string_view kLedgerLabel{"agentforge.sensor.spool.loss-ledger.v1"};
constexpr std::size_t kLedgerHeaderBytes = 8 + 2 + 2 + kKeyIdBytes + 4;
constexpr std::size_t kLedgerEntryBytes = 16 + 8 + kStreamNonceBytes + 8 + 8 + 4 + 4 + 8;
constexpr std::size_t kMaxLedgerEntries = 256;
constexpr std::chrono::seconds kLedgerInterval{1};
// C2 run marker: magic, version, key ID, state, then the SHA-256 trailer.
constexpr std::array<std::uint8_t, 8> kRunMarkerMagic{'A', 'F', 'S', 'P', 'R', 'U', 'N', 0};
constexpr std::string_view kRunMarkerLabel{"agentforge.sensor.spool.run-marker.v1"};
constexpr std::size_t kRunMarkerBytes = 8 + 2 + 2 + kKeyIdBytes + 1 + 32;
constexpr std::uint8_t kRunOpen = 1;
constexpr std::uint8_t kRunClosed = 2;
constexpr std::uint8_t kCommitSettled = 1;
constexpr std::uint8_t kCommitQuarantined = 2;
constexpr std::size_t kCommitExtraBytes = 13;
constexpr std::uint64_t kMaxCommitExtras = 1'000'000;
// Suffixes tried for a quarantined segment whose name is already taken in quarantine/.
constexpr std::uint32_t kMaxQuarantineNameAttempts = 1000;
constexpr std::uint64_t kMaxSegmentFileBytes = std::uint64_t{256} * 1024 * 1024;
constexpr std::uint64_t kMaxConfiguredSegmentBytes = std::uint64_t{64} * 1024 * 1024;
constexpr std::uint32_t kNoMorePermissions = 077;

// C2: whether a name in the state directory is one of the spool's own files (FORMAT.md "State
// directory"), a temporary file of one included.
bool is_spool_file(const std::string& name) {
  std::string_view base{name};
  if (base.ends_with(kTemporarySuffix)) {
    base.remove_suffix(kTemporarySuffix.size());
  }
  return base == kKeyFile || base == kCounterFile || base == kCommitFile || base == kLedgerFile ||
         base == kRunMarkerFile || base == kQuarantineDirectory ||
         (base.starts_with(kSegmentPrefix) && base.ends_with(kSegmentSuffix));
}

std::optional<std::array<std::uint8_t, 32>> labelled_sha256(std::string_view label,
                                                            std::span<const std::uint8_t> data) {
  const std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> context(EVP_MD_CTX_new(),
                                                                        &EVP_MD_CTX_free);
  constexpr std::array<std::uint8_t, 1> kSeparator{0};
  std::array<std::uint8_t, 32> digest{};
  unsigned int length = 0;
  if (!context || EVP_DigestInit_ex2(context.get(), EVP_sha256(), nullptr) != 1 ||
      EVP_DigestUpdate(context.get(), label.data(), label.size()) != 1 ||
      EVP_DigestUpdate(context.get(), kSeparator.data(), kSeparator.size()) != 1 ||
      EVP_DigestUpdate(context.get(), data.data(), data.size()) != 1 ||
      EVP_DigestFinal_ex(context.get(), digest.data(), &length) != 1 || length != digest.size()) {
    return std::nullopt;
  }
  return digest;
}

// Appends the labelled checksum of everything written so far.
std::optional<Bytes> with_checksum(std::string_view label, Bytes bytes) {
  const auto digest = labelled_sha256(label, bytes);
  if (!digest) {
    return std::nullopt;
  }
  bytes.insert(bytes.end(), digest->begin(), digest->end());
  return bytes;
}

// The content before a valid trailing checksum, or nullopt.
std::optional<std::span<const std::uint8_t>> checked_content(std::string_view label,
                                                             std::span<const std::uint8_t> bytes) {
  if (bytes.size() < 32) {
    return std::nullopt;
  }
  const auto content = bytes.first(bytes.size() - 32);
  const auto digest = labelled_sha256(label, content);
  if (!digest || CRYPTO_memcmp(digest->data(), bytes.subspan(content.size()).data(), 32) != 0) {
    return std::nullopt;
  }
  return content;
}

std::string segment_name(std::uint32_t segment_id) {
  std::string digits = std::to_string(segment_id);
  digits.insert(0, kSegmentIdDigits - digits.size(), '0');
  return std::string(kSegmentPrefix) + digits + std::string(kSegmentSuffix);
}

std::optional<std::uint32_t> segment_id_of(std::string_view name) {
  if (name.size() != kSegmentPrefix.size() + kSegmentIdDigits + kSegmentSuffix.size() ||
      !name.starts_with(kSegmentPrefix) || !name.ends_with(kSegmentSuffix)) {
    return std::nullopt;
  }
  const auto digits = name.substr(kSegmentPrefix.size(), kSegmentIdDigits);
  std::uint64_t value = 0;
  const auto* const end = digits.data() + digits.size();  // NOLINT(*-pointer-arithmetic)
  const auto [rest, error] = std::from_chars(digits.data(), end, value);
  if (error != std::errc{} || rest != end || value == 0 ||
      value > std::numeric_limits<std::uint32_t>::max()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(value);
}

Result<void> check_private(const FileStatus& status, const std::string& path, bool directory) {
  if (!status.exists || (directory ? !status.is_directory : !status.is_regular)) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_state,
              "'" + path + "' is not a " + (directory ? "directory" : "regular file")});
  }
  if (!status.owned_by_process_user) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_state, "'" + path + "' is owned by another user"});
  }
  if ((status.permissions & kNoMorePermissions) != 0) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_state, "'" + path + "' is accessible to other users; owner only"});
  }
  return Result<void>::success();
}

Result<void> validate(const SpoolOptions& options) {
  const auto bad = [](std::string message) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, std::move(message)});
  };
  if (options.directory.empty()) {
    return bad("spool directory is empty");
  }
  const auto& id = options.collector_id;
  if (id.empty() || id.size() > kMaxCollectorIdBytes ||
      !std::all_of(id.begin(), id.end(), [](char c) { return c >= 0x21 && c <= 0x7E; })) {
    return bad("collector ID must be 1 to 128 printable ASCII characters");
  }
  if (options.max_payload_bytes == 0 || options.max_payload_bytes > kMaxRecordPayloadBytes) {
    return bad("max_payload_bytes out of range");
  }
  const std::uint64_t header = kSegmentHeaderFixedBytes + id.size();
  const std::uint64_t largest = record_frame_bytes(options.max_payload_bytes, options.encryption);
  if (options.segment_bytes > kMaxConfiguredSegmentBytes ||
      options.segment_bytes < header + largest) {
    return bad("segment_bytes must hold a header and the largest record, at most 64 MiB");
  }
  const std::uint64_t slot = header + record_frame_bytes(0, options.encryption);
  if (options.terminal_reserve_bytes > options.budget_bytes ||
      options.budget_bytes - options.terminal_reserve_bytes < options.segment_bytes + 2 * slot) {
    return bad(
        "budget_bytes must hold a full segment, two loss-marker slots and the terminal reserve");
  }
  if (options.sync_interval.count() <= 0) {
    return bad("sync_interval must be positive");
  }
  return Result<void>::success();
}

// The stored next segment ID; nullopt when the file is missing or invalid (fails closed later if a
// key exists). A newer major version is an error.
Result<std::optional<std::uint32_t>> read_counter(SpoolFileSystem& file_system,
                                                  const std::string& path) {
  using R = Result<std::optional<std::uint32_t>>;
  auto status = file_system.status(path);
  if (!status) {
    return R::failure(status.error());
  }
  if (!status.value().exists) {
    return R::success(std::nullopt);
  }
  auto bytes = file_system.read_file(path, 64);
  if (!bytes) {
    return R::failure(bytes.error());
  }
  const auto content = checked_content(kCounterLabel, bytes.value());
  if (!content) {
    return R::success(std::nullopt);
  }
  ByteReader reader(*content);
  const auto magic = reader.array<kCounterMagic.size()>();
  const auto major = reader.u16();
  static_cast<void>(reader.u16());
  const auto next = reader.u32();
  if (!reader.ok() || reader.remaining() != 0 || magic != kCounterMagic) {
    return R::success(std::nullopt);
  }
  if (major > kStateFileMajor) {
    return R::failure(
        Error{ErrorCode::not_supported, "the segment counter was written by a newer major format"});
  }
  if (major != kStateFileMajor || next == 0) {
    return R::success(std::nullopt);
  }
  return R::success(next);
}

// Reads the key file after checking that it is private. The bytes read are cleansed.
Result<std::unique_ptr<SpoolKey>> read_key(SpoolFileSystem& file_system, const FileStatus& status,
                                           const std::string& path) {
  using R = Result<std::unique_ptr<SpoolKey>>;
  if (auto private_key = check_private(status, path, false); !private_key) {
    return R::failure(private_key.error());
  }
  auto bytes = file_system.read_file(path, kKeyBytes);
  if (!bytes || bytes.value().size() != kKeyBytes) {
    return R::failure(Error{ErrorCode::invalid_state, "the spool key file is invalid"});
  }
  std::array<std::uint8_t, kKeyBytes> raw{};
  std::copy(bytes.value().begin(), bytes.value().end(), raw.begin());
  OPENSSL_cleanse(bytes.value().data(), bytes.value().size());
  auto key = std::make_unique<SpoolKey>(raw);
  OPENSSL_cleanse(raw.data(), raw.size());
  return R::success(std::move(key));
}

template <typename T>
Result<T> propagate(const Error& error) {
  return Result<T>::failure(error);
}

}  // namespace

class Spool::ActiveSegment {
 public:
  std::uint32_t id{0};
  std::string path;
  SegmentHeader header;
  Bytes header_bytes;
  std::unique_ptr<WritableFile> file;
  std::uint64_t size{0};
  std::uint64_t next_index{0};
  bool dirty{false};
};

Spool::Spool(ConstructionKey /*key*/, SpoolOptions options, SpoolFileSystem& file_system)
    : options_(std::move(options)), file_system_(file_system) {
  usage_.budget_bytes = options_.budget_bytes;
  usage_.encryption = options_.encryption;
  last_sync_ = std::chrono::steady_clock::now();
}

Spool::~Spool() {
  if (active_ && active_->file) {
    static_cast<void>(active_->file->close());
  }
}

std::string Spool::path_of(const std::string& name) const {
  return options_.directory + "/" + name;
}

Result<std::unique_ptr<Spool>> Spool::open(SpoolOptions options, SpoolFileSystem& file_system) {
  if (auto valid = validate(options); !valid) {
    return propagate<std::unique_ptr<Spool>>(valid.error());
  }
  auto spool = std::make_unique<Spool>(ConstructionKey{}, std::move(options), file_system);
  if (auto recovered = spool->recover(); !recovered) {
    return propagate<std::unique_ptr<Spool>>(recovered.error());
  }
  return Result<std::unique_ptr<Spool>>::success(std::move(spool));
}

Result<void> Spool::write_atomically(const std::string& name, std::span<const std::uint8_t> bytes) {
  const std::string target = path_of(name);
  const std::string temporary = target + std::string(kTemporarySuffix);
  auto file = file_system_.create_file(temporary, CreateMode::truncate);
  if (!file) {
    return Result<void>::failure(file.error());
  }
  if (auto written = file.value()->append(bytes); !written) {
    return written;
  }
  if (auto synced = file.value()->sync(); !synced) {
    return synced;
  }
  if (auto closed = file.value()->close(); !closed) {
    return closed;
  }
  if (auto renamed = file_system_.rename(temporary, target); !renamed) {
    return renamed;
  }
  return file_system_.sync_directory(options_.directory);
}

Result<void> Spool::persist_counter(std::uint32_t next_segment_id) {
  ByteWriter out;
  out.raw(kCounterMagic);
  out.u16(kStateFileMajor);
  out.u16(kStateFileMinor);
  out.u32(next_segment_id);
  const auto bytes = with_checksum(kCounterLabel, std::move(out).take());
  if (!bytes) {
    return Result<void>::failure(Error{ErrorCode::internal_error, "counter checksum failed"});
  }
  return write_atomically(std::string(kCounterFile), *bytes);
}

Result<void> Spool::load_key_and_counter() {
  const std::string key_path = path_of(std::string(kKeyFile));
  auto key_status = file_system_.status(key_path);
  if (!key_status) {
    return Result<void>::failure(key_status.error());
  }
  auto counter = read_counter(file_system_, path_of(std::string(kCounterFile)));
  if (!counter) {
    return Result<void>::failure(counter.error());
  }
  if (key_status.value().exists) {
    if (!counter.value()) {
      return Result<void>::failure(
          Error{ErrorCode::invalid_state,
                "the spool key exists but the segment counter is missing or invalid; refusing to "
                "continue because an AES-GCM nonce could repeat (clear the state directory)"});
    }
    auto key = read_key(file_system_, key_status.value(), key_path);
    if (!key) {
      return Result<void>::failure(key.error());
    }
    key_ = std::move(key).value();
  }
  if (const auto stored = counter.value()) {
    next_segment_id_ = *stored;
  } else {
    // Counter first, then key: a crash in between leaves a counter and no key, which is safe.
    if (auto persisted = persist_counter(1); !persisted) {
      return persisted;
    }
    next_segment_id_ = 1;
  }
  if (!key_ && options_.encryption) {
    auto raw = SpoolKey::generate();
    if (!raw) {
      return Result<void>::failure(raw.error());
    }
    auto written = write_atomically(std::string(kKeyFile), raw.value());
    key_ = std::make_unique<SpoolKey>(raw.value());
    OPENSSL_cleanse(raw.value().data(), raw.value().size());
    if (!written) {
      return written;
    }
  }
  if (key_) {
    key_id_ = key_->key_id();
  }
  return Result<void>::success();
}

void Spool::quarantine_copy(const std::string& name, std::span<const std::uint8_t> bytes) {
  if (usage_.quarantine_bytes + bytes.size() > options_.max_quarantine_bytes) {
    ++usage_.quarantine_copies_skipped;
    return;
  }
  const std::string directory = path_of(std::string(kQuarantineDirectory));
  if (!file_system_.create_private_directory(directory)) {
    ++usage_.quarantine_copies_skipped;
    return;
  }
  auto file = file_system_.create_file(directory + "/" + name, CreateMode::exclusive);
  if (!file) {
    return;  // already copied by an earlier open, or not possible; the record is still counted
  }
  if (file.value()->append(bytes) && file.value()->sync() && file.value()->close()) {
    usage_.quarantine_bytes += bytes.size();
  }
}

Result<void> Spool::quarantine_segment(const std::string& name, std::uint64_t size) {
  // P-2: whole segments count against the same bound as record copies. Past it the open fails
  // closed and the segment stays where it is: quarantined evidence is never deleted, and
  // quarantine/ never grows without limit.
  if (size > options_.max_quarantine_bytes ||
      usage_.quarantine_bytes > options_.max_quarantine_bytes - size) {
    return Result<void>::failure(Error{
        ErrorCode::capacity_exceeded,
        "segment '" + name + "' (" + std::to_string(size) +
            " bytes) cannot be quarantined: quarantine/ already holds " +
            std::to_string(usage_.quarantine_bytes) + " bytes and max_quarantine_bytes is " +
            std::to_string(options_.max_quarantine_bytes) +
            "; preserve quarantine/ and the segment as evidence, then move them aside or raise "
            "spool.max_quarantine_bytes"});
  }
  const std::string directory = path_of(std::string(kQuarantineDirectory));
  if (auto made = file_system_.create_private_directory(directory); !made) {
    return made;
  }
  // A rename replaces its target, and a segment name can recur after the state directory was
  // rolled back: pick a name not taken yet, so earlier quarantined evidence is never replaced.
  std::string target = directory + "/" + name;
  for (std::uint32_t attempt = 1;; ++attempt) {
    auto existing = file_system_.status(target);
    if (!existing) {
      return Result<void>::failure(existing.error());
    }
    if (!existing.value().exists) {
      break;
    }
    if (attempt > kMaxQuarantineNameAttempts) {
      return Result<void>::failure(
          Error{ErrorCode::capacity_exceeded, "no free quarantine name for '" + name + "'"});
    }
    target = directory;
    target += '/';
    target += name;
    target += '.';
    target += std::to_string(attempt);
  }
  if (auto moved = file_system_.rename(path_of(name), target); !moved) {
    return moved;
  }
  ++usage_.quarantined_segments;
  usage_.quarantine_bytes += size;
  return file_system_.sync_directory(options_.directory);
}

Result<void> Spool::scan_segment(std::uint32_t segment_id, const std::string& name) {
  const std::string path = path_of(name);
  auto read = file_system_.read_file(path, kMaxSegmentFileBytes);
  if (!read) {
    if (read.error().code == ErrorCode::capacity_exceeded) {
      auto status = file_system_.status(path);
      return quarantine_segment(name, status ? status.value().size : 0);
    }
    return Result<void>::failure(read.error());
  }
  const Bytes& bytes = read.value();
  auto parsed = parse_segment_header(bytes);
  if (!parsed) {
    if (parsed.error() == HeaderParseError::newer_major) {
      return Result<void>::failure(
          Error{ErrorCode::not_supported, "segment '" + name + "' has a newer major format"});
    }
    if (parsed.error() == HeaderParseError::older_major) {
      // Segment format 1.0 has no stream nonce, so its records cannot name their stream. Left as
      // it is: never read, never deleted.
      return Result<void>::failure(
          Error{ErrorCode::not_supported,
                "segment '" + name +
                    "' has segment format 1.0 (a pre-release build); deliver it with that build or "
                    "move the state directory aside"});
    }
    if (parsed.error() == HeaderParseError::truncated && bytes.size() < kMaxSegmentHeaderBytes) {
      // A segment whose header write was cut short by a crash: it never held a record.
      if (auto removed = file_system_.remove(path); !removed) {
        return removed;
      }
      ++usage_.torn_records;
      return Result<void>::success();
    }
    return quarantine_segment(name, bytes.size());
  }
  const SegmentHeader& header = parsed.value().header;
  // A segment whose ID differs from its name, or whose protection differs from this spool's (an
  // unencrypted segment in an encrypted spool would let anyone forge records), is never read.
  if (header.segment_id != segment_id || header.encrypted != options_.encryption) {
    return quarantine_segment(name, bytes.size());
  }
  if (header.collector_id != options_.collector_id) {
    return Result<void>::failure(Error{
        ErrorCode::invalid_state, "the spool belongs to collector '" + header.collector_id +
                                      "'; it cannot be reused by '" + options_.collector_id + "'"});
  }
  SegmentInfo info;
  info.path = path;
  info.header = header;
  const auto header_bytes = std::span<const std::uint8_t>(bytes).first(parsed.value().length);
  info.header_bytes.assign(header_bytes.begin(), header_bytes.end());
  info.size = bytes.size();
  scan_records(name, info, bytes);
  usage_.used_bytes += info.size;
  segments_.emplace(segment_id, std::move(info));
  return Result<void>::success();
}

void Spool::scan_records(const std::string& name, const SegmentInfo& segment,
                         std::span<const std::uint8_t> bytes) {
  const SegmentHeader& header = segment.header;
  const SpoolKey* key =
      (header.encrypted && key_ && header.key_id == key_id_) ? key_.get() : nullptr;
  std::uint64_t offset = segment.header_bytes.size();
  std::uint64_t expected_index = 0;
  while (offset < bytes.size()) {
    const auto rest = bytes.subspan(offset);
    const auto frame = next_record_frame(rest, kMaxRecordPayloadBytes, header.encrypted);
    if (frame.status == FrameStatus::torn) {
      ++usage_.torn_records;
      return;
    }
    const std::string copy_name = name + "-offset-" + std::to_string(offset) + ".bin";
    if (frame.status == FrameStatus::corrupt) {
      ++usage_.unauthenticated_records;
      quarantine_copy(copy_name, rest);
      return;
    }
    Entry entry;
    entry.position = Position{header.segment_id, frame.record_index};
    entry.offset = offset;
    entry.length = frame.frame.size();
    const bool ordered = entries_.empty() || entries_.back().position < entry.position;
    auto opened = open_record(segment.header_bytes, header, key, frame);
    const bool in_order = opened && ordered && frame.record_index >= expected_index;
    if (in_order && !index_.contains(opened.value().meta.id)) {
      usage_.record_index_gaps += frame.record_index - expected_index;
      entry.id = opened.value().meta.id;
      entry.kind = opened.value().meta.kind;
      entry.created_monotonic_ns = opened.value().meta.created_monotonic_ns;
      index_.emplace(entry.id, entry.position);
      entries_.push_back(entry);
    } else if (in_order) {
      // Authentic, in order, and an ID already found: the batch was appended again after a write or
      // fsync failed whose data reached the disk after all (a frame copied by anyone else fails
      // authentication, because the header and index are bound into it). Not sent twice.
      usage_.record_index_gaps += frame.record_index - expected_index;
      ++usage_.duplicate_records;
      entry.id = opened.value().meta.id;
      entry.kind = opened.value().meta.kind;
      entry.state = EntryState::duplicate;
      entries_.push_back(entry);
    } else {
      ++usage_.unauthenticated_records;
      quarantine_copy(copy_name, frame.frame);
      if (ordered) {
        entry.state = EntryState::unauthenticated;
        entries_.push_back(entry);
      }
    }
    expected_index = std::max(expected_index, frame.record_index + 1);
    offset += frame.frame.size();
  }
}

Result<void> Spool::load_commit_state() {
  const std::string path = path_of(std::string(kCommitFile));
  auto status = file_system_.status(path);
  if (!status) {
    return Result<void>::failure(status.error());
  }
  if (!status.value().exists) {
    return Result<void>::success();
  }
  auto bytes = file_system_.read_file(path, 64 + 32 + kMaxCommitExtras * kCommitExtraBytes);
  if (!bytes) {
    return Result<void>::failure(bytes.error());
  }
  const auto content = checked_content(kCommitLabel, bytes.value());
  if (!content) {
    usage_.commit_state_reset = true;
    return Result<void>::success();
  }
  ByteReader reader(*content);
  const auto magic = reader.array<kCommitMagic.size()>();
  const auto major = reader.u16();
  static_cast<void>(reader.u16());
  const auto key_id = reader.array<kKeyIdBytes>();
  const auto has_pointer = reader.u8();
  const Position pointer{reader.u32(), reader.u64()};
  const auto extras = reader.u32();
  if (!reader.ok() || magic != kCommitMagic) {
    usage_.commit_state_reset = true;
    return Result<void>::success();
  }
  if (major > kStateFileMajor) {
    return Result<void>::failure(
        Error{ErrorCode::not_supported, "the commit state was written by a newer major format"});
  }
  if (major != kStateFileMajor || key_id != key_id_ || extras > kMaxCommitExtras ||
      reader.remaining() != std::uint64_t{extras} * kCommitExtraBytes) {
    usage_.commit_state_reset = true;
    return Result<void>::success();
  }
  if (has_pointer == 1) {
    settled_through_ = pointer;
    for (auto& entry : entries_) {
      if (entry.position <= pointer && entry.state == EntryState::pending) {
        entry.state = EntryState::settled;
      }
    }
  }
  for (std::uint32_t index = 0; index < extras; ++index) {
    const Position position{reader.u32(), reader.u64()};
    const auto state = reader.u8();
    const auto found = std::lower_bound(
        entries_.begin(), entries_.end(), position,
        [](const Entry& entry, const Position& wanted) { return entry.position < wanted; });
    if (found != entries_.end() && found->position == position &&
        found->state == EntryState::pending) {
      found->state = state == kCommitQuarantined ? EntryState::quarantined : EntryState::settled;
    }
  }
  return Result<void>::success();
}

Result<void> Spool::persist_commit_state() {
  std::optional<Position> pointer;
  std::vector<std::pair<Position, EntryState>> extras;
  {
    const std::lock_guard lock(state_mutex_);
    pointer = settled_through_;
    for (const auto& entry : entries_) {
      if (entry.state == EntryState::pending) {
        break;
      }
      pointer = pointer ? std::max(*pointer, entry.position) : entry.position;
    }
    for (const auto& entry : entries_) {
      if ((!pointer || pointer < entry.position) &&
          (entry.state == EntryState::settled || entry.state == EntryState::quarantined)) {
        extras.emplace_back(entry.position, entry.state);
      }
    }
  }
  if (extras.size() > kMaxCommitExtras) {
    const std::lock_guard lock(state_mutex_);
    ++usage_.commit_state_write_failures;
    return Result<void>::failure(
        Error{ErrorCode::capacity_exceeded, "too many out-of-order acknowledgments"});
  }
  ByteWriter out;
  out.raw(kCommitMagic);
  out.u16(kStateFileMajor);
  out.u16(kStateFileMinor);
  out.raw(key_id_);
  out.u8(pointer ? 1 : 0);
  out.u32(pointer ? pointer->segment_id : 0);
  out.u64(pointer ? pointer->record_index : 0);
  out.u32(static_cast<std::uint32_t>(extras.size()));
  for (const auto& [position, state] : extras) {
    out.u32(position.segment_id);
    out.u64(position.record_index);
    out.u8(state == EntryState::quarantined ? kCommitQuarantined : kCommitSettled);
  }
  const auto bytes = with_checksum(kCommitLabel, std::move(out).take());
  if (!bytes) {
    return Result<void>::failure(Errnor{ErrorCode::internal_error, "commit checksum failed"});
  }
  if (auto written = write_atomically(std::string(kCommitFile), *bytes); !written) {
    const std::lock_guard lock(state_mutex_);
    ++usage_.commit_state_write_failures;
    return written;
  }
  // Only a durable pointer is a base for the next one.
  const std::lock_guard lock(state_mutex_);
  settled_through_ = pointer;
  ++usage_.commit_state_writes;
  usage_.commit_state_bytes_written += bytes->size();
  usage_.commit_state_last_bytes = bytes->size();
  usage_.commit_state_out_of_order = extras.size();
  usage_.commit_state_out_of_order_max =
      std::max<std::uint64_t>(usage_.commit_state_out_of_order_max, extras.size());
  return Result<void>::success();
}

// Copies kept by earlier runs count against the quarantine bound.
Result<void> Spool::count_quarantine() {
  const std::string directory = path_of(std::string(kQuarantineDirectory));
  auto status = file_system_.status(directory);
  if (!status || !status.value().exists) {
    return Result<void>::success();
  }
  auto listed = file_system_.list(directory);
  if (!listed) {
    return Result<void>::failure(listed.error());
  }
  for (const auto& name : listed.value()) {
    std::string path = directory;
    path += '/';
    path += name;
    if (auto copy = file_system_.status(path)) {
      usage_.quarantine_bytes += copy.value().size;
    }
  }
  return Result<void>::success();
}

Result<void> Spool::recover() {
  if (auto made = file_system_.create_private_directory(options_.directory); !made) {
    return made;
  }
  auto directory = file_system_.status(options_.directory);
  if (!directory) {
    return Result<void>::failure(directory.error());
  }
  if (auto private_directory = check_private(directory.value(), options_.directory, true);
      !private_directory) {
    return private_directory;
  }
  // C2: a directory that held any of the spool's own files before this open belonged to an
  // earlier run. Other components may keep files there (the stream epoch store does).
  bool store_existed = false;
  {
    auto before = file_system_.list(options_.directory);
    if (!before) {
      return Result<void>::failure(before.error());
    }
    store_existed = std::any_of(before.value().begin(), before.value().end(), is_spool_file);
  }
  if (auto loaded = load_key_and_counter(); !loaded) {
    return loaded;
  }
  auto names = file_system_.list(options_.directory);
  if (!names) {
    return Result<void>::failure(names.error());
  }
  std::map<std::uint32_t, std::string> segment_names;
  bool interrupted_marker = false;
  for (const auto& name : names.value()) {
    if (name.ends_with(kTemporarySuffix)) {
      interrupted_marker =
          interrupted_marker || name == std::string(kRunMarkerFile) + std::string(kTemporarySuffix);
      // Left by an atomic write that a crash interrupted; the target file is intact.
      if (auto removed = file_system_.remove(path_of(name)); !removed) {
        return removed;
      }
    } else if (const auto id = segment_id_of(name)) {
      segment_names.emplace(*id, name);
    }
  }
  if (auto counted = count_quarantine(); !counted) {
    return counted;
  }
  for (const auto& [id, name] : segment_names) {
    if (auto scanned = scan_segment(id, name); !scanned) {
      return scanned;
    }
    next_segment_id_ =
        std::max(next_segment_id_, id == std::numeric_limits<std::uint32_t>::max() ? id : id + 1);
  }
  if (auto loaded = load_commit_state(); !loaded) {
    return loaded;
  }
  if (auto loaded = load_ledger(); !loaded) {
    return loaded;
  }
  // C2: before anything is appended (the ledger replay below appends).
  if (auto begun = begin_run(store_existed, interrupted_marker); !begun) {
    return begun;
  }
  if (auto counted = persist_counter(next_segment_id_); !counted) {
    return counted;
  }
  if (auto trimmed = trim(); !trimmed) {
    return trimmed;
  }
  // P-1: loss an earlier run could not mark is written out as soon as there is room.
  static_cast<void>(replay_ledger());
  return Result<void>::success();
}

Result<void> Spool::begin_run(bool store_existed, bool interrupted_write) {
  // The previous run's end, then this run's marker. A spool that cannot record that it is open
  // does not open: a crash of this run could not be told from a clean end afterwards. One
  // immediate retry for a transient fault.
  if (auto read = read_previous_run(store_existed, interrupted_write); !read) {
    return read;
  }
  if (auto marked = persist_run_marker(kRunOpen); marked) {
    return marked;
  }
  auto retried = persist_run_marker(kRunOpen);
  if (!retried) {
    return Result<void>::failure(
        Error{retried.error().code,
              "cannot write the spool's run marker, so a crash of this run could not be "
              "detected later; refusing to open: " +
                  retried.error().message});
  }
  return retried;
}

Result<void> Spool::read_previous_run(bool store_existed, bool interrupted_write) {
  const auto found = [this](PreviousRun finding) {
    usage_.previous_run = finding;
    usage_.previous_run_unclean = finding != PreviousRun::none && finding != PreviousRun::closed;
    return Result<void>::success();
  };
  const std::string path = path_of(std::string(kRunMarkerFile));
  auto status = file_system_.status(path);
  if (!status) {
    return found(PreviousRun::unreadable);
  }
  if (!status.value().exists) {
    if (interrupted_write) {
      return found(PreviousRun::interrupted);
    }
    return found(store_existed ? PreviousRun::absent : PreviousRun::none);
  }
  auto bytes = file_system_.read_file(path, kRunMarkerBytes);
  if (!bytes) {
    return found(bytes.error().code == ErrorCode::capacity_exceeded ? PreviousRun::invalid
                                                                    : PreviousRun::unreadable);
  }
  const auto content = checked_content(kRunMarkerLabel, bytes.value());
  if (!content) {
    return found(PreviousRun::invalid);
  }
  ByteReader reader(*content);
  const auto magic = reader.array<kRunMarkerMagic.size()>();
  const auto major = reader.u16();
  static_cast<void>(reader.u16());
  const auto key_id = reader.array<kKeyIdBytes>();
  const auto state = reader.u8();
  if (!reader.ok() || magic != kRunMarkerMagic) {
    return found(PreviousRun::invalid);
  }
  if (major > kStateFileMajor) {
    return Result<void>::failure(
        Error{ErrorCode::not_supported, "the run marker was written by a newer major format"});
  }
  if (major != kStateFileMajor || key_id != key_id_ || reader.remaining() != 0) {
    return found(PreviousRun::invalid);
  }
  if (state == kRunOpen) {
    return found(PreviousRun::open);
  }
  if (state != kRunClosed) {
    return found(PreviousRun::invalid);
  }
  // A cut-short write of the marker also leaves the previous run's end in doubt.
  return found(interrupted_write ? PreviousRun::interrupted : PreviousRun::closed);
}

Result<void> Spool::persist_run_marker(std::uint8_t state) {
  ByteWriter out;
  out.raw(kRunMarkerMagic);
  out.u16(kStateFileMajor);
  out.u16(kStateFileMinor);
  out.raw(key_id_);
  out.u8(state);
  const auto bytes = with_checksum(kRunMarkerLabel, std::move(out).take());
  if (!bytes) {
    return Result<void>::failure(Error{ErrorCode::internal_error, "run marker checksum failed"});
  }
  return write_atomically(std::string(kRunMarkerFile), *bytes);
}

Result<void> Spool::trim() {
  std::vector<std::uint32_t> removable;
  {
    const std::lock_guard lock(state_mutex_);
    for (const auto& [id, info] : segments_) {
      if (active_segment_id_ == id) {
        continue;
      }
      const bool all_settled = std::none_of(entries_.begin(), entries_.end(), [id](const Entry& e) {
        return e.position.segment_id == id && e.state == EntryState::pending;
      });
      if (all_settled) {
        removable.push_back(id);
      }
    }
  }
  if (removable.empty()) {
    return Result<void>::success();
  }
  // Callers persist the commit state first (settle) or loaded it from disk (recover), so a settled
  // record disappears only after its settlement is durable.
  for (const auto id : removable) {
    std::string path;
    {
      const std::lock_guard lock(state_mutex_);
      path = segments_.at(id).path;
    }
    if (auto removed = file_system_.remove(path); !removed) {
      return removed;
    }
    const std::lock_guard lock(state_mutex_);
    usage_.used_bytes -= std::min(usage_.used_bytes, segments_.at(id).size);
    segments_.erase(id);
    std::erase_if(index_, [id](const auto& item) { return item.second.segment_id == id; });
    std::erase_if(entries_, [id](const Entry& entry) { return entry.position.segment_id == id; });
  }
  return file_system_.sync_directory(options_.directory);
}

std::uint64_t Spool::marker_slot_bytes() const noexcept {
  return kSegmentHeaderFixedBytes + options_.collector_id.size() +
         record_frame_bytes(0, options_.encryption);
}

bool Spool::fits(std::uint64_t bytes, std::uint64_t keep_free) const {
  const std::lock_guard lock(state_mutex_);
  return usage_.used_bytes + bytes + keep_free <= options_.budget_bytes;
}

Result<void> Spool::sync_active() {
  if (active_ && active_->dirty) {
    if (auto synced = active_->file->sync(); !synced) {
      abandon_active();
      return synced;
    }
    active_->dirty = false;
    last_sync_ = std::chrono::steady_clock::now();
  }
  return Result<void>::success();
}

void Spool::abandon_active() {
  if (active_ && active_->file) {
    static_cast<void>(active_->file->close());
  }
  active_.reset();
  const std::lock_guard lock(state_mutex_);
  active_segment_id_.reset();
}

Result<void> Spool::rotate(std::uint64_t stream_epoch) {
  if (active_) {
    if (auto synced = sync_active(); !synced) {
      return synced;
    }
    const auto closed = active_->file->close();
    active_.reset();
    {
      const std::lock_guard lock(state_mutex_);
      active_segment_id_.reset();
    }
    if (!closed) {
      return closed;
    }
  }
  const std::uint32_t id = next_segment_id_;
  if (id == 0 || id == std::numeric_limits<std::uint32_t>::max()) {
    return Result<void>::failure(Error{ErrorCode::capacity_exceeded,
                                       "segment ID space exhausted; a new spool key is needed"});
  }
  // Persisted before the segment exists: a crash may skip an ID, never reuse one.
  if (auto persisted = persist_counter(id + 1); !persisted) {
    return persisted;
  }
  next_segment_id_ = id + 1;
  auto segment = std::make_unique<ActiveSegment>();
  segment->id = id;
  segment->path = path_of(segment_name(id));
  segment->header.encrypted = options_.encryption;
  segment->header.segment_id = id;
  segment->header.stream_epoch = stream_epoch;
  segment->header.key_id = options_.encryption ? key_id_ : std::array<std::uint8_t, kKeyIdBytes>{};
  if (options_.encryption) {
    auto salt = random_segment_salt();
    if (!salt) {
      return Result<void>::failure(salt.error());
    }
    segment->header.salt = salt.value();
  }
  segment->header.collector_id = options_.collector_id;
  segment->header_bytes = encode_segment_header(segment->header);
  auto file = file_system_.create_file(segment->path, CreateMode::exclusive);
  if (!file) {
    return Result<void>::failure(file.error());
  }
  segment->file = std::move(file).value();
  {
    // Registered and marked active together, so a concurrent trim never removes it.
    const std::lock_guard lock(state_mutex_);
    SegmentInfo info;
    info.path = segment->path;
    info.header = segment->header;
    info.header_bytes = segment->header_bytes;
    info.size = segment->header_bytes.size();
    usage_.used_bytes += info.size;
    segments_.emplace(id, std::move(info));
    active_segment_id_ = id;
  }
  segment->size = segment->header_bytes.size();
  active_ = std::move(segment);
  auto written = active_->file->append(active_->header_bytes);
  if (written) {
    written = active_->file->sync();
  }
  if (written) {
    written = file_system_.sync_directory(options_.directory);
  }
  if (!written) {
    // The segment holds no record; a later trim removes the file.
    abandon_active();
  }
  return written;
}

Result<void> Spool::write_record(const RecordMeta& meta, std::span<const std::uint8_t> payload) {
  const std::uint64_t frame_size = record_frame_bytes(payload.size(), options_.encryption);
  if (!active_ || active_->size + frame_size > options_.segment_bytes ||
      active_->header.stream_epoch != meta.stream_epoch) {
    if (auto rotated = rotate(meta.stream_epoch); !rotated) {
      return rotated;
    }
  }
  auto frame = seal_record(active_->header_bytes, active_->header, key_.get(), active_->next_index,
                           meta, payload);
  if (!frame) {
    return Result<void>::failure(frame.error());
  }
  const std::uint64_t offset = active_->size;
  const Position position{active_->id, active_->next_index};
  auto appended = active_->file->append(frame.value());
  if (!appended) {
    // Count the bytes as used: the file may hold any prefix of the frame.
    const std::lock_guard lock(state_mutex_);
    usage_.used_bytes += frame_size;
    segments_.at(active_->id).size += frame_size;
  }
  if (!appended) {
    abandon_active();
    return appended;
  }
  active_->size += frame_size;
  ++active_->next_index;
  active_->dirty = true;
  const auto now = std::chrono::steady_clock::now();
  if (options_.sync_mode == SyncMode::every_batch || now - last_sync_ >= options_.sync_interval) {
    const std::uint32_t id = active_->id;
    if (auto synced = sync_active(); !synced) {
      const std::lock_guard lock(state_mutex_);
      usage_.used_bytes += frame_size;
      segments_.at(id).size += frame_size;
      return synced;
    }
  }
  const std::lock_guard lock(state_mutex_);
  Entry entry;
  entry.position = position;
  entry.id = meta.id;
  entry.kind = meta.kind;
  entry.offset = offset;
  entry.length = frame_size;
  entry.created_monotonic_ns = meta.created_monotonic_ns;
  entries_.push_back(entry);
  index_.emplace(meta.id, position);
  usage_.used_bytes += frame_size;
  segments_.at(position.segment_id).size += frame_size;
  if (meta.kind == RecordKind::loss_marker) {
    ++usage_.loss_markers_written;
  } else {
    ++usage_.appended_batches;
  }
  return Result<void>::success();
}

Result<void> Spool::write_marker(const RecordMeta& stream, std::uint64_t first, std::uint64_t last,
                                 std::uint32_t batches, std::uint32_t events,
                                 std::uint64_t created) {
  auto id = random_record_id();
  if (!id) {
    return Result<void>::failure(id.error());
  }
  RecordMeta meta;
  meta.kind = RecordKind::loss_marker;
  meta.id = id.value();
  meta.boot_id = stream.boot_id;
  meta.stream_epoch = stream.stream_epoch;
  meta.stream_nonce = stream.stream_nonce;
  meta.first_sequence = first;
  meta.last_sequence = last;
  meta.event_count = events;
  meta.dropped_batches = batches;
  meta.reason = LossReason::spool_budget;
  meta.created_monotonic_ns = created;
  return write_record(meta, {});
}

RecordMeta Spool::stream_of(const DropEpisode& episode) {
  RecordMeta stream;
  stream.boot_id = episode.boot_id;
  stream.stream_epoch = episode.stream_epoch;
  stream.stream_nonce = episode.stream_nonce;
  return stream;
}

Result<std::uint32_t> Spool::close_episode() {
  DropEpisode& episode = episode_;
  std::uint32_t written = 0;
  std::optional<Error> failure;
  bool ledger_changed = false;
  if (episode.open && episode.pending_batches > 0) {
    // The marker slot kept free for this purpose always fits unless the budget shrank.
    if (fits(marker_slot_bytes(), 0)) {
      auto marker = write_marker(stream_of(episode), episode.first_sequence, episode.last_sequence,
                                 episode.pending_batches, episode.pending_events,
                                 episode.created_monotonic_ns);
      if (marker) {
        written = 1;
      } else {
        failure = marker.error();
      }
    }
    if (written == 0) {
      {
        const std::lock_guard lock(state_mutex_);
        ++usage_.loss_markers_unwritten;
      }
      // P-1: the range no marker recorded is kept in the ledger, so it survives a restart.
      ledger_changed = record_unmarked(episode);
    }
  }
  episode.pending_batches = 0;
  episode.pending_events = 0;
  // The file may still hold the episode's range as pending: rewrite it without (the marker now
  // records it) or with it as a closed entry.
  if (ledger_changed || ledger_holds_pending_ || ledger_dirty_) {
    // When no marker recorded the range, the ledger is now its only record.
    if (ledger_changed) {
      persist_ledger_retrying(false);
    } else {
      persist_ledger(false);
    }
  }
  if (failure) {
    return Result<std::uint32_t>::failure(*failure);
  }
  return Result<std::uint32_t>::success(written);
}

Result<void> Spool::load_ledger() {
  const std::string path = path_of(std::string(kLedgerFile));
  auto status = file_system_.status(path);
  if (!status) {
    return Result<void>::failure(status.error());
  }
  if (!status.value().exists) {
    return Result<void>::success();
  }
  auto bytes =
      file_system_.read_file(path, kLedgerHeaderBytes + kMaxLedgerEntries * kLedgerEntryBytes + 32);
  if (!bytes) {
    return Result<void>::failure(bytes.error());
  }
  // An invalid ledger is kept in quarantine/ (within its bound) and replaced by the next write.
  const auto reset = [&] {
    usage_.loss_ledger_reset = true;
    quarantine_copy(std::string(kLedgerFile) + "-" + std::to_string(next_segment_id_),
                    bytes.value());
    return Result<void>::success();
  };
  const auto content = checked_content(kLedgerLabel, bytes.value());
  if (!content) {
    return reset();
  }
  ByteReader reader(*content);
  const auto magic = reader.array<kLedgerMagic.size()>();
  const auto major = reader.u16();
  static_cast<void>(reader.u16());
  const auto key_id = reader.array<kKeyIdBytes>();
  const auto count = reader.u32();
  if (!reader.ok() || magic != kLedgerMagic) {
    return reset();
  }
  if (major > kStateFileMajor) {
    return Result<void>::failure(
        Error{ErrorCode::not_supported, "the loss ledger was written by a newer major format"});
  }
  if (major != kStateFileMajor || key_id != key_id_ || count > kMaxLedgerEntries ||
      reader.remaining() != std::uint64_t{count} * kLedgerEntryBytes) {
    return reset();
  }
  std::vector<LedgerEntry> entries;
  entries.reserve(count);
  for (std::uint32_t index = 0; index < count; ++index) {
    LedgerEntry entry;
    entry.boot_id = BootId(reader.array<BootId::kByteLength>());
    entry.stream_epoch = reader.u64();
    entry.stream_nonce = reader.array<kStreamNonceBytes>();
    entry.first_sequence = reader.u64();
    entry.last_sequence = reader.u64();
    entry.batches = reader.u32();
    entry.events = reader.u32();
    entry.created_monotonic_ns = reader.u64();
    if (!reader.ok() || entry.first_sequence == 0 || entry.first_sequence > entry.last_sequence ||
        entry.batches == 0) {
      return reset();
    }
    entries.push_back(entry);
  }
  ledger_ = std::move(entries);
  note_ledger_size();
  return Result<void>::success();
}

void Spool::persist_ledger_retrying(bool with_pending) {
  persist_ledger(with_pending);
  if (ledger_dirty_) {
    persist_ledger(with_pending);
  }
}

void Spool::persist_ledger(bool with_pending) {
  std::vector<const LedgerEntry*> entries;
  entries.reserve(ledger_.size() + 1);
  for (const auto& entry : ledger_) {
    entries.push_back(&entry);
  }
  LedgerEntry pending;
  const bool include_pending = with_pending && episode_.open && episode_.pending_batches > 0 &&
                               entries.size() < kMaxLedgerEntries;
  if (include_pending) {
    pending.boot_id = episode_.boot_id;
    pending.stream_epoch = episode_.stream_epoch;
    pending.stream_nonce = episode_.stream_nonce;
    pending.first_sequence = episode_.first_sequence;
    pending.last_sequence = episode_.last_sequence;
    pending.batches = episode_.pending_batches;
    pending.events = episode_.pending_events;
    pending.created_monotonic_ns = episode_.created_monotonic_ns;
    entries.push_back(&pending);
  }
  ByteWriter out;
  out.raw(kLedgerMagic);
  out.u16(kStateFileMajor);
  out.u16(kStateFileMinor);
  out.raw(key_id_);
  out.u32(static_cast<std::uint32_t>(entries.size()));
  for (const LedgerEntry* entry : entries) {
    out.raw(entry->boot_id.bytes());
    out.u64(entry->stream_epoch);
    out.raw(entry->stream_nonce);
    out.u64(entry->first_sequence);
    out.u64(entry->last_sequence);
    out.u32(entry->batches);
    out.u32(entry->events);
    out.u64(entry->created_monotonic_ns);
  }
  last_ledger_write_ = std::chrono::steady_clock::now();
  const auto bytes = with_checksum(kLedgerLabel, std::move(out).take());
  if (!bytes || !write_atomically(std::string(kLedgerFile), *bytes)) {
    ledger_dirty_ = true;
    const std::lock_guard lock(state_mutex_);
    ++usage_.loss_ledger_write_failures;
    return;
  }
  ledger_dirty_ = false;
  ledger_holds_pending_ = include_pending;
}

bool Spool::record_unmarked(const DropEpisode& episode) {
  // Contiguous ranges of one stream merge; anything else is a new entry, so no entry ever claims a
  // sequence that was stored.
  if (!ledger_.empty()) {
    LedgerEntry& last = ledger_.back();
    if (last.boot_id == episode.boot_id && last.stream_epoch == episode.stream_epoch &&
        last.stream_nonce == episode.stream_nonce &&
        last.last_sequence != std::numeric_limits<std::uint64_t>::max() &&
        last.last_sequence + 1 == episode.first_sequence) {
      constexpr std::uint32_t kMaxCount = std::numeric_limits<std::uint32_t>::max();
      last.last_sequence = episode.last_sequence;
      last.batches = static_cast<std::uint32_t>(std::min<std::uint64_t>(
          kMaxCount, std::uint64_t{last.batches} + episode.pending_batches));
      last.events = static_cast<std::uint32_t>(
          std::min<std::uint64_t>(kMaxCount, std::uint64_t{last.events} + episode.pending_events));
      return true;
    }
  }
  if (ledger_.size() >= kMaxLedgerEntries) {
    const std::lock_guard lock(state_mutex_);
    ++usage_.loss_ledger_overflow;
    return false;
  }
  LedgerEntry entry;
  entry.boot_id = episode.boot_id;
  entry.stream_epoch = episode.stream_epoch;
  entry.stream_nonce = episode.stream_nonce;
  entry.first_sequence = episode.first_sequence;
  entry.last_sequence = episode.last_sequence;
  entry.batches = episode.pending_batches;
  entry.events = episode.pending_events;
  entry.created_monotonic_ns = episode.created_monotonic_ns;
  ledger_.push_back(entry);
  note_ledger_size();
  return true;
}

std::uint32_t Spool::replay_ledger() {
  std::uint32_t written = 0;
  const std::uint64_t slot = marker_slot_bytes();
  while (!ledger_.empty() && fits(slot, 2 * slot + options_.terminal_reserve_bytes)) {
    const LedgerEntry& entry = ledger_.front();
    RecordMeta stream;
    stream.boot_id = entry.boot_id;
    stream.stream_epoch = entry.stream_epoch;
    stream.stream_nonce = entry.stream_nonce;
    if (!write_marker(stream, entry.first_sequence, entry.last_sequence, entry.batches,
                      entry.events, entry.created_monotonic_ns)) {
      break;  // kept; tried again on the next append or flush
    }
    ledger_.erase(ledger_.begin());
    ++written;
    const std::lock_guard lock(state_mutex_);
    ++usage_.loss_ledger_markers_written;
  }
  if (written > 0) {
    note_ledger_size();
    // A crash before this write replays the marker again; the receiver counts the second copy as
    // a duplicate of the range it already holds.
    persist_ledger(ledger_holds_pending_);
  }
  return written;
}

void Spool::note_ledger_size() {
  const std::lock_guard lock(state_mutex_);
  usage_.loss_ledger_entries = ledger_.size();
}

Result<AppendResult> Spool::append(const BatchInput& batch) {
  const std::lock_guard writer(writer_mutex_);
  if (closed_) {
    return fail<AppendResult>(ErrorCode::closed, "the spool is closed");
  }
  if (batch.payload.size() > options_.max_payload_bytes) {
    return fail<AppendResult>(ErrorCode::invalid_argument, "batch payload exceeds the limit");
  }
  if (batch.first_sequence > batch.last_sequence) {
    return fail<AppendResult>(ErrorCode::invalid_argument, "batch sequence range is inverted");
  }
  {
    const std::lock_guard lock(state_mutex_);
    if (index_.contains(batch.batch_id)) {
      return fail<AppendResult>(ErrorCode::invalid_argument, "batch ID already in the spool");
    }
  }
  AppendResult result;
  if (ledger_dirty_) {
    persist_ledger(ledger_holds_pending_);
  }
  result.markers_written += replay_ledger();
  // A drop episode belongs to one stream; a batch of another stream ends it. A marker that cannot
  // be written is counted in loss_markers_unwritten and does not stop the batch.
  if (episode_.open &&
      (episode_.stream_epoch != batch.stream_epoch || episode_.boot_id != batch.boot_id ||
       episode_.stream_nonce != batch.stream_nonce)) {
    auto closed = close_episode();
    episode_.open = false;
    result.markers_written += closed ? closed.value() : 0;
  }
  const std::uint64_t slot = marker_slot_bytes();
  // Conservative: a rotation (one more segment header) is always assumed.
  const std::uint64_t needed = record_frame_bytes(batch.payload.size(), options_.encryption) +
                               kSegmentHeaderFixedBytes + options_.collector_id.size();
  const std::uint64_t closing = episode_.open && episode_.pending_batches > 0 ? slot : 0;
  // DC-SEN-036: only the collector's final records may use the terminal reserve.
  const std::uint64_t reserve = batch.terminal ? 0 : options_.terminal_reserve_bytes;
  if (fits(closing + needed, 2 * slot + reserve)) {
    if (episode_.open) {
      auto closed = close_episode();
      episode_.open = false;
      result.markers_written += closed ? closed.value() : 0;
    }
    RecordMeta meta;
    meta.kind = RecordKind::batch;
    meta.id = batch.batch_id;
    meta.boot_id = batch.boot_id;
    meta.stream_epoch = batch.stream_epoch;
    meta.stream_nonce = batch.stream_nonce;
    meta.first_sequence = batch.first_sequence;
    meta.last_sequence = batch.last_sequence;
    meta.event_count = batch.event_count;
    meta.created_monotonic_ns = batch.created_monotonic_ns;
    if (auto written = write_record(meta, batch.payload); !written) {
      return propagate<AppendResult>(written.error());
    }
    if (batch.terminal) {
      const std::lock_guard lock(state_mutex_);
      ++usage_.terminal_batches_stored;
    }
    result.outcome = AppendOutcome::stored;
    return Result<AppendResult>::success(result);
  }
  auto dropped = drop(batch);
  if (dropped) {
    dropped.value().markers_written += result.markers_written;
  }
  return dropped;
}

// Counts a dropped batch and records it in the drop episode (writer thread).
Result<AppendResult> Spool::drop(const BatchInput& batch) {
  {
    const std::lock_guard lock(state_mutex_);
    ++usage_.dropped_batches;
    usage_.dropped_events += batch.event_count;
    if (batch.terminal) {
      ++usage_.terminal_batches_dropped;
    }
  }
  AppendResult result;
  result.outcome = AppendOutcome::dropped;
  const std::uint64_t slot = marker_slot_bytes();
  const std::uint64_t reserve = batch.terminal ? 0 : options_.terminal_reserve_bytes;
  if (!episode_.open) {
    episode_ = DropEpisode{};
    episode_.open = true;
    episode_.boot_id = batch.boot_id;
    episode_.stream_epoch = batch.stream_epoch;
    episode_.stream_nonce = batch.stream_nonce;
    // The opening marker is persisted at once and uses one of the two slots kept free; the other
    // stays free for the closing marker.
    if (fits(slot, slot + reserve) &&
        write_marker(stream_of(episode_), batch.first_sequence, batch.last_sequence, 1,
                     batch.event_count, batch.created_monotonic_ns)) {
      ++result.markers_written;
      return Result<AppendResult>::success(result);
    }
    // No opening marker: the batch joins the episode's pending range instead, so a closing marker
    // written later still covers it.
    const std::lock_guard lock(state_mutex_);
    ++usage_.loss_markers_unwritten;
  }
  if (episode_.pending_batches == 0) {
    episode_.first_sequence = batch.first_sequence;
    episode_.created_monotonic_ns = batch.created_monotonic_ns;
  }
  constexpr std::uint32_t kMaxCount = std::numeric_limits<std::uint32_t>::max();
  episode_.pending_batches = std::min(kMaxCount - 1, episode_.pending_batches) + 1;
  episode_.pending_events = static_cast<std::uint32_t>(std::min<std::uint64_t>(
      kMaxCount, std::uint64_t{episode_.pending_events} + batch.event_count));
  episode_.last_sequence = batch.last_sequence;
  // P-1: the unmarked range is written to the ledger at most once per interval, so a crash loses
  // the drops since the last write. They leave a gap at the receiver only if later batches of the
  // same stream are delivered; after a crash the stream ends and they leave no trace (L12). A
  // failed write is retried once at once (C1).
  const auto now = std::chrono::steady_clock::now();
  if (!last_ledger_write_ || now - *last_ledger_write_ >= kLedgerInterval) {
    persist_ledger_retrying(true);
  }
  return Result<AppendResult>::success(result);
}

Result<std::vector<SpoolRecord>> Spool::read_pending(SpoolCursor& cursor, std::size_t max_records) {
  struct Wanted {
    Position position;
    std::uint64_t offset{0};
    std::uint64_t length{0};
    std::string path;
    Bytes header_bytes;
    SegmentHeader header;
  };
  std::vector<Wanted> wanted;
  {
    const std::lock_guard lock(state_mutex_);
    for (const auto& entry : entries_) {
      if (wanted.size() >= max_records) {
        break;
      }
      if ((cursor.after && entry.position <= *cursor.after) || entry.state != EntryState::pending) {
        continue;
      }
      const auto& segment = segments_.at(entry.position.segment_id);
      wanted.push_back(Wanted{entry.position, entry.offset, entry.length, segment.path,
                              segment.header_bytes, segment.header});
    }
  }
  std::vector<SpoolRecord> records;
  records.reserve(wanted.size());
  for (const auto& item : wanted) {
    auto bytes = file_system_.read_range(item.path, item.offset, item.length);
    if (!bytes) {
      return propagate<std::vector<SpoolRecord>>(bytes.error());
    }
    const auto frame =
        next_record_frame(bytes.value(), kMaxRecordPayloadBytes, item.header.encrypted);
    const SpoolKey* key = item.header.key_id == key_id_ ? key_.get() : nullptr;
    auto opened = open_record(item.header_bytes, item.header, key, frame);
    cursor.after = item.position;
    if (!opened || frame.record_index != item.position.record_index) {
      // Changed on disk since recovery: never sent.
      const std::lock_guard lock(state_mutex_);
      const auto found = std::lower_bound(
          entries_.begin(), entries_.end(), item.position,
          [](const Entry& entry, const Position& position) { return entry.position < position; });
      if (found != entries_.end() && found->position == item.position) {
        found->state = EntryState::unauthenticated;
        index_.erase(found->id);
      }
      ++usage_.unauthenticated_records;
      continue;
    }
    records.push_back(
        SpoolRecord{item.position, opened.value().meta, std::move(opened.value().payload)});
  }
  return Result<std::vector<SpoolRecord>>::success(std::move(records));
}

Result<AckOutcome> Spool::settle(const RecordId& id, EntryState state) {
  {
    const std::lock_guard lock(state_mutex_);
    const auto found_id = index_.find(id);
    if (found_id == index_.end()) {
      return Result<AckOutcome>::success(AckOutcome::unknown_record);
    }
    const auto found = std::lower_bound(
        entries_.begin(), entries_.end(), found_id->second,
        [](const Entry& entry, const Position& position) { return entry.position < position; });
    if (found == entries_.end() || found->position != found_id->second) {
      return Result<AckOutcome>::success(AckOutcome::unknown_record);
    }
    if (found->state != EntryState::pending) {
      return Result<AckOutcome>::success(AckOutcome::already_settled);
    }
    found->state = state;
    if (state == EntryState::quarantined) {
      ++usage_.rejected_records;
    } else {
      ++usage_.durable_acks;
    }
  }
  if (auto persisted = persist_commit_state(); !persisted) {
    // Not durable: back to pending, so a retried acknowledgment persists it again.
    const std::lock_guard lock(state_mutex_);
    const auto found = index_.find(id);
    if (found != index_.end()) {
      const auto entry = std::lower_bound(
          entries_.begin(), entries_.end(), found->second,
          [](const Entry& item, const Position& position) { return item.position < position; });
      if (entry != entries_.end() && entry->position == found->second) {
        entry->state = EntryState::pending;
        auto& counter =
            state == EntryState::quarantined ? usage_.rejected_records : usage_.durable_acks;
        --counter;
      }
    }
    return propagate<AckOutcome>(persisted.error());
  }
  // The acknowledgment is durable from here on; a failed trim is retried by the next one and at
  // the next open, and never turns an applied acknowledgment into an error.
  static_cast<void>(trim());
  return Result<AckOutcome>::success(AckOutcome::applied);
}

Result<AckOutcome> Spool::acknowledge(const RecordId& id, bool durable) {
  const std::lock_guard commit(commit_mutex_);
  if (durable) {
    return settle(id, EntryState::settled);
  }
  const std::lock_guard lock(state_mutex_);
  const auto found = index_.find(id);
  if (found == index_.end()) {
    return Result<AckOutcome>::success(AckOutcome::unknown_record);
  }
  ++usage_.non_durable_acks;
  return Result<AckOutcome>::success(AckOutcome::applied);
}

Result<AckOutcome> Spool::quarantine(const RecordId& id) {
  const std::lock_guard commit(commit_mutex_);
  return settle(id, EntryState::quarantined);
}

Result<void> Spool::flush() {
  const std::lock_guard writer(writer_mutex_);
  if (closed_) {
    return Result<void>::failure(Error{ErrorCode::closed, "the spool is closed"});
  }
  auto closed = close_episode();
  if (!closed) {
    return Result<void>::failure(closed.error());
  }
  static_cast<void>(replay_ledger());
  if (ledger_dirty_) {
    persist_ledger(false);
  }
  return sync_active();
}

Result<void> Spool::close() {
  auto flushed = flush();
  const std::lock_guard writer(writer_mutex_);
  if (closed_) {
    return flushed;
  }
  closed_ = true;
  Result<void> result = std::move(flushed);
  if (active_) {
    auto closed = active_->file->close();
    active_.reset();
    const std::lock_guard lock(state_mutex_);
    active_segment_id_.reset();
    if (result && !closed) {
      result = std::move(closed);
    }
  }
  // C2: the marker says closed only when this run left nothing behind without a durable record:
  // the flush and the segment close succeeded and no loss range is held in memory alone. Otherwise
  // it stays open and the next open reports the run as unclean. A failed write leaves it open too
  // (or, after a rename that was not made durable, possibly open): never a false clean end.
  if (result && !ledger_dirty_) {
    if (auto marked = persist_run_marker(kRunClosed); !marked) {
      const std::lock_guard lock(state_mutex_);
      ++usage_.run_marker_write_failures;
      return marked;
    }
  }
  return result;
}

SpoolUsage Spool::usage() const {
  const std::lock_guard lock(state_mutex_);
  SpoolUsage usage = usage_;
  usage.terminal_reserve_bytes = options_.terminal_reserve_bytes;
  usage.segments = static_cast<std::uint32_t>(segments_.size());
  for (const auto& entry : entries_) {
    if (entry.state != EntryState::pending) {
      continue;
    }
    ++usage.pending_records;
    usage.pending_bytes += entry.length;
    if (!usage.oldest_pending_created_monotonic_ns ||
        entry.created_monotonic_ns < *usage.oldest_pending_created_monotonic_ns) {
      usage.oldest_pending_created_monotonic_ns = entry.created_monotonic_ns;
    }
  }
  return usage;
}

}  // namespace agentforge::sensor::spool
