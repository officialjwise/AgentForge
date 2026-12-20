#include "agentforge/sensor/delivery/stream_epoch_store.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <cstdint>
#include <functional>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>

#include "agentforge/sensor/digest.hpp"

namespace agentforge::sensor::delivery {
namespace {

constexpr std::string_view kVersionLine = "agentforge.sensor.stream-epoch.v1";
// Group and other permission bits: the state directory and the record are owner-only.
constexpr std::uint32_t kGroupOrOther = 0077;
constexpr std::size_t kMaxDecimalDigits = 20;
// What the spool keeps in its state directory (spool/FORMAT.md). With any of it present, a
// missing epoch record was lost rather than never written.
constexpr std::array<std::string_view, 4> kSpoolStateNames{"spool.key", "next-segment-id", "commit",
                                                           "quarantine"};
constexpr std::string_view kSegmentPrefix = "segment-";
constexpr std::string_view kRecovery =
    "; refusing to start because a stream epoch could repeat (raise "
    "pipeline.initial_stream_epoch above every epoch used before, then clear the state directory)";

std::string path_in(const std::string& directory, std::string_view name) {
  std::string path = directory;
  path += '/';
  path += name;
  return path;
}

Result<void> check_private(const spool::FileStatus& status, const std::string& path,
                           bool directory) {
  if (!status.exists || (directory ? !status.is_directory : !status.is_regular)) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_state,
              "'" + path + "' is not a " + (directory ? "directory" : "regular file")});
  }
  if (!status.owned_by_process_user) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_state, "'" + path + "' is owned by another user"});
  }
  if ((status.permissions & kGroupOrOther) != 0) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_state, "'" + path + "' is accessible to other users; owner only"});
  }
  return Result<void>::success();
}

bool is_spool_state(std::string_view name) noexcept {
  return std::find(kSpoolStateNames.begin(), kSpoolStateNames.end(), name) !=
             kSpoolStateNames.end() ||
         name.starts_with(kSegmentPrefix);
}

Error refused(const std::string& path, std::string_view why) {
  return Error{ErrorCode::invalid_state, "the stream epoch record '" + path + "' " +
                                             std::string(why) + std::string(kRecovery)};
}

std::span<const std::uint8_t> bytes_of(std::string_view text) noexcept {
  return {reinterpret_cast<const std::uint8_t*>(text.data()),  // NOLINT(*-reinterpret-cast)
          text.size()};
}

}  // namespace

Result<std::string> encode_stream_epoch(std::uint64_t epoch) {
  std::string text(kVersionLine);
  text += '\n';
  text += std::to_string(epoch);
  text += '\n';
  auto digest = sha256_bytes(text);
  if (!digest.has_value()) {
    return Result<std::string>::failure(std::move(digest).error());
  }
  text += digest.value();
  text += '\n';
  return Result<std::string>::success(std::move(text));
}

std::optional<std::uint64_t> decode_stream_epoch(std::string_view text) {
  if (!text.starts_with(kVersionLine) || text.size() <= kVersionLine.size() ||
      text[kVersionLine.size()] != '\n') {
    return std::nullopt;
  }
  const std::string_view rest = text.substr(kVersionLine.size() + 1);
  const std::size_t end = rest.find('\n');
  if (end == std::string_view::npos) {
    return std::nullopt;
  }
  const std::string_view digits = rest.substr(0, end);
  // Canonical decimal only: what std::to_string writes.
  if (digits.empty() || digits.size() > kMaxDecimalDigits ||
      (digits.size() > 1 && digits.front() == '0') ||
      !std::all_of(digits.begin(), digits.end(), [](char c) { return c >= '0' && c <= '9'; })) {
    return std::nullopt;
  }
  std::uint64_t epoch = 0;
  const char* const last = digits.data() + digits.size();
  if (const auto [pointer, error] = std::from_chars(digits.data(), last, epoch);
      error != std::errc{} || pointer != last) {
    return std::nullopt;
  }
  // The whole text, checksum line included, must be exactly the encoding of the epoch.
  auto expected = encode_stream_epoch(epoch);
  if (!expected.has_value() || expected.value() != text) {
    return std::nullopt;
  }
  return epoch;
}

Result<std::unique_ptr<StreamEpochStore>> StreamEpochStore::open(
    std::string directory, spool::SpoolFileSystem& file_system) {
  using Opened = Result<std::unique_ptr<StreamEpochStore>>;
  if (directory.empty()) {
    return Opened::failure(Error{ErrorCode::invalid_argument, "the state directory is empty"});
  }
  if (auto made = file_system.create_private_directory(directory); !made) {
    return Opened::failure(std::move(made).error());
  }
  auto directory_status = file_system.status(directory);
  if (!directory_status) {
    return Opened::failure(std::move(directory_status).error());
  }
  if (auto checked = check_private(directory_status.value(), directory, true); !checked) {
    return Opened::failure(std::move(checked).error());
  }
  const std::string path = path_in(directory, kStreamEpochFileName);
  const std::string temporary = path_in(directory, kStreamEpochTemporaryName);
  // Left by a write that a crash interrupted; the record itself is intact.
  auto leftover = file_system.status(temporary);
  if (!leftover) {
    return Opened::failure(std::move(leftover).error());
  }
  if (leftover.value().exists) {
    if (auto removed = file_system.remove(temporary); !removed) {
      return Opened::failure(std::move(removed).error());
    }
  }
  auto record = file_system.status(path);
  if (!record) {
    return Opened::failure(std::move(record).error());
  }
  if (record.value().exists) {
    if (auto checked = check_private(record.value(), path, false); !checked) {
      return Opened::failure(refused(path, "is not usable: " + checked.error().message));
    }
    auto bytes = file_system.read_file(path, kMaxStreamEpochFileBytes);
    if (!bytes) {
      return Opened::failure(refused(path, "cannot be read: " + bytes.error().message));
    }
    const std::string text(bytes.value().begin(), bytes.value().end());
    const auto epoch = decode_stream_epoch(text);
    if (!epoch.has_value()) {
      return Opened::failure(refused(path, "is corrupt"));
    }
    return Opened::success(std::make_unique<StreamEpochStore>(
        ConstructionKey{}, std::move(directory), file_system, *epoch));
  }
  auto names = file_system.list(directory);
  if (!names) {
    return Opened::failure(std::move(names).error());
  }
  for (const std::string& name : names.value()) {
    if (is_spool_state(name)) {
      return Opened::failure(
          refused(path, "is missing while the state directory holds spool state ('" + name + "')"));
    }
  }
  auto store =
      std::make_unique<StreamEpochStore>(ConstructionKey{}, std::move(directory), file_system, 0);
  if (auto written = store->write(0); !written) {
    return Opened::failure(std::move(written).error());
  }
  return Opened::success(std::move(store));
}

StreamEpochStore::StreamEpochStore(ConstructionKey /*key*/, std::string directory,
                                   spool::SpoolFileSystem& file_system, std::uint64_t reserved)
    : directory_(std::move(directory)), file_system_(file_system), reserved_(reserved) {}

std::uint64_t StreamEpochStore::last_reserved() const {
  const std::lock_guard lock(mutex_);
  return reserved_;
}

Result<std::uint64_t> StreamEpochStore::next_epoch(std::uint64_t configured_initial) const {
  if (configured_initial == 0) {
    return fail<std::uint64_t>(ErrorCode::invalid_argument, "stream epochs start at 1");
  }
  const std::lock_guard lock(mutex_);
  if (reserved_ == std::numeric_limits<std::uint64_t>::max()) {
    return fail<std::uint64_t>(ErrorCode::sequence_exhausted,
                               "stream epochs exhausted: 2^64 - 1 was reserved");
  }
  return Result<std::uint64_t>::success(std::max(reserved_ + 1, configured_initial));
}

Result<void> StreamEpochStore::reserve(std::uint64_t epoch) {
  const std::lock_guard lock(mutex_);
  if (epoch <= reserved_) {
    return fail<void>(ErrorCode::invalid_argument, "stream epoch " + std::to_string(epoch) +
                                                       " is not above the last reserved epoch " +
                                                       std::to_string(reserved_));
  }
  if (auto written = write(epoch); !written) {
    return written;
  }
  reserved_ = epoch;
  return Result<void>::success();
}

std::function<Result<void>(std::uint64_t)> StreamEpochStore::reservation_hook() {
  return [this](std::uint64_t epoch) { return reserve(epoch); };
}

Result<void> StreamEpochStore::write(std::uint64_t epoch) {
  auto text = encode_stream_epoch(epoch);
  if (!text) {
    return Result<void>::failure(std::move(text).error());
  }
  const std::string path = path_in(directory_, kStreamEpochFileName);
  const std::string temporary = path_in(directory_, kStreamEpochTemporaryName);
  auto file = file_system_.create_file(temporary, spool::CreateMode::truncate);
  if (!file) {
    return Result<void>::failure(std::move(file).error());
  }
  if (auto appended = file.value()->append(bytes_of(text.value())); !appended) {
    return appended;
  }
  if (auto synced = file.value()->sync(); !synced) {
    return synced;
  }
  if (auto closed = file.value()->close(); !closed) {
    return closed;
  }
  if (auto renamed = file_system_.rename(temporary, path); !renamed) {
    return renamed;
  }
  return file_system_.sync_directory(directory_);
}

}  // namespace agentforge::sensor::delivery
