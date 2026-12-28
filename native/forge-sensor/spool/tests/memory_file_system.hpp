#pragma once

#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <vector>

#include "agentforge/sensor/spool/file_system.hpp"

/// In-memory SpoolFileSystem for tests, with a crash model and fault injection.
///
/// Durability follows POSIX: a file's data is durable after WritableFile::sync(); a directory entry
/// (creation, rename, removal) is durable after sync_directory() on its parent, except that
/// create_private_directory makes its entry durable at once, as its contract says. crash() throws
/// away everything that is not durable and invalidates every open file. fail_from(n) makes the
/// n-th mutating operation (counting from 0 since construction or the last crash) and every later
/// one fail, as after a full disk or a dying device; with torn appends, the failing append first
/// writes half its bytes and makes them durable, the worst case of a write cut short.
namespace agentforge::sensor::spool::testing {

enum class CrashMode : std::uint8_t {
  /// Only synced data and synced directory entries survive.
  lose_volatile,
  /// Everything written survives (the kernel flushed it before the crash).
  keep_volatile,
};

class MemoryFileSystem final : public SpoolFileSystem {
 public:
  MemoryFileSystem();
  ~MemoryFileSystem() override;
  MemoryFileSystem(const MemoryFileSystem&) = delete;
  MemoryFileSystem& operator=(const MemoryFileSystem&) = delete;
  MemoryFileSystem(MemoryFileSystem&&) = delete;
  MemoryFileSystem& operator=(MemoryFileSystem&&) = delete;

  Result<FileStatus> status(const std::string& path) override;
  Result<void> create_private_directory(const std::string& path) override;
  Result<std::vector<std::string>> list(const std::string& directory) override;
  Result<std::unique_ptr<WritableFile>> create_file(const std::string& path,
                                                    CreateMode mode) override;
  Result<Bytes> read_file(const std::string& path, std::uint64_t max_bytes) override;
  Result<Bytes> read_range(const std::string& path, std::uint64_t offset,
                           std::uint64_t length) override;
  Result<void> rename(const std::string& from, const std::string& to) override;
  Result<void> remove(const std::string& path) override;
  Result<void> sync_directory(const std::string& path) override;
  /// No mutation in the sense of the fault plan. A crash gives every lock back.
  Result<std::unique_ptr<FileLock>> try_lock(const std::string& path) override;

  // Fault injection and the crash model.
  void fail_from(std::size_t operation, bool torn_append = false);
  /// Only the given operation fails; the ones after it succeed again (a transient error).
  void fail_once(std::size_t operation, bool torn_append = false);
  void stop_failing();
  void crash(CrashMode mode = CrashMode::lose_volatile);
  [[nodiscard]] std::size_t mutating_operations() const;
  /// The kind of each mutating operation so far ("append", "sync", "rename", ...).
  [[nodiscard]] std::vector<std::string> operation_log() const;

  // Direct access for tamper and permission tests; changes are durable at once.
  [[nodiscard]] std::optional<Bytes> contents(const std::string& path) const;
  void overwrite(const std::string& path, Bytes bytes);
  void set_permissions(const std::string& path, std::uint32_t permissions);
  void set_owned_by_process_user(const std::string& path, bool owned);

 private:
  struct Inode {
    bool directory{false};
    Bytes data;
    Bytes durable;
    std::uint32_t permissions{0};
    bool owned{true};
  };
  class File;
  friend class File;
  class Lock;
  friend class Lock;

  [[nodiscard]] Result<void> begin_mutation(const char* kind, bool* torn = nullptr);
  [[nodiscard]] Inode* find(const std::string& path);
  [[nodiscard]] const Inode* find(const std::string& path) const;
  static std::string parent_of(const std::string& path);

  mutable std::mutex mutex_;
  std::map<std::size_t, Inode> inodes_;
  std::map<std::string, std::size_t> names_;
  std::map<std::string, std::size_t> durable_names_;
  std::size_t next_inode_{1};
  std::size_t generation_{0};
  std::size_t operations_{0};
  std::optional<std::size_t> fail_from_;
  bool torn_append_{false};
  bool fail_once_{false};
  std::vector<std::string> log_;
  /// The inodes that are locked, with the number of their lock.
  std::map<std::size_t, std::size_t> locks_;
  std::size_t next_lock_{1};
};

}  // namespace agentforge::sensor::spool::testing
