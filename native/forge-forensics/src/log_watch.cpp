#include "agentforge/forensics/log_watch.hpp"

#include <algorithm>
#include <cstddef>
#include <string>
#include <utility>

#include "agentforge/forensics/object_store.hpp"

namespace agentforge::forensics {
namespace {

constexpr std::size_t kPartBytes = std::size_t{1} << 20U;
/// A reader that never keeps up with a writer that ignores the lock gives up.
constexpr int kAttempts = 3;

[[nodiscard]] VaultResult<void> changed(const std::string& path, std::string_view what) {
  return vault_fail<void>(VaultErrorCode::log_changed, path + ": " + std::string(what));
}

/// The segments of the log as the file system describes them, up to the first that is not there.
[[nodiscard]] VaultResult<std::vector<FileStatus>> look_at_segments(VaultFileSystem& files,
                                                                    const SegmentedLog& log) {
  std::vector<FileStatus> found;
  for (std::uint64_t number = 1;; ++number) {
    auto status = files.status(log.segment_path(number));
    if (!status) {
      return VaultResult<std::vector<FileStatus>>::failure(status.error());
    }
    if (!status.value().exists) {
      return VaultResult<std::vector<FileStatus>>::success(std::move(found));
    }
    found.push_back(status.value());
  }
}

}  // namespace

bool same_file_state(const FileStatus& one, const FileStatus& other) noexcept {
  return one.exists == other.exists && one.is_regular == other.is_regular &&
         one.size == other.size && one.permissions == other.permissions &&
         one.device == other.device && one.file_number == other.file_number &&
         one.modified_ns == other.modified_ns && one.changed_ns == other.changed_ns;
}

std::uint64_t LogWatch::recorded_bytes() const noexcept {
  std::uint64_t bytes = 0;
  for (const auto& segment : segments_) {
    bytes += segment.seen.size;
  }
  return bytes;
}

VaultResult<LogWatch::Segment> LogWatch::read_segment(VaultFileSystem& files,
                                                      const std::string& path,
                                                      const FileStatus& now,
                                                      const Segment* recorded) {
  using Read = VaultResult<Segment>;
  const std::uint64_t before = recorded != nullptr ? recorded->seen.size : 0;
  if (now.size < before) {
    return Read::failure(changed(path, "the file is shorter than it was").error());
  }
  Segment segment{.seen = now, .parts = {}};
  for (std::uint64_t offset = 0; offset < now.size; offset += kPartBytes) {
    const auto wanted =
        static_cast<std::size_t>(std::min<std::uint64_t>(kPartBytes, now.size - offset));
    const auto bytes = files.read_range(path, offset, wanted);
    if (!bytes) {
      return Read::failure(bytes.error());
    }
    if (bytes.value().size() != wanted) {
      return Read::failure(changed(path, "the file ends before its size").error());
    }
    bytes_read_ += wanted;
    const ByteView part(bytes.value().data(), bytes.value().size());
    if (offset < before) {
      // This megabyte was recorded, whole or up to the old end of the file.
      const auto known = static_cast<std::size_t>(std::min<std::uint64_t>(wanted, before - offset));
      const auto then = object_hash(part.first(known));
      if (!then) {
        return Read::failure(then.error());
      }
      // NOLINTNEXTLINE(clang-analyzer-core.NullDereference): before > 0 only with a record.
      if (then.value() != recorded->parts[static_cast<std::size_t>(offset / kPartBytes)]) {
        return Read::failure(changed(path, "verified content was replaced").error());
      }
    }
    const auto hash = object_hash(part);
    if (!hash) {
      return Read::failure(hash.error());
    }
    segment.parts.push_back(hash.value());
  }
  return Read::success(std::move(segment));
}

VaultResult<void> LogWatch::check(VaultFileSystem& files, const SegmentedLog& log) {
  for (int attempt = 0; attempt < kAttempts; ++attempt) {
    const auto before = look_at_segments(files, log);
    if (!before) {
      return VaultResult<void>::failure(before.error());
    }
    if (before.value().size() < segments_.size()) {
      return changed(log.options().log_id, "a segment is gone");
    }
    std::vector<Segment> next;
    next.reserve(before.value().size());
    for (std::size_t index = 0; index < before.value().size(); ++index) {
      const auto& now = before.value()[index];
      const Segment* recorded = index < segments_.size() ? &segments_[index] : nullptr;
      if (recorded != nullptr && same_file_state(recorded->seen, now)) {
        next.push_back(*recorded);
        continue;
      }
      const auto path = log.segment_path(index + 1);
      if (!now.is_regular) {
        return changed(path, "not a regular file");
      }
      auto read = read_segment(files, path, now, recorded);
      if (!read) {
        return VaultResult<void>::failure(read.error());
      }
      next.push_back(std::move(read).value());
    }
    const auto after = look_at_segments(files, log);
    if (!after) {
      return VaultResult<void>::failure(after.error());
    }
    if (std::ranges::equal(before.value(), after.value(), same_file_state)) {
      segments_ = std::move(next);
      return VaultResult<void>::success();
    }
  }
  return changed(log.options().log_id, "the files changed while they were read");
}

VaultResult<bool> LogWatch::reread(VaultFileSystem& files, const SegmentedLog& log, Place& place) {
  using Read = VaultResult<bool>;
  while (place.segment < segments_.size() && place.part >= segments_[place.segment].parts.size()) {
    place = {.segment = place.segment + 1, .part = 0};
  }
  if (place.segment >= segments_.size()) {
    return Read::success(false);
  }
  const auto& segment = segments_[place.segment];
  const auto path = log.segment_path(place.segment + 1);
  const auto offset = std::uint64_t{place.part} * kPartBytes;
  const auto wanted =
      static_cast<std::size_t>(std::min<std::uint64_t>(kPartBytes, segment.seen.size - offset));
  const auto bytes = files.read_range(path, offset, wanted);
  if (!bytes) {
    return Read::failure(bytes.error());
  }
  if (bytes.value().size() != wanted) {
    return Read::failure(changed(path, "the file ends before its size").error());
  }
  bytes_read_ += wanted;
  const auto hash = object_hash(ByteView(bytes.value().data(), bytes.value().size()));
  if (!hash) {
    return Read::failure(hash.error());
  }
  if (hash.value() != segment.parts[place.part]) {
    return Read::failure(changed(path, "verified content was replaced").error());
  }
  ++place.part;
  return Read::success(true);
}

}  // namespace agentforge::forensics
