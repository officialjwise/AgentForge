#include "agentforge/forensics/segmented_log.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/object_store.hpp"

namespace agentforge::forensics {
namespace {

using evidence::ledger::LinkCheck;

constexpr std::string_view kExtension = ".jsonl";
constexpr std::size_t kMinNumberDigits = 6;
constexpr std::uint32_t kOwnerWrite = 0200;
constexpr std::size_t kReadBytes = 1U << 20U;

// The number in "<prefix>000001.jsonl", or nullopt for any other name.
[[nodiscard]] std::optional<std::uint64_t> segment_number(std::string_view name,
                                                          std::string_view prefix) {
  if (!name.starts_with(prefix) || !name.ends_with(kExtension) ||
      name.size() < prefix.size() + kMinNumberDigits + kExtension.size()) {
    return std::nullopt;
  }
  name.remove_prefix(prefix.size());
  name.remove_suffix(kExtension.size());
  const auto significant = name.find_first_not_of('0');
  if (significant == std::string_view::npos ||
      (significant > 0 && name.size() != kMinNumberDigits)) {
    return std::nullopt;
  }
  const auto number = evidence::parse_decimal_u64(name.substr(significant));
  return number ? std::optional(number.value()) : std::nullopt;
}

[[nodiscard]] std::string at(std::uint64_t segment, std::uint64_t offset) {
  return "segment " + std::to_string(segment) + ", byte " + std::to_string(offset);
}

// An entry whose own two hashes follow from its content. Its place in the chain is not looked at.
[[nodiscard]] VaultResult<bool> is_consistent(LogKind kind, const LogEntry& entry) {
  const auto body = evidence::ledger::body_hash(kind, entry.body);
  if (!body) {
    return VaultResult<bool>::success(false);
  }
  const auto whole = evidence::ledger::entry_hash(kind, entry.prev_entry_hash, entry.body_hash);
  if (!whole) {
    return VaultResult<bool>::failure(
        vault_error(VaultErrorCode::internal_error, "entry hash", whole.error()));
  }
  return VaultResult<bool>::success(body.value() == entry.body_hash &&
                                    whole.value() == entry.entry_hash);
}

}  // namespace

std::string_view to_string(TailDamage::Kind kind) noexcept {
  return kind == TailDamage::Kind::partial_line ? "partial_line" : "invalid_line";
}

VaultResult<std::unique_ptr<SegmentedLog>> SegmentedLog::open(VaultFileSystem& files,
                                                              LogOptions options,
                                                              const EntryVisitor& visitor) {
  using Opened = VaultResult<std::unique_ptr<SegmentedLog>>;
  if (options.segment_bytes == 0 ||
      evidence::ledger::is_signed(options.kind) != (options.key != nullptr)) {
    return vault_fail<std::unique_ptr<SegmentedLog>>(VaultErrorCode::invalid_argument,
                                                     "log options");
  }
  auto start = evidence::ledger::empty_log(options.log_id);
  if (!start) {
    return Opened::failure(
        vault_error(VaultErrorCode::invalid_argument, "log identity", start.error()));
  }
  // The constructor is private, so make_unique cannot be used.
  std::unique_ptr<SegmentedLog> log(new SegmentedLog(files, std::move(options), start.value()));
  if (auto named = log->check_segment_names(); !named) {
    return Opened::failure(std::move(named).error());
  }
  const auto& known_heads = log->options_.known_heads;
  const auto check_known = [&](const StoredEntry& stored) {
    for (const auto& known : known_heads) {
      if (known.position == stored.entry.position && known.entry_hash != stored.entry.entry_hash) {
        return vault_fail<void>(VaultErrorCode::log_corrupt,
                                log->options_.log_id + ": entry " + std::to_string(known.position) +
                                    " is not the one a checkpoint names");
      }
    }
    return visitor ? visitor(stored) : VaultResult<void>::success();
  };
  if (auto read = log->read_new_entries(check_known); !read) {
    return Opened::failure(std::move(read).error());
  }
  for (const auto& known : known_heads) {
    if (known.position > log->head_.position) {
      return vault_fail<std::unique_ptr<SegmentedLog>>(
          VaultErrorCode::log_truncated, log->options_.log_id + ": ends at entry " +
                                             std::to_string(log->head_.position) + ", and entry " +
                                             std::to_string(known.position) + " was there");
    }
  }
  return Opened::success(std::move(log));
}

std::string SegmentedLog::segment_path(std::uint64_t segment) const {
  std::string number = std::to_string(segment);
  if (number.size() < kMinNumberDigits) {
    number.insert(0, kMinNumberDigits - number.size(), '0');
  }
  return options_.directory + "/" + options_.file_prefix + number + std::string(kExtension);
}

// The segments present are 1 to n. A missing one means that entries are gone, which the chain
// would show only for the segments after it.
VaultResult<void> SegmentedLog::check_segment_names() const {
  auto names = files_->list(options_.directory);
  if (!names) {
    return VaultResult<void>::failure(std::move(names).error());
  }
  std::vector<std::uint64_t> numbers;
  for (const auto& name : names.value()) {
    if (const auto number = segment_number(name, options_.file_prefix)) {
      numbers.push_back(*number);
    }
  }
  std::ranges::sort(numbers);
  for (std::size_t index = 0; index < numbers.size(); ++index) {
    if (numbers[index] != index + 1) {
      return vault_fail<void>(
          VaultErrorCode::log_corrupt,
          options_.log_id + ": segment " + std::to_string(index + 1) + " is missing");
    }
  }
  return VaultResult<void>::success();
}

VaultResult<void> SegmentedLog::refresh(const EntryVisitor& visitor) {
  if (stopped_) {
    return vault_fail<void>(VaultErrorCode::writer_stopped, options_.log_id);
  }
  auto read = read_new_entries(visitor);
  stopped_ = !read;
  return read;
}

// From the verified position on: the rest of the current segment, then every later one.
VaultResult<void> SegmentedLog::read_new_entries(const EntryVisitor& visitor) {
  while (!damage_.has_value()) {
    auto next = files_->status(segment_path(segment_ + 1));
    if (!next) {
      return VaultResult<void>::failure(std::move(next).error());
    }
    if (segment_ > 0) {
      // Read after looking for the next segment: a segment that has a successor no longer grows.
      auto current = files_->status(segment_path(segment_));
      if (!current) {
        return VaultResult<void>::failure(std::move(current).error());
      }
      const auto& status = current.value();
      if (!status.is_regular || status.size < size_) {
        return vault_fail<void>(VaultErrorCode::log_changed,
                                options_.log_id + ": " + at(segment_, status.size));
      }
      sealed_ = (status.permissions & kOwnerWrite) == 0;
      const bool open_end = !sealed_ && !next.value().exists;
      if (auto read = read_segment(status.size, open_end, visitor); !read) {
        return read;
      }
    }
    if (!next.value().exists || damage_.has_value()) {
      break;
    }
    if (!next.value().is_regular) {
      return vault_fail<void>(VaultErrorCode::log_corrupt,
                              options_.log_id + ": a segment is not a regular file");
    }
    sealed_bytes_ += size_;
    segment_ += 1;
    size_ = 0;
    sealed_ = false;
    directory_synced_ = false;
    file_.reset();
  }
  return VaultResult<void>::success();
}

VaultResult<void> SegmentedLog::read_segment(std::uint64_t file_size, bool last_and_open,
                                             const EntryVisitor& visitor) {
  const std::string path = segment_path(segment_);
  std::string buffer;
  std::uint64_t read_to = size_;
  while (read_to < file_size && !damage_.has_value()) {
    const auto wanted =
        static_cast<std::size_t>(std::min<std::uint64_t>(kReadBytes, file_size - read_to));
    auto chunk = files_->read_range(path, read_to, wanted);
    if (!chunk) {
      return VaultResult<void>::failure(std::move(chunk).error());
    }
    if (chunk.value().size() != wanted) {
      return vault_fail<void>(VaultErrorCode::log_changed,
                              options_.log_id + ": " + at(segment_, read_to));
    }
    buffer.append(chunk.value().begin(), chunk.value().end());
    read_to += wanted;

    std::size_t start = 0;
    for (auto end = buffer.find('\n'); end != std::string::npos && !damage_.has_value();
         end = buffer.find('\n', start)) {
      const bool is_last = read_to == file_size && end + 1 == buffer.size();
      const auto line = std::string_view(buffer).substr(start, end - start);
      if (auto accepted = accept_line(line, last_and_open && is_last, visitor); !accepted) {
        return accepted;
      }
      start = end + 1;
    }
    buffer.erase(0, start);
    if (buffer.size() > evidence::kMaxDocumentBytes) {
      break;  // Longer than any entry: whatever follows, this is not one.
    }
  }
  if (damage_.has_value() || buffer.empty()) {
    return VaultResult<void>::success();
  }
  if (!last_and_open || read_to != file_size) {
    return vault_fail<void>(VaultErrorCode::log_corrupt,
                            options_.log_id + ": " + at(segment_, size_));
  }
  damage_ = TailDamage{.kind = TailDamage::Kind::partial_line,
                       .segment = segment_,
                       .offset = size_,
                       .bytes = buffer.size()};
  return VaultResult<void>::success();
}

VaultResult<std::optional<StoredEntry>> SegmentedLog::check_line(std::string_view line,
                                                                 std::uint64_t offset) const {
  using Outcome = VaultResult<std::optional<StoredEntry>>;
  auto corrupt = [&](std::string_view what) {
    return vault_fail<std::optional<StoredEntry>>(
        VaultErrorCode::log_corrupt,
        options_.log_id + ": " + at(segment_, offset) + ": " + std::string(what));
  };
  auto entry = evidence::ledger::decode_entry(options_.kind, line);
  if (!entry) {
    return Outcome::success(std::optional<StoredEntry>());
  }
  auto consistent = is_consistent(options_.kind, entry.value());
  if (!consistent) {
    return Outcome::failure(std::move(consistent).error());
  }
  if (!consistent.value()) {
    return Outcome::success(std::optional<StoredEntry>());
  }
  // From here on the line is whole. If it does not fit, no interrupted write explains it.
  const auto link =
      evidence::ledger::check_entry(options_.kind, options_.log_id, head_, entry.value());
  if (!link) {
    return Outcome::failure(
        vault_error(VaultErrorCode::internal_error, "entry check", link.error()));
  }
  if (link.value() != LinkCheck::ok) {
    return corrupt(evidence::ledger::to_string(link.value()));
  }
  if (options_.key != nullptr) {
    const auto valid = evidence::ledger::verify_entry_signature(
        options_.kind, entry.value(), options_.key->key_id, options_.key->public_key);
    if (!valid) {
      return Outcome::failure(
          vault_error(VaultErrorCode::internal_error, "signature check", valid.error()));
    }
    if (!valid.value()) {
      return corrupt("signature_invalid");
    }
  }
  return Outcome::success(StoredEntry{
      .entry = std::move(entry).value(),
      .location = EntryLocation{.segment = segment_, .offset = offset, .length = line.size()}});
}

VaultResult<void> SegmentedLog::accept_line(std::string_view line, bool ends_open_segment,
                                            const EntryVisitor& visitor) {
  auto outcome = check_line(line, size_);
  if (!outcome) {
    return VaultResult<void>::failure(std::move(outcome).error());
  }
  const auto& line_entry = outcome.value();
  if (!line_entry.has_value()) {
    if (!ends_open_segment) {
      return vault_fail<void>(VaultErrorCode::log_corrupt,
                              options_.log_id + ": " + at(segment_, size_) + ": not a valid entry");
    }
    damage_ = TailDamage{.kind = TailDamage::Kind::invalid_line,
                         .segment = segment_,
                         .offset = size_,
                         .bytes = line.size() + 1};
    return VaultResult<void>::success();
  }
  const auto& stored = *line_entry;
  if (auto kept = remember(line, segment_, size_); !kept) {
    return kept;
  }
  if (visitor) {
    if (auto visited = visitor(stored); !visited) {
      return visited;
    }
  }
  head_ = stored.entry.head();
  size_ += line.size() + 1;
  return VaultResult<void>::success();
}

// Makes the current segment writable: the first one, or a new one after a full or sealed one.
VaultResult<void> SegmentedLog::prepare_segment() {
  const bool full = segment_ > 0 && size_ >= options_.segment_bytes;
  if (full && !sealed_) {
    // A sealed segment is never flushed again, so everything in it is durable first.
    if (auto synced = flush(); !synced) {
      return synced;
    }
    if (auto sealed = files_->seal(segment_path(segment_)); !sealed) {
      return sealed;
    }
    sealed_ = true;
  }
  if (segment_ == 0 || sealed_) {
    file_.reset();
    auto created = files_->create_file(segment_path(segment_ + 1));
    if (!created) {
      return VaultResult<void>::failure(std::move(created).error());
    }
    if (auto synced = files_->sync_directory(options_.directory); !synced) {
      return synced;
    }
    file_ = std::move(created).value();
    sealed_bytes_ += size_;
    segment_ += 1;
    size_ = 0;
    sealed_ = false;
    directory_synced_ = true;
    return VaultResult<void>::success();
  }
  return open_segment();
}

VaultResult<void> SegmentedLog::open_segment() {
  if (file_ == nullptr) {
    auto opened = files_->open_append(segment_path(segment_));
    if (!opened) {
      return VaultResult<void>::failure(std::move(opened).error());
    }
    file_ = std::move(opened).value();
  }
  return VaultResult<void>::success();
}

// Makes every entry read or written so far durable, whoever wrote it, and the segment's name with
// it. A segment is flushed before it is sealed, so only the newest one can hold anything else.
VaultResult<void> SegmentedLog::flush() {
  if (synced_head_ == head_) {
    return VaultResult<void>::success();
  }
  if (!sealed_) {
    if (auto opened = open_segment(); !opened) {
      return opened;
    }
    if (auto synced = file_->sync(); !synced) {
      return synced;
    }
  }
  if (!directory_synced_) {
    if (auto synced = files_->sync_directory(options_.directory); !synced) {
      return synced;
    }
    directory_synced_ = true;
  }
  synced_head_ = head_;
  return VaultResult<void>::success();
}

VaultResult<LogEntry> SegmentedLog::build_entry(const LogHead& head,
                                                evidence::JsonValue body) const {
  auto entry = evidence::ledger::next_entry(options_.kind, options_.log_id, head, std::move(body));
  if (entry && options_.key != nullptr) {
    entry = evidence::ledger::sign_entry(options_.kind, std::move(entry).value(),
                                         options_.key->private_key);
  }
  if (!entry) {
    return VaultResult<LogEntry>::failure(
        vault_error(VaultErrorCode::invalid_argument, "log entry", entry.error()));
  }
  return VaultResult<LogEntry>::success(std::move(entry).value());
}

VaultResult<std::vector<StoredEntry>> SegmentedLog::append(
    std::vector<evidence::JsonValue> bodies) {
  using Appended = VaultResult<std::vector<StoredEntry>>;
  if (damage_.has_value()) {
    return vault_fail<std::vector<StoredEntry>>(VaultErrorCode::log_tail_damaged, options_.log_id);
  }
  if (stopped_) {
    return vault_fail<std::vector<StoredEntry>>(VaultErrorCode::writer_stopped, options_.log_id);
  }
  if (bodies.empty()) {
    return Appended::success({});
  }
  // Everything that can fail without touching the disk comes first.
  std::vector<StoredEntry> entries;
  entries.reserve(bodies.size());
  std::string text;
  LogHead head = head_;
  for (auto& body : bodies) {
    auto entry = build_entry(head, std::move(body));
    if (!entry) {
      return Appended::failure(std::move(entry).error());
    }
    const auto line = evidence::ledger::encode_entry(options_.kind, entry.value());
    if (!line) {
      return Appended::failure(
          vault_error(VaultErrorCode::invalid_argument, "log line", line.error()));
    }
    head = entry.value().head();
    entries.push_back(StoredEntry{
        .entry = std::move(entry).value(),
        .location =
            EntryLocation{.segment = 0, .offset = text.size(), .length = line.value().size()}});
    text += line.value();
    text += '\n';
  }

  stopped_ = true;  // Until the write has succeeded.
  if (auto prepared = prepare_segment(); !prepared) {
    return Appended::failure(std::move(prepared).error());
  }
  auto status = file_->status();
  if (!status) {
    return Appended::failure(std::move(status).error());
  }
  if (status.value().size != size_) {
    return vault_fail<std::vector<StoredEntry>>(
        VaultErrorCode::log_changed, options_.log_id + ": " + at(segment_, status.value().size));
  }
  if (auto written = file_->append(evidence::as_bytes(text)); !written) {
    return Appended::failure(std::move(written).error());
  }
  for (auto& stored : entries) {
    const auto line =
        std::string_view(text).substr(static_cast<std::size_t>(stored.location.offset),
                                      static_cast<std::size_t>(stored.location.length));
    stored.location.segment = segment_;
    stored.location.offset += size_;
    if (auto kept = remember(line, segment_, stored.location.offset); !kept) {
      return Appended::failure(std::move(kept).error());
    }
  }
  stopped_ = false;
  size_ += text.size();
  head_ = head;
  return Appended::success(std::move(entries));
}

VaultResult<void> SegmentedLog::sync() {
  if (stopped_) {
    return vault_fail<void>(VaultErrorCode::writer_stopped, options_.log_id);
  }
  auto synced = flush();
  stopped_ = !synced;
  return synced;
}

VaultResult<void> SegmentedLog::remember(std::string_view line, std::uint64_t segment,
                                         std::uint64_t offset) {
  if (!options_.remember_lines) {
    return VaultResult<void>::success();
  }
  auto hash = object_hash(evidence::as_bytes(line));
  if (!hash) {
    return VaultResult<void>::failure(std::move(hash).error());
  }
  while (first_lines_.size() < segment) {
    first_lines_.push_back(lines_.size());
  }
  lines_.push_back(Line{.offset = offset, .hash = hash.value()});
  return VaultResult<void>::success();
}

VaultResult<void> SegmentedLog::check_remembered(std::string_view line,
                                                 const EntryLocation& location) const {
  if (!options_.remember_lines) {
    return VaultResult<void>::success();
  }
  const auto hash = object_hash(evidence::as_bytes(line));
  if (!hash) {
    return VaultResult<void>::failure(hash.error());
  }
  bool same = false;
  if (location.segment >= 1 && location.segment <= first_lines_.size()) {
    const auto segment = static_cast<std::size_t>(location.segment);
    const auto begin = lines_.begin() + static_cast<std::ptrdiff_t>(first_lines_[segment - 1]);
    const auto end = segment < first_lines_.size()
                         ? lines_.begin() + static_cast<std::ptrdiff_t>(first_lines_[segment])
                         : lines_.end();
    const auto found = std::ranges::lower_bound(begin, end, location.offset, {}, &Line::offset);
    same = found != end && found->offset == location.offset && found->hash == hash.value();
  }
  if (!same) {
    found_changed_ = true;
    return vault_fail<void>(VaultErrorCode::log_changed, options_.log_id + ": " +
                                                             at(location.segment, location.offset) +
                                                             ": not the line that was verified");
  }
  return VaultResult<void>::success();
}

VaultResult<LogEntry> SegmentedLog::read(const EntryLocation& location) const {
  auto bytes = files_->read_range(segment_path(location.segment), location.offset,
                                  static_cast<std::size_t>(location.length));
  if (!bytes) {
    return VaultResult<LogEntry>::failure(std::move(bytes).error());
  }
  return decode_again(std::string(bytes.value().begin(), bytes.value().end()), location);
}

VaultResult<LogEntry> SegmentedLog::read_at(std::uint64_t position) const {
  if (position == 0 || position > lines_.size()) {
    return vault_fail<LogEntry>(
        VaultErrorCode::invalid_argument,
        options_.log_id + ": entry " + std::to_string(position) + " is not remembered");
  }
  const auto index = static_cast<std::size_t>(position - 1);
  const auto behind = std::ranges::upper_bound(first_lines_, index);
  const auto segment = static_cast<std::uint64_t>(behind - first_lines_.begin());
  // A line ends where the next one of its segment begins, and the last one with its segment.
  const bool last =
      index + 1 == lines_.size() || (behind != first_lines_.end() && *behind == index + 1);
  std::uint64_t end = last ? size_ : lines_[index + 1].offset;
  if (last && segment != segment_) {
    const auto file = files_->status(segment_path(segment));
    if (!file) {
      return VaultResult<LogEntry>::failure(file.error());
    }
    end = file.value().size;
  }
  const auto offset = lines_[index].offset;
  if (end <= offset) {
    found_changed_ = true;
    return vault_fail<LogEntry>(
        VaultErrorCode::log_changed,
        options_.log_id + ": " + at(segment, offset) + ": the line is gone");
  }
  return read({.segment = segment, .offset = offset, .length = end - offset - 1});
}

VaultResult<LogEntry> SegmentedLog::decode_again(std::string_view line,
                                                 const EntryLocation& location) const {
  if (auto same = check_remembered(line, location); !same) {
    return VaultResult<LogEntry>::failure(std::move(same).error());
  }
  auto entry = evidence::ledger::decode_entry(options_.kind, line);
  if (entry) {
    auto consistent = is_consistent(options_.kind, entry.value());
    if (!consistent) {
      return VaultResult<LogEntry>::failure(std::move(consistent).error());
    }
    if (consistent.value()) {
      return VaultResult<LogEntry>::success(std::move(entry).value());
    }
  }
  return vault_fail<LogEntry>(VaultErrorCode::log_corrupt,
                              options_.log_id + ": " + at(location.segment, location.offset));
}

VaultResult<std::vector<LogEntry>> SegmentedLog::read_run(const EntryLocation& first,
                                                          const EntryLocation& last) const {
  using Run = VaultResult<std::vector<LogEntry>>;
  if (first.segment != last.segment || last.offset < first.offset) {
    return vault_fail<std::vector<LogEntry>>(VaultErrorCode::invalid_argument, "log run");
  }
  const auto size = static_cast<std::size_t>(last.offset + last.length - first.offset);
  auto bytes = files_->read_range(segment_path(first.segment), first.offset, size);
  if (!bytes) {
    return Run::failure(std::move(bytes).error());
  }
  const std::string text(bytes.value().begin(), bytes.value().end());
  std::vector<LogEntry> entries;
  for (std::size_t start = 0; start < text.size();) {
    const auto end = std::min(text.find('\n', start), text.size());
    auto entry = decode_again(
        std::string_view(text).substr(start, end - start),
        EntryLocation{
            .segment = first.segment, .offset = first.offset + start, .length = end - start});
    if (!entry) {
      return Run::failure(std::move(entry).error());
    }
    entries.push_back(std::move(entry).value());
    start = end + 1;
  }
  return Run::success(std::move(entries));
}

}  // namespace agentforge::forensics
