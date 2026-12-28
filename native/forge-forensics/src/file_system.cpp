#include "agentforge/forensics/file_system.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>

namespace agentforge::forensics {
namespace {

constexpr std::uint32_t kOthersMask = 077;

// Removes a temporary file that an interrupted call left behind. The names passed here belong to
// the functions below alone and never held anything an entry of a log refers to.
[[nodiscard]] VaultResult<void> clear_leftover(VaultFileSystem& files, const std::string& path) {
  const auto status = files.status(path);
  if (!status) {
    return VaultResult<void>::failure(status.error());
  }
  return status.value().exists ? files.remove(path) : VaultResult<void>::success();
}

}  // namespace

std::string_view to_string(SyncMode mode) noexcept {
  switch (mode) {
    case SyncMode::full:
      return "full";
    case SyncMode::process_crash_only:
      return "process_crash_only";
  }
  return "unknown";
}

VaultResult<Bytes> read_file(VaultFileSystem& files, const std::string& path,
                             std::size_t max_bytes) {
  auto content = files.read_range(path, 0, max_bytes + 1);
  if (content && content.value().size() > max_bytes) {
    return vault_fail<Bytes>(VaultErrorCode::invalid_argument, "file longer than its limit");
  }
  return content;
}

VaultResult<Bytes> read_file_or(VaultFileSystem& files, const std::string& path,
                                std::size_t max_bytes, VaultErrorCode finding, std::string detail) {
  auto content = read_file(files, path, max_bytes);
  return content || content.error().code == VaultErrorCode::lock_timeout
             ? std::move(content)
             : vault_fail<Bytes>(finding, std::move(detail));
}

VaultResult<void> write_new_file(VaultFileSystem& files, const std::string& directory,
                                 const std::string& name, ByteView content) {
  const std::string final_path = directory + "/" + name;
  const std::string temporary = directory + "/." + name + ".new";
  if (auto cleared = clear_leftover(files, temporary); !cleared) {
    return cleared;
  }
  {
    auto file = files.create_file(temporary);
    if (!file) {
      return VaultResult<void>::failure(std::move(file).error());
    }
    if (auto written = file.value()->append(content); !written) {
      return written;
    }
    if (auto synced = file.value()->sync(); !synced) {
      return synced;
    }
  }
  if (auto published = files.publish(temporary, final_path); !published) {
    if (published.error().code == VaultErrorCode::already_exists) {
      // The name stays taken, so no later call would clear this copy.
      if (auto cleared = clear_leftover(files, temporary); !cleared) {
        return cleared;
      }
    }
    return published;
  }
  return files.sync_directory(directory);
}

VaultResult<void> probe_sync(VaultFileSystem& files, const std::string& directory) {
  constexpr std::array<std::uint8_t, 1> kByte{0};
  const std::string path = directory + "/.sync-probe";
  if (auto cleared = clear_leftover(files, path); !cleared) {
    return cleared;
  }
  VaultResult<void> outcome = VaultResult<void>::success();
  {
    auto file = files.create_file(path);
    if (!file) {
      return VaultResult<void>::failure(std::move(file).error());
    }
    outcome = file.value()->append(kByte);
    if (outcome) {
      outcome = file.value()->sync();
    }
  }
  if (outcome) {
    outcome = files.sync_directory(directory);
  }
  if (auto removed = files.remove(path); !removed && outcome) {
    return removed;
  }
  return outcome;
}

VaultResult<void> check_private_directory(VaultFileSystem& files, const std::string& path) {
  auto status = files.status(path);
  if (!status) {
    return VaultResult<void>::failure(std::move(status).error());
  }
  if (!status.value().exists) {
    return vault_fail<void>(VaultErrorCode::not_found, "directory missing: " + path);
  }
  if (!status.value().is_directory) {
    return vault_fail<void>(VaultErrorCode::unsafe_path, "not a directory: " + path);
  }
  if (!status.value().owned_by_process_user) {
    return vault_fail<void>(VaultErrorCode::unsafe_path, "owned by another user: " + path);
  }
  if ((status.value().permissions & kOthersMask) != 0) {
    return vault_fail<void>(VaultErrorCode::unsafe_path, "open to other users: " + path);
  }
  return VaultResult<void>::success();
}

}  // namespace agentforge::forensics
