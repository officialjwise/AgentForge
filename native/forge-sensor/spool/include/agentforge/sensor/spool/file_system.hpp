#pragma once

#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <vector>

#include "agentforge/sensor/result.hpp"

/// The file operations the spool needs, behind an interface so that crash-point tests can inject a
/// failure at every step and model what survives a crash (ADR-0023 decision 6).
///
/// Paths are plain strings joined with '/'. Every implementation refuses symbolic links where the
/// spool reads or writes, so a link planted in the state directory cannot redirect the spool.
namespace agentforge::sensor::spool {

using Bytes = std::vector<std::uint8_t>;

struct FileStatus {
  bool exists{false};
  bool is_regular{false};
  bool is_directory{false};
  std::uint64_t size{0};
  /// Permission bits (the low nine bits of the mode).
  std::uint32_t permissions{0};
  /// True when the file's owner is the effective user of this process.
  bool owned_by_process_user{false};
};

/// A file opened for appending. Data written is volatile until sync() returns success.
class WritableFile {
 public:
  virtual ~WritableFile() = default;
  WritableFile(const WritableFile&) = delete;
  WritableFile& operator=(const WritableFile&) = delete;
  WritableFile(WritableFile&&) = delete;
  WritableFile& operator=(WritableFile&&) = delete;

  /// Writes every byte or fails; after a failure the file may hold a prefix of the data.
  [[nodiscard]] virtual Result<void> append(std::span<const std::uint8_t> data) = 0;
  /// Makes the data written so far durable (fsync).
  [[nodiscard]] virtual Result<void> sync() = 0;
  [[nodiscard]] virtual Result<void> close() = 0;

 protected:
  WritableFile() = default;
};

/// Held until it is destroyed or its process ends, whatever ends it.
class FileLock {
 public:
  virtual ~FileLock() = default;
  FileLock(const FileLock&) = delete;
  FileLock& operator=(const FileLock&) = delete;
  FileLock(FileLock&&) = delete;
  FileLock& operator=(FileLock&&) = delete;

 protected:
  FileLock() = default;
};

enum class CreateMode : std::uint8_t {
  /// Fails if the file exists.
  exclusive,
  /// Creates the file or truncates an existing regular file.
  truncate,
};

class SpoolFileSystem {
 public:
  virtual ~SpoolFileSystem() = default;
  SpoolFileSystem(const SpoolFileSystem&) = delete;
  SpoolFileSystem& operator=(const SpoolFileSystem&) = delete;
  SpoolFileSystem(SpoolFileSystem&&) = delete;
  SpoolFileSystem& operator=(SpoolFileSystem&&) = delete;

  /// Status without following a final symbolic link; a missing file is exists=false, not an error.
  [[nodiscard]] virtual Result<FileStatus> status(const std::string& path) = 0;
  /// Creates a directory with owner-only permissions (0700) and makes its entry durable (syncs the
  /// parent directory); succeeds without a change if one already exists.
  [[nodiscard]] virtual Result<void> create_private_directory(const std::string& path) = 0;
  /// Names (not paths) of the entries of a directory, without "." and "..".
  [[nodiscard]] virtual Result<std::vector<std::string>> list(const std::string& directory) = 0;
  /// Creates a regular file with owner-only read and write permissions (0600).
  [[nodiscard]] virtual Result<std::unique_ptr<WritableFile>> create_file(const std::string& path,
                                                                          CreateMode mode) = 0;
  /// Reads a whole regular file; fails with capacity_exceeded when it is larger than max_bytes.
  [[nodiscard]] virtual Result<Bytes> read_file(const std::string& path,
                                                std::uint64_t max_bytes) = 0;
  /// Reads exactly `length` bytes at `offset`.
  [[nodiscard]] virtual Result<Bytes> read_range(const std::string& path, std::uint64_t offset,
                                                 std::uint64_t length) = 0;
  [[nodiscard]] virtual Result<void> rename(const std::string& from, const std::string& to) = 0;
  [[nodiscard]] virtual Result<void> remove(const std::string& path) = 0;
  /// Makes the directory's entries (creations, renames, removals) durable.
  [[nodiscard]] virtual Result<void> sync_directory(const std::string& path) = 0;
  /// Takes the only lock on a file, and makes the file when there is none. Never waits:
  /// invalid_state when somebody has it, this process included. It binds only those that ask.
  [[nodiscard]] virtual Result<std::unique_ptr<FileLock>> try_lock(const std::string& path) = 0;

 protected:
  SpoolFileSystem() = default;
};

/// The POSIX implementation (macOS and Linux). Defined in spool/posix/, the only spool directory
/// that includes operating-system headers.
[[nodiscard]] std::unique_ptr<SpoolFileSystem> make_posix_file_system();

}  // namespace agentforge::sensor::spool
