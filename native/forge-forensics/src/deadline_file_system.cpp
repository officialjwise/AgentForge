#include "agentforge/forensics/deadline_file_system.hpp"

#include <algorithm>
#include <utility>

namespace agentforge::forensics {
namespace {

template <typename T>
[[nodiscard]] VaultResult<T> late(const std::string& path) {
  return vault_fail<T>(VaultErrorCode::lock_timeout,
                       "the time limit of the call was reached before reading " + path);
}

}  // namespace

DeadlineFileSystem::Time DeadlineFileSystem::now() const {
  return now_ ? now_() : std::chrono::steady_clock::now();
}

bool DeadlineFileSystem::too_late() const {
  return reads_until_.has_value() && now() >= *reads_until_;
}

VaultResult<FileStatus> DeadlineFileSystem::status(const std::string& path) {
  return too_late() ? late<FileStatus>(path) : files_->status(path);
}

VaultResult<void> DeadlineFileSystem::create_directory(const std::string& path) {
  return files_->create_directory(path);
}

VaultResult<std::vector<std::string>> DeadlineFileSystem::list(const std::string& path) {
  return too_late() ? late<std::vector<std::string>>(path) : files_->list(path);
}

VaultResult<std::unique_ptr<AppendFile>> DeadlineFileSystem::create_file(const std::string& path) {
  return files_->create_file(path);
}

VaultResult<std::unique_ptr<AppendFile>> DeadlineFileSystem::open_append(const std::string& path) {
  return files_->open_append(path);
}

VaultResult<Bytes> DeadlineFileSystem::read_range(const std::string& path, std::uint64_t offset,
                                                  std::size_t max_bytes) {
  return too_late() ? late<Bytes>(path) : files_->read_range(path, offset, max_bytes);
}

VaultResult<void> DeadlineFileSystem::publish(const std::string& from, const std::string& to) {
  return files_->publish(from, to);
}

VaultResult<void> DeadlineFileSystem::seal(const std::string& path) { return files_->seal(path); }

VaultResult<void> DeadlineFileSystem::truncate_tail(const std::string& path, std::uint64_t size) {
  return files_->truncate_tail(path, size);
}

VaultResult<void> DeadlineFileSystem::remove(const std::string& path) {
  return files_->remove(path);
}

VaultResult<void> DeadlineFileSystem::sync_directory(const std::string& path) {
  return files_->sync_directory(path);
}

VaultResult<std::unique_ptr<FileLock>> DeadlineFileSystem::lock(const std::string& path,
                                                                std::chrono::milliseconds timeout,
                                                                std::string_view holder) {
  if (locks_until_.has_value()) {
    const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(*locks_until_ - now());
    timeout = std::clamp(left, std::chrono::milliseconds{0}, timeout);
  }
  return files_->lock(path, std::min(timeout, longest_lock_wait_.value_or(timeout)), holder);
}

VaultResult<VolumeInfo> DeadlineFileSystem::volume(const std::string& path) {
  return files_->volume(path);
}

VaultResult<std::string> DeadlineFileSystem::resolve(const std::string& path) {
  return files_->resolve(path);
}

}  // namespace agentforge::forensics
