#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/error.hpp"

/// Every file operation of the vault, behind one interface (ADR-0040 sections 4 to 6).
///
/// The interface is the append-only rule in code. There is no operation that opens an existing file
/// for overwriting: an existing file can be appended to, sealed, or shortened by recovery through
/// truncate_tail(). Tests wrap it, record every operation with its kind, and stop it at any step.
///
/// Paths are absolute, joined with '/'. A symbolic link as the last component is refused
/// everywhere, so a link planted in the vault cannot redirect a write.
namespace agentforge::forensics {

using evidence::Bytes;
using evidence::ByteView;

/// How bytes are flushed before the vault relies on them (durability.sync_mode).
enum class SyncMode : std::uint8_t {
  /// The strongest flush the platform offers for a file: F_FULLFSYNC on macOS, fsync on Linux.
  full,
  /// Plain fsync. On macOS this survives the death of the process and not a loss of power. For test
  /// volumes only; every batch_accepted entry names the mode it was written under.
  process_crash_only,
};
[[nodiscard]] std::string_view to_string(SyncMode mode) noexcept;

struct FileStatus {
  bool exists{false};
  bool is_regular{false};
  bool is_directory{false};
  std::uint64_t size{0};
  /// The low nine bits of the mode.
  std::uint32_t permissions{0};
  bool owned_by_process_user{false};
  /// What tells one state of a file from another without reading it: the volume and the file's
  /// number on it, and when its content and its attributes last changed, in nanoseconds. A process
  /// without administrator rights cannot set the change time back. All 0 for a missing file.
  std::uint64_t device{0};
  std::uint64_t file_number{0};
  std::int64_t modified_ns{0};
  std::int64_t changed_ns{0};
};

struct VolumeInfo {
  /// False for network file systems, user-space file systems and anything not recognized.
  bool supported{false};
  std::string type;
  /// Bytes an ordinary user can still write.
  std::uint64_t available_bytes{0};
};

/// A file opened for appending and nothing else. Data is volatile until sync() returns success.
/// After any failure the object refuses further use: a failed flush may have dropped the data, and
/// a later one that succeeds would prove nothing.
class AppendFile {
 public:
  AppendFile() = default;
  AppendFile(const AppendFile&) = delete;
  AppendFile& operator=(const AppendFile&) = delete;
  AppendFile(AppendFile&&) = delete;
  AppendFile& operator=(AppendFile&&) = delete;
  virtual ~AppendFile() = default;

  /// Writes every byte or fails. After a failure the file may hold a prefix of the data.
  [[nodiscard]] virtual VaultResult<void> append(ByteView data) = 0;
  [[nodiscard]] virtual VaultResult<void> sync() = 0;
  /// The size and permissions the file has now, whoever changed it.
  [[nodiscard]] virtual VaultResult<FileStatus> status() = 0;
};

/// An exclusive lock held until the object is destroyed or the process ends.
class FileLock {
 public:
  FileLock() = default;
  FileLock(const FileLock&) = delete;
  FileLock& operator=(const FileLock&) = delete;
  FileLock(FileLock&&) = delete;
  FileLock& operator=(FileLock&&) = delete;
  virtual ~FileLock() = default;
};

class VaultFileSystem {
 public:
  VaultFileSystem() = default;
  VaultFileSystem(const VaultFileSystem&) = delete;
  VaultFileSystem& operator=(const VaultFileSystem&) = delete;
  VaultFileSystem(VaultFileSystem&&) = delete;
  VaultFileSystem& operator=(VaultFileSystem&&) = delete;
  virtual ~VaultFileSystem() = default;

  [[nodiscard]] virtual SyncMode sync_mode() const noexcept = 0;

  /// The status of a path, without following a final symbolic link. A missing file is
  /// exists=false and not an error; a symbolic link exists and is neither regular nor a directory.
  [[nodiscard]] virtual VaultResult<FileStatus> status(const std::string& path) = 0;
  /// Creates one directory with mode 0700. already_exists when anything is there.
  [[nodiscard]] virtual VaultResult<void> create_directory(const std::string& path) = 0;
  /// The names of a directory's entries in byte order, without "." and "..".
  [[nodiscard]] virtual VaultResult<std::vector<std::string>> list(const std::string& path) = 0;

  /// Creates a file with mode 0600. already_exists when anything is there.
  [[nodiscard]] virtual VaultResult<std::unique_ptr<AppendFile>> create_file(
      const std::string& path) = 0;
  /// Opens an existing regular file at its end.
  [[nodiscard]] virtual VaultResult<std::unique_ptr<AppendFile>> open_append(
      const std::string& path) = 0;
  /// Up to `max_bytes` from `offset`; fewer only at the end of the file.
  [[nodiscard]] virtual VaultResult<Bytes> read_range(const std::string& path, std::uint64_t offset,
                                                      std::size_t max_bytes) = 0;

  /// Moves a file to a name that must not exist yet, in one step. already_exists otherwise.
  [[nodiscard]] virtual VaultResult<void> publish(const std::string& from,
                                                  const std::string& to) = 0;
  /// Makes a file read-only for everyone (mode 0400).
  [[nodiscard]] virtual VaultResult<void> seal(const std::string& path) = 0;
  /// Shortens a file to `size` and flushes it. For start-up recovery only, which has stored the
  /// bytes first (ADR-0040 section 6). invalid_argument when the file is not longer than `size`.
  [[nodiscard]] virtual VaultResult<void> truncate_tail(const std::string& path,
                                                        std::uint64_t size) = 0;
  /// Removes a file. The callers are: a temporary file of this process, and the explicit,
  /// custody-recorded commands of ADR-0040 section 10.
  [[nodiscard]] virtual VaultResult<void> remove(const std::string& path) = 0;
  /// Makes the entries of a directory durable: creations, moves and removals.
  [[nodiscard]] virtual VaultResult<void> sync_directory(const std::string& path) = 0;

  /// Takes the exclusive lock of `path`, creating the file when needed, or fails with lock_timeout.
  /// `holder` is written into the file for people to read; nothing ever trusts it.
  [[nodiscard]] virtual VaultResult<std::unique_ptr<FileLock>> lock(
      const std::string& path, std::chrono::milliseconds timeout, std::string_view holder) = 0;

  [[nodiscard]] virtual VaultResult<VolumeInfo> volume(const std::string& path) = 0;
  /// The absolute path with every symbolic link resolved. The path must exist.
  [[nodiscard]] virtual VaultResult<std::string> resolve(const std::string& path) = 0;
};

/// The file system of the machine, macOS or Linux. In posix/, the only directory of this component
/// that includes operating-system headers.
[[nodiscard]] std::unique_ptr<VaultFileSystem> make_posix_file_system(SyncMode mode);

/// Reads a whole file of at most `max_bytes`; invalid_argument when it is longer.
[[nodiscard]] VaultResult<Bytes> read_file(VaultFileSystem& files, const std::string& path,
                                           std::size_t max_bytes);
/// read_file for a file that must be there whole: a failure says `finding` and `detail`. Only
/// lock_timeout is passed on, because time that ran out says nothing about the file.
[[nodiscard]] VaultResult<Bytes> read_file_or(VaultFileSystem& files, const std::string& path,
                                              std::size_t max_bytes, VaultErrorCode finding,
                                              std::string detail);
/// Writes a new file completely: temporary name, flush, publish, flush of the directory.
[[nodiscard]] VaultResult<void> write_new_file(VaultFileSystem& files, const std::string& directory,
                                               const std::string& name, ByteView content);
/// Proves that the configured flush works on the volume of `directory`, with a file of its own that
/// it removes again. sync_unavailable when it does not.
[[nodiscard]] VaultResult<void> probe_sync(VaultFileSystem& files, const std::string& directory);
/// A directory that belongs to this user and is closed to others (0700).
[[nodiscard]] VaultResult<void> check_private_directory(VaultFileSystem& files,
                                                        const std::string& path);

}  // namespace agentforge::forensics
