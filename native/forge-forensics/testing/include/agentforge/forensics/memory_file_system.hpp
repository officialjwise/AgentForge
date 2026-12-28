#pragma once

#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include "agentforge/forensics/file_system.hpp"

/// A file system in memory that knows what a flush has made durable and what it has not. Tests use
/// it to stop the vault at any single operation and to look at what a loss of power would leave.
/// It is a model: it shows that the vault asks for the right flushes in the right order. It shows
/// nothing about a real disk. Several threads may use it, as several programs use one disk.
namespace agentforge::forensics::testing {

enum class OperationKind : std::uint8_t {
  create_directory,
  create_file,
  open_append,
  append,
  sync_file,
  publish,
  seal,
  truncate_tail,
  remove,
  sync_directory,
  lock,
};
[[nodiscard]] std::string_view to_string(OperationKind kind) noexcept;

/// One operation that changes something or makes it durable. Reads are not recorded.
struct Operation {
  OperationKind kind = OperationKind::append;
  std::string path;
  std::size_t bytes = 0;

  friend bool operator==(const Operation&, const Operation&) = default;
};

/// Thrown to stop the program under test at an operation, as the death of the process would.
class SimulatedCrash final : public std::exception {
 public:
  [[nodiscard]] const char* what() const noexcept override { return "simulated crash"; }
};

/// What happens instead of an operation.
struct Fault {
  enum class Kind : std::uint8_t {
    none,
    /// The operation returns this error. An append may have written `partial_bytes` first.
    fail,
    /// The process ends before the operation. An append may have written `partial_bytes` first.
    crash,
  };
  Kind kind = Kind::none;
  VaultErrorCode error = VaultErrorCode::io_error;
  std::size_t partial_bytes = 0;
  /// After a failure the handle refuses everything, which is stricter than a real disk: a real
  /// descriptor goes on taking writes after a failed write or flush, and a later flush can
  /// succeed although earlier data is gone. true leaves the handle usable, so that a test sees
  /// whether the code under test stops by itself.
  bool handle_survives = false;
};

class MemoryFileSystem final : public VaultFileSystem {
 public:
  explicit MemoryFileSystem(SyncMode mode = SyncMode::full);

  /// Asked before every recorded operation, with its number from 0. It may wait for another thread.
  using FaultPlan = std::function<Fault(std::size_t number, const Operation& operation)>;
  void set_fault_plan(FaultPlan plan);

  /// Only while no other thread uses this file system.
  [[nodiscard]] const std::vector<Operation>& operations() const noexcept { return operations_; }
  void clear_operations();

  /// What the next process finds after the death of this one: everything written is there, whether
  /// flushed or not. Locks are gone.
  [[nodiscard]] std::unique_ptr<MemoryFileSystem> after_process_death() const;
  /// What a loss of power leaves in the worst case: only what a flush covered. With `torn_bytes`,
  /// each file also keeps up to that many bytes of what was appended and not flushed.
  [[nodiscard]] std::unique_ptr<MemoryFileSystem> after_power_loss(
      std::size_t torn_bytes = 0) const;

  /// Direct access for tests that damage or read files behind the vault's back.
  [[nodiscard]] std::string content(const std::string& path) const;
  void overwrite(const std::string& path, std::string_view content);
  /// The same, by somebody who also sets the file's times back: its status looks untouched.
  void overwrite_unseen(const std::string& path, std::string_view content);
  void set_permissions(const std::string& path, std::uint32_t permissions);
  [[nodiscard]] bool exists(const std::string& path) const;
  /// Every regular file under a directory, sorted.
  [[nodiscard]] std::vector<std::string> files_under(const std::string& directory) const;
  /// A hash over every path, permission and byte. Two file systems with the same one look the same
  /// to a new process.
  [[nodiscard]] std::string fingerprint() const;
  void set_volume(VolumeInfo volume);

  [[nodiscard]] SyncMode sync_mode() const noexcept override { return mode_; }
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
  /// Waits while another thread holds the lock, as a file lock does. A thread that holds it itself
  /// would wait in vain and is told so at once.
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock(const std::string& path,
                                                            std::chrono::milliseconds timeout,
                                                            std::string_view holder) override;
  [[nodiscard]] VaultResult<VolumeInfo> volume(const std::string& path) override;
  [[nodiscard]] VaultResult<std::string> resolve(const std::string& path) override;

 private:
  friend class MemoryAppendFile;
  friend class MemoryLock;

  /// Outlives the file system for as long as a lock does.
  struct Shared {
    std::mutex mutex;
    std::condition_variable released;
    std::map<std::string, std::thread::id, std::less<>> holders;
  };

  struct Node {
    bool is_directory = false;
    std::uint32_t permissions = 0;
    Bytes data;
    /// How much of the data a flush covers. Data only grows, except through truncate_tail(), which
    /// flushes.
    std::size_t durable_bytes = 0;
    std::uint32_t durable_permissions = 0;
    /// The value of changes_ when the data or the permissions last changed: what status() gives as
    /// both times. Never the same for two states of one file.
    std::int64_t changed = 0;
    std::map<std::string, std::size_t> entries;
    std::map<std::string, std::size_t> durable_entries;
  };

  // These are called with the mutex held.
  void describe(std::size_t node, const std::string& path, std::string& out) const;
  void collect(std::size_t node, const std::string& path, std::vector<std::string>& out) const;
  [[nodiscard]] std::optional<std::size_t> find(const std::string& path) const;
  [[nodiscard]] std::optional<std::size_t> find_parent(const std::string& path) const;
  /// Records the operation and returns what the plan says. begin() also carries out a crash. Both
  /// are called without the mutex, because the plan may wait.
  [[nodiscard]] Fault start(OperationKind kind, const std::string& path, std::size_t bytes = 0);
  [[nodiscard]] Fault begin(OperationKind kind, const std::string& path);
  [[nodiscard]] static VaultResult<void> failure(const Fault& fault, std::string_view step);

  SyncMode mode_;
  std::vector<Node> nodes_;
  std::vector<Operation> operations_;
  std::size_t next_operation_ = 0;
  std::int64_t changes_ = 0;
  FaultPlan plan_;
  std::shared_ptr<Shared> shared_;
  VolumeInfo volume_;
};

}  // namespace agentforge::forensics::testing
