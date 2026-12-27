#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"

/// The time limit of a call, where every wait and every read of the vault passes: the file system.
///
/// A call that serves one request may take so long and no longer (evidence-access-v1 section 7).
/// The limit counts from the receipt of the request, and everything the vault does for the call
/// lies inside it: the wait for a lock, whichever lock it is, and the reading of the logs when the
/// vault is opened for the call.
namespace agentforge::forensics {

/// Passes every operation on to another file system. Two times and a longest wait for a
/// lock can be set, and all are unset at first, which changes nothing.
///
/// Writing is never refused. What a program has begun to write it finishes, so the limit cannot
/// leave a half-written record that the limit itself caused. A recovery that is stopped between
/// two of its steps is continued by the next one, as after any other stop.
///
/// Not thread-safe: the thread that uses the vault sets the times.
class DeadlineFileSystem final : public VaultFileSystem {
 public:
  using Time = std::chrono::steady_clock::time_point;
  /// What time it is. A test gives its own, to end the time at an exact operation.
  using Now = std::function<Time()>;

  explicit DeadlineFileSystem(std::unique_ptr<VaultFileSystem> files, Now now = {})
      : files_(std::move(files)), now_(std::move(now)) {}

  /// No lock is waited for past this time, whatever wait its caller names. After it a lock is
  /// tried once. Unset: the caller's wait counts alone.
  void wait_for_locks_until(std::optional<Time> until) noexcept { locks_until_ = until; }
  /// No single lock is waited for longer than this, whatever wait its caller names. For a program
  /// that serves many on one thread, where one held lock must not keep the others waiting.
  void wait_for_a_lock_at_most(std::optional<std::chrono::milliseconds> longest) noexcept {
    longest_lock_wait_ = longest;
  }
  /// After this time nothing is looked at, listed or read any more: the operation fails with
  /// lock_timeout, which is the vault's word for "busy past its bound". For a program that opens
  /// the vault for one call. A program that keeps a store open leaves it unset: a read that fails
  /// would stop the store's logs. A step on the way of an opening that has a finding of its own
  /// for a file it cannot read passes this code on (read_file_or): the caller must hear that the
  /// time ran out.
  void read_until(std::optional<Time> until) noexcept { reads_until_ = until; }

  [[nodiscard]] SyncMode sync_mode() const noexcept override { return files_->sync_mode(); }
  [[nodiscard]] VaultResult<FileStatus> status(const std::string& path) override;
  [[nodiscard]] VaultResult<void> create_directory(const std::string& path) override;
  [[nodiscard]] VaultResult<std::vector<std::string>> list(const std::string& path) override;
  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> create_file(
      const std::string& path) override;
  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> open_append(
      const std::string& path) override;
  [[nodiscard]] VaultResult<Bytes> read_range(const std::string& path, std::uint64_t offset,
                                              std::size_t max_bytes) override;
  [[nodiscard]] VaultResult<void> publish(const std::string& from, const std::string& to) override;
  [[nodiscard]] VaultResult<void> seal(const std::string& path) override;
  [[nodiscard]] VaultResult<void> truncate_tail(const std::string& path,
                                                std::uint64_t size) override;
  [[nodiscard]] VaultResult<void> remove(const std::string& path) override;
  [[nodiscard]] VaultResult<void> sync_directory(const std::string& path) override;
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock(const std::string& path,
                                                            std::chrono::milliseconds timeout,
                                                            std::string_view holder) override;
  [[nodiscard]] VaultResult<VolumeInfo> volume(const std::string& path) override;
  [[nodiscard]] VaultResult<std::string> resolve(const std::string& path) override;

 private:
  /// True when reading is over.
  [[nodiscard]] bool too_late() const;
  [[nodiscard]] Time now() const;

  std::unique_ptr<VaultFileSystem> files_;
  Now now_;
  std::optional<Time> locks_until_;
  std::optional<std::chrono::milliseconds> longest_lock_wait_;
  std::optional<Time> reads_until_;
};

}  // namespace agentforge::forensics
