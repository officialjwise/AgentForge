#include "memory_file_system.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <utility>
#include <vector>

namespace agentforge::sensor::spool::testing {
namespace {

constexpr std::uint32_t kPrivateFile = 0600;
constexpr std::uint32_t kPrivateDirectory = 0700;

Error io_error(const std::string& what, const std::string& path) {
  return Error{ErrorCode::io_error, what + " '" + path + "'"};
}

}  // namespace

class MemoryFileSystem::File final : public WritableFile {
 public:
  File(MemoryFileSystem& owner, std::size_t inode, std::size_t generation, std::string path)
      : owner_(owner), inode_(inode), generation_(generation), path_(std::move(path)) {}

  Result<void> append(std::span<const std::uint8_t> data) override {
    const std::lock_guard lock(owner_.mutex_);
    if (auto open = usable(); !open) {
      return open;
    }
    bool torn = false;
    if (auto allowed = owner_.begin_mutation("append", &torn); !allowed) {
      if (torn) {
        auto& inode = owner_.inodes_.at(inode_);
        const auto half = data.first(data.size() / 2);
        inode.data.insert(inode.data.end(), half.begin(), half.end());
        inode.durable = inode.data;
      }
      return allowed;
    }
    auto& inode = owner_.inodes_.at(inode_);
    inode.data.insert(inode.data.end(), data.begin(), data.end());
    return Result<void>::success();
  }

  Result<void> sync() override {
    const std::lock_guard lock(owner_.mutex_);
    if (auto open = usable(); !open) {
      return open;
    }
    if (auto allowed = owner_.begin_mutation("sync"); !allowed) {
      return allowed;
    }
    auto& inode = owner_.inodes_.at(inode_);
    inode.durable = inode.data;
    return Result<void>::success();
  }

  Result<void> close() override {
    const std::lock_guard lock(owner_.mutex_);
    closed_ = true;
    return Result<void>::success();
  }

 private:
  [[nodiscard]] Result<void> usable() const {
    if (closed_ || generation_ != owner_.generation_) {
      return Result<void>::failure(io_error("file is closed or lost in a crash", path_));
    }
    return Result<void>::success();
  }

  MemoryFileSystem& owner_;
  std::size_t inode_;
  std::size_t generation_;
  std::string path_;
  bool closed_{false};
};

class MemoryFileSystem::Lock final : public FileLock {
 public:
  Lock(MemoryFileSystem& owner, std::size_t inode, std::size_t number)
      : owner_(owner), inode_(inode), number_(number) {}
  Lock(const Lock&) = delete;
  Lock& operator=(const Lock&) = delete;
  Lock(Lock&&) = delete;
  Lock& operator=(Lock&&) = delete;
  ~Lock() override {
    const std::lock_guard lock(owner_.mutex_);
    const auto held = owner_.locks_.find(inode_);
    if (held != owner_.locks_.end() && held->second == number_) {
      owner_.locks_.erase(held);
    }
  }

 private:
  MemoryFileSystem& owner_;
  std::size_t inode_;
  std::size_t number_;
};

MemoryFileSystem::MemoryFileSystem() = default;
MemoryFileSystem::~MemoryFileSystem() = default;

std::string MemoryFileSystem::parent_of(const std::string& path) {
  const auto slash = path.find_last_of('/');
  return slash == std::string::npos ? std::string() : path.substr(0, slash);
}

MemoryFileSystem::Inode* MemoryFileSystem::find(const std::string& path) {
  const auto found = names_.find(path);
  return found == names_.end() ? nullptr : &inodes_.at(found->second);
}

const MemoryFileSystem::Inode* MemoryFileSystem::find(const std::string& path) const {
  const auto found = names_.find(path);
  return found == names_.end() ? nullptr : &inodes_.at(found->second);
}

Result<void> MemoryFileSystem::begin_mutation(const char* kind, bool* torn) {
  const std::size_t operation = operations_++;
  log_.emplace_back(kind);
  if (fail_from_ && (fail_once_ ? operation == *fail_from_ : operation >= *fail_from_)) {
    if (torn != nullptr) {
      *torn = torn_append_ && operation == *fail_from_;
    }
    return Result<void>::failure(
        Error{ErrorCode::io_error, std::string("injected failure: ") + kind});
  }
  return Result<void>::success();
}

Result<FileStatus> MemoryFileSystem::status(const std::string& path) {
  const std::lock_guard lock(mutex_);
  const Inode* inode = find(path);
  FileStatus status;
  if (inode != nullptr) {
    status.exists = true;
    status.is_directory = inode->directory;
    status.is_regular = !inode->directory;
    status.size = inode->data.size();
    status.permissions = inode->permissions;
    status.owned_by_process_user = inode->owned;
  }
  return Result<FileStatus>::success(status);
}

Result<void> MemoryFileSystem::create_private_directory(const std::string& path) {
  const std::lock_guard lock(mutex_);
  if (const Inode* existing = find(path)) {
    return existing->directory ? Result<void>::success()
                               : Result<void>::failure(io_error("not a directory", path));
  }
  if (auto allowed = begin_mutation("create_directory"); !allowed) {
    return allowed;
  }
  const std::string parent = parent_of(path);
  if (!parent.empty()) {
    const Inode* inode = find(parent);
    if (inode == nullptr || !inode->directory) {
      return Result<void>::failure(io_error("no parent directory for", path));
    }
  }
  const std::size_t id = next_inode_++;
  Inode inode;
  inode.directory = true;
  inode.permissions = kPrivateDirectory;
  inodes_.emplace(id, std::move(inode));
  names_[path] = id;
  durable_names_[path] = id;
  return Result<void>::success();
}

Result<std::vector<std::string>> MemoryFileSystem::list(const std::string& directory) {
  const std::lock_guard lock(mutex_);
  const Inode* inode = find(directory);
  if (inode == nullptr || !inode->directory) {
    return Result<std::vector<std::string>>::failure(io_error("cannot list", directory));
  }
  std::vector<std::string> names;
  for (const auto& [path, id] : names_) {
    if (parent_of(path) == directory) {
      names.push_back(path.substr(directory.size() + 1));
    }
  }
  return Result<std::vector<std::string>>::success(std::move(names));
}

Result<std::unique_ptr<WritableFile>> MemoryFileSystem::create_file(const std::string& path,
                                                                    CreateMode mode) {
  using Created = Result<std::unique_ptr<WritableFile>>;
  const std::lock_guard lock(mutex_);
  if (auto allowed = begin_mutation("create_file"); !allowed) {
    return Created::failure(allowed.error());
  }
  const Inode* parent = find(parent_of(path));
  if (parent == nullptr || !parent->directory) {
    return Created::failure(io_error("no parent directory for", path));
  }
  std::size_t id = 0;
  if (const auto found = names_.find(path); found != names_.end()) {
    Inode& inode = inodes_.at(found->second);
    if (mode == CreateMode::exclusive || inode.directory) {
      return Created::failure(io_error("file exists", path));
    }
    inode.data.clear();
    inode.permissions = kPrivateFile;
    id = found->second;
  } else {
    id = next_inode_++;
    Inode inode;
    inode.permissions = kPrivateFile;
    inodes_.emplace(id, std::move(inode));
    names_[path] = id;
  }
  return Created::success(std::make_unique<File>(*this, id, generation_, path));
}

Result<Bytes> MemoryFileSystem::read_file(const std::string& path, std::uint64_t max_bytes) {
  const std::lock_guard lock(mutex_);
  const Inode* inode = find(path);
  if (inode == nullptr || inode->directory) {
    return Result<Bytes>::failure(io_error("cannot open", path));
  }
  if (inode->data.size() > max_bytes) {
    return fail<Bytes>(ErrorCode::capacity_exceeded, "file too large '" + path + "'");
  }
  return Result<Bytes>::success(inode->data);
}

Result<Bytes> MemoryFileSystem::read_range(const std::string& path, std::uint64_t offset,
                                           std::uint64_t length) {
  const std::lock_guard lock(mutex_);
  const Inode* inode = find(path);
  if (inode == nullptr || inode->directory) {
    return Result<Bytes>::failure(io_error("cannot open", path));
  }
  if (offset > inode->data.size() || length > inode->data.size() - offset) {
    return fail<Bytes>(ErrorCode::io_error, "unexpected end of file '" + path + "'");
  }
  const auto range =
      std::span<const std::uint8_t>(inode->data)
          .subspan(static_cast<std::size_t>(offset), static_cast<std::size_t>(length));
  return Result<Bytes>::success(Bytes(range.begin(), range.end()));
}

Result<void> MemoryFileSystem::rename(const std::string& from, const std::string& to) {
  const std::lock_guard lock(mutex_);
  if (auto allowed = begin_mutation("rename"); !allowed) {
    return allowed;
  }
  const auto found = names_.find(from);
  if (found == names_.end()) {
    return Result<void>::failure(io_error("cannot rename", from));
  }
  const std::size_t id = found->second;
  names_.erase(found);
  names_[to] = id;
  return Result<void>::success();
}

Result<void> MemoryFileSystem::remove(const std::string& path) {
  const std::lock_guard lock(mutex_);
  if (auto allowed = begin_mutation("remove"); !allowed) {
    return allowed;
  }
  if (names_.erase(path) == 0) {
    return Result<void>::failure(io_error("cannot remove", path));
  }
  return Result<void>::success();
}

Result<void> MemoryFileSystem::sync_directory(const std::string& path) {
  const std::lock_guard lock(mutex_);
  if (auto allowed = begin_mutation("sync_directory"); !allowed) {
    return allowed;
  }
  const Inode* inode = find(path);
  if (inode == nullptr || !inode->directory) {
    return Result<void>::failure(io_error("cannot open directory", path));
  }
  std::erase_if(durable_names_, [&](const auto& item) {
    return parent_of(item.first) == path && !names_.contains(item.first);
  });
  for (const auto& [name, id] : names_) {
    if (parent_of(name) == path) {
      durable_names_[name] = id;
    }
  }
  return Result<void>::success();
}

Result<std::unique_ptr<FileLock>> MemoryFileSystem::try_lock(const std::string& path) {
  using Locked = Result<std::unique_ptr<FileLock>>;
  const std::lock_guard lock(mutex_);
  const Inode* parent = find(parent_of(path));
  if (parent == nullptr || !parent->directory) {
    return Locked::failure(io_error("no parent directory for", path));
  }
  if (!names_.contains(path)) {
    const std::size_t id = next_inode_++;
    Inode inode;
    inode.permissions = kPrivateFile;
    inodes_.emplace(id, std::move(inode));
    names_[path] = id;
  }
  const auto id = names_.at(path);
  const auto number = next_lock_++;
  if (!locks_.emplace(id, number).second) {
    return fail<std::unique_ptr<FileLock>>(ErrorCode::invalid_state,
                                           "'" + path + "' is locked by somebody else");
  }
  return Locked::success(std::make_unique<Lock>(*this, id, number));
}

void MemoryFileSystem::fail_from(std::size_t operation, bool torn_append) {
  const std::lock_guard lock(mutex_);
  fail_from_ = operation;
  torn_append_ = torn_append;
  fail_once_ = false;
}

void MemoryFileSystem::fail_once(std::size_t operation, bool torn_append) {
  const std::lock_guard lock(mutex_);
  fail_from_ = operation;
  torn_append_ = torn_append;
  fail_once_ = true;
}

void MemoryFileSystem::stop_failing() {
  const std::lock_guard lock(mutex_);
  fail_from_.reset();
}

void MemoryFileSystem::crash(CrashMode mode) {
  const std::lock_guard lock(mutex_);
  ++generation_;
  locks_.clear();
  fail_from_.reset();
  operations_ = 0;
  log_.clear();
  if (mode == CrashMode::keep_volatile) {
    durable_names_ = names_;
    for (auto& [id, inode] : inodes_) {
      inode.durable = inode.data;
    }
    return;
  }
  names_ = durable_names_;
  for (auto& [id, inode] : inodes_) {
    inode.data = inode.durable;
  }
}

std::size_t MemoryFileSystem::mutating_operations() const {
  const std::lock_guard lock(mutex_);
  return operations_;
}

std::vector<std::string> MemoryFileSystem::operation_log() const {
  const std::lock_guard lock(mutex_);
  return log_;
}

std::optional<Bytes> MemoryFileSystem::contents(const std::string& path) const {
  const std::lock_guard lock(mutex_);
  const Inode* inode = find(path);
  if (inode == nullptr || inode->directory) {
    return std::nullopt;
  }
  return inode->data;
}

void MemoryFileSystem::overwrite(const std::string& path, Bytes bytes) {
  const std::lock_guard lock(mutex_);
  if (Inode* inode = find(path)) {
    inode->data = std::move(bytes);
    inode->durable = inode->data;
  }
}

void MemoryFileSystem::set_permissions(const std::string& path, std::uint32_t permissions) {
  const std::lock_guard lock(mutex_);
  if (Inode* inode = find(path)) {
    inode->permissions = permissions;
  }
}

void MemoryFileSystem::set_owned_by_process_user(const std::string& path, bool owned) {
  const std::lock_guard lock(mutex_);
  if (Inode* inode = find(path)) {
    inode->owned = owned;
  }
}

}  // namespace agentforge::sensor::spool::testing
