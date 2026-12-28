#include "agentforge/forensics/memory_file_system.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/object_store.hpp"

namespace agentforge::forensics::testing {
namespace {

constexpr std::uint32_t kDirectoryMode = 0700;
constexpr std::uint32_t kFileMode = 0600;
constexpr std::uint32_t kSealedMode = 0400;
constexpr std::uint64_t kAvailableBytes = 1ULL << 40U;

[[nodiscard]] std::string parent_of(const std::string& path) {
  const auto slash = path.rfind('/');
  return slash == 0 ? "/" : path.substr(0, slash);
}

[[nodiscard]] std::string name_of(const std::string& path) {
  return path.substr(path.rfind('/') + 1);
}

}  // namespace

class MemoryLock final : public FileLock {
 public:
  MemoryLock(std::shared_ptr<MemoryFileSystem::Shared> shared, std::string path)
      : shared_(std::move(shared)), path_(std::move(path)) {}
  MemoryLock(const MemoryLock&) = delete;
  MemoryLock& operator=(const MemoryLock&) = delete;
  MemoryLock(MemoryLock&&) = delete;
  MemoryLock& operator=(MemoryLock&&) = delete;
  ~MemoryLock() override {
    {
      const std::scoped_lock guard(shared_->mutex);
      shared_->holders.erase(path_);
    }
    shared_->released.notify_all();
  }

 private:
  std::shared_ptr<MemoryFileSystem::Shared> shared_;
  std::string path_;
};

class MemoryAppendFile final : public AppendFile {
 public:
  MemoryAppendFile(MemoryFileSystem& files, std::size_t node, std::string path)
      : files_(&files), node_(node), path_(std::move(path)) {}

  [[nodiscard]] VaultResult<void> append(ByteView data) override {
    if (stopped_) {
      return vault_fail<void>(VaultErrorCode::writer_stopped, path_);
    }
    const auto write = [&](std::size_t bytes) {
      const std::scoped_lock guard(files_->shared_->mutex);
      auto& target = files_->nodes_[node_].data;
      target.insert(target.end(), data.begin(),
                    data.begin() + static_cast<std::ptrdiff_t>(std::min(bytes, data.size())));
      files_->nodes_[node_].changed = ++files_->changes_;
    };
    const Fault fault = files_->start(OperationKind::append, path_, data.size());
    if (fault.kind == Fault::Kind::crash) {
      write(fault.partial_bytes);
      throw SimulatedCrash{};
    }
    if (fault.kind == Fault::Kind::fail) {
      write(fault.partial_bytes);
      stopped_ = !fault.handle_survives;
      return MemoryFileSystem::failure(fault, "append");
    }
    write(data.size());
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> sync() override {
    if (stopped_) {
      return vault_fail<void>(VaultErrorCode::writer_stopped, path_);
    }
    const Fault fault = files_->begin(OperationKind::sync_file, path_);
    if (fault.kind == Fault::Kind::fail) {
      stopped_ = !fault.handle_survives;
      return MemoryFileSystem::failure(fault, "sync");
    }
    const std::scoped_lock guard(files_->shared_->mutex);
    auto& node = files_->nodes_[node_];
    node.durable_bytes = node.data.size();
    node.durable_permissions = node.permissions;
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<FileStatus> status() override {
    const std::scoped_lock guard(files_->shared_->mutex);
    const auto& node = files_->nodes_[node_];
    return VaultResult<FileStatus>::success(FileStatus{.exists = true,
                                                       .is_regular = true,
                                                       .is_directory = false,
                                                       .size = node.data.size(),
                                                       .permissions = node.permissions,
                                                       .owned_by_process_user = true,
                                                       .device = 1,
                                                       .file_number = node_ + 1,
                                                       .modified_ns = node.changed,
                                                       .changed_ns = node.changed});
  }

 private:
  MemoryFileSystem* files_;
  std::size_t node_;
  std::string path_;
  bool stopped_ = false;
};

std::string_view to_string(OperationKind kind) noexcept {
  switch (kind) {
    case OperationKind::create_directory:
      return "create_directory";
    case OperationKind::create_file:
      return "create_file";
    case OperationKind::open_append:
      return "open_append";
    case OperationKind::append:
      return "append";
    case OperationKind::sync_file:
      return "sync_file";
    case OperationKind::publish:
      return "publish";
    case OperationKind::seal:
      return "seal";
    case OperationKind::truncate_tail:
      return "truncate_tail";
    case OperationKind::remove:
      return "remove";
    case OperationKind::sync_directory:
      return "sync_directory";
    case OperationKind::lock:
      return "lock";
  }
  return "unknown";
}

MemoryFileSystem::MemoryFileSystem(SyncMode mode)
    : mode_(mode),
      shared_(std::make_shared<Shared>()),
      volume_{.supported = true, .type = "memory", .available_bytes = kAvailableBytes} {
  Node root;
  root.is_directory = true;
  root.permissions = root.durable_permissions = kDirectoryMode;
  nodes_.push_back(std::move(root));
}

void MemoryFileSystem::set_fault_plan(FaultPlan plan) {
  const std::scoped_lock guard(shared_->mutex);
  plan_ = std::move(plan);
}

void MemoryFileSystem::clear_operations() {
  const std::scoped_lock guard(shared_->mutex);
  operations_.clear();
}

void MemoryFileSystem::set_volume(VolumeInfo volume) {
  const std::scoped_lock guard(shared_->mutex);
  volume_ = std::move(volume);
}

std::unique_ptr<MemoryFileSystem> MemoryFileSystem::after_process_death() const {
  auto next = std::make_unique<MemoryFileSystem>(mode_);
  const std::scoped_lock guard(shared_->mutex);
  next->nodes_ = nodes_;
  next->changes_ = changes_;
  next->volume_ = volume_;
  return next;
}

std::unique_ptr<MemoryFileSystem> MemoryFileSystem::after_power_loss(std::size_t torn_bytes) const {
  auto next = after_process_death();
  for (auto& node : next->nodes_) {
    node.data.resize(std::min(node.data.size(), node.durable_bytes + torn_bytes));
    node.durable_bytes = node.data.size();
    node.permissions = node.durable_permissions;
    node.entries = node.durable_entries;
  }
  return next;
}

std::optional<std::size_t> MemoryFileSystem::find(const std::string& path) const {
  std::size_t node = 0;
  std::string_view rest(path);
  while (!rest.empty() && rest.front() == '/') {
    rest.remove_prefix(1);
    const auto name = rest.substr(0, rest.find('/'));
    if (name.empty()) {
      break;
    }
    const auto& entries = nodes_[node].entries;
    const auto found = entries.find(std::string(name));
    if (!nodes_[node].is_directory || found == entries.end()) {
      return std::nullopt;
    }
    node = found->second;
    rest.remove_prefix(name.size());
  }
  return node;
}

std::optional<std::size_t> MemoryFileSystem::find_parent(const std::string& path) const {
  const auto parent = find(parent_of(path));
  return parent.has_value() && nodes_[*parent].is_directory ? parent : std::nullopt;
}

Fault MemoryFileSystem::start(OperationKind kind, const std::string& path, std::size_t bytes) {
  Operation operation{.kind = kind, .path = path, .bytes = bytes};
  FaultPlan plan;
  std::size_t number = 0;
  {
    const std::scoped_lock guard(shared_->mutex);
    plan = plan_;
    number = next_operation_++;
  }
  const Fault fault = plan ? plan(number, operation) : Fault{};
  if (fault.kind != Fault::Kind::crash) {
    const std::scoped_lock guard(shared_->mutex);
    operations_.push_back(std::move(operation));
  }
  return fault;
}

Fault MemoryFileSystem::begin(OperationKind kind, const std::string& path) {
  const Fault fault = start(kind, path);
  if (fault.kind == Fault::Kind::crash) {
    throw SimulatedCrash{};
  }
  return fault;
}

VaultResult<void> MemoryFileSystem::failure(const Fault& fault, std::string_view step) {
  return vault_fail<void>(fault.error, "injected: " + std::string(step));
}

std::string MemoryFileSystem::content(const std::string& path) const {
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    throw std::runtime_error("no such file: " + path);
  }
  const auto& data = nodes_[*node].data;
  return {data.begin(), data.end()};
}

void MemoryFileSystem::overwrite(const std::string& path, std::string_view content) {
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    throw std::runtime_error("no such file: " + path);
  }
  nodes_[*node].data.assign(content.begin(), content.end());
  nodes_[*node].durable_bytes = content.size();
  nodes_[*node].changed = ++changes_;
}

void MemoryFileSystem::overwrite_unseen(const std::string& path, std::string_view content) {
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    throw std::runtime_error("no such file: " + path);
  }
  nodes_[*node].data.assign(content.begin(), content.end());
  nodes_[*node].durable_bytes = content.size();
}

void MemoryFileSystem::set_permissions(const std::string& path, std::uint32_t permissions) {
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    throw std::runtime_error("no such file: " + path);
  }
  nodes_[*node].permissions = nodes_[*node].durable_permissions = permissions;
  nodes_[*node].changed = ++changes_;
}

bool MemoryFileSystem::exists(const std::string& path) const {
  const std::scoped_lock guard(shared_->mutex);
  return find(path).has_value();
}

std::vector<std::string> MemoryFileSystem::files_under(const std::string& directory) const {
  const std::scoped_lock guard(shared_->mutex);
  std::vector<std::string> result;
  if (const auto node = find(directory); node.has_value()) {
    collect(*node, directory, result);
  }
  return result;
}

void MemoryFileSystem::collect(std::size_t node, const std::string& path,
                               std::vector<std::string>& out) const {
  for (const auto& [name, child] : nodes_[node].entries) {
    auto inner = path;
    inner.append("/").append(name);
    if (nodes_[child].is_directory) {
      collect(child, inner, out);
    } else {
      out.push_back(std::move(inner));
    }
  }
}

std::string MemoryFileSystem::fingerprint() const {
  std::string all;
  {
    const std::scoped_lock guard(shared_->mutex);
    describe(0, "", all);
  }
  const auto hash = object_hash(evidence::as_bytes(all));
  if (!hash) {
    throw std::runtime_error("no hash of the files");
  }
  return hash.value().to_string();
}

void MemoryFileSystem::describe(std::size_t node, const std::string& path, std::string& out) const {
  const auto& described = nodes_[node];
  for (const auto& line :
       {path, std::to_string(described.permissions), std::to_string(described.data.size())}) {
    out += line;
    out += '\n';
  }
  out.append(described.data.begin(), described.data.end());
  for (const auto& [name, child] : described.entries) {
    auto inner = path;
    inner += '/';
    inner += name;
    describe(child, inner, out);
  }
}

VaultResult<FileStatus> MemoryFileSystem::status(const std::string& path) {
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    return VaultResult<FileStatus>::success(FileStatus{});
  }
  const auto& found = nodes_[*node];
  return VaultResult<FileStatus>::success(FileStatus{.exists = true,
                                                     .is_regular = !found.is_directory,
                                                     .is_directory = found.is_directory,
                                                     .size = found.data.size(),
                                                     .permissions = found.permissions,
                                                     .owned_by_process_user = true,
                                                     .device = 1,
                                                     .file_number = *node + 1,
                                                     .modified_ns = found.changed,
                                                     .changed_ns = found.changed});
}

VaultResult<void> MemoryFileSystem::create_directory(const std::string& path) {
  if (const auto fault = begin(OperationKind::create_directory, path);
      fault.kind == Fault::Kind::fail) {
    return failure(fault, "create_directory");
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto parent = find_parent(path);
  if (!parent.has_value()) {
    return vault_fail<void>(VaultErrorCode::not_found, path);
  }
  if (find(path).has_value()) {
    return vault_fail<void>(VaultErrorCode::already_exists, path);
  }
  Node node;
  node.is_directory = true;
  node.permissions = node.durable_permissions = kDirectoryMode;
  nodes_.push_back(std::move(node));
  nodes_[*parent].entries.emplace(name_of(path), nodes_.size() - 1);
  return VaultResult<void>::success();
}

VaultResult<std::vector<std::string>> MemoryFileSystem::list(const std::string& path) {
  using Names = std::vector<std::string>;
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value() || !nodes_[*node].is_directory) {
    return vault_fail<Names>(VaultErrorCode::not_found, path);
  }
  Names names;
  for (const auto& [name, child] : nodes_[*node].entries) {
    names.push_back(name);
  }
  return VaultResult<Names>::success(std::move(names));
}

VaultResult<std::unique_ptr<AppendFile>> MemoryFileSystem::create_file(const std::string& path) {
  using Created = std::unique_ptr<AppendFile>;
  if (const auto fault = begin(OperationKind::create_file, path); fault.kind == Fault::Kind::fail) {
    return VaultResult<Created>::failure(failure(fault, "create_file").error());
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto parent = find_parent(path);
  if (!parent.has_value()) {
    return vault_fail<Created>(VaultErrorCode::not_found, path);
  }
  if (find(path).has_value()) {
    return vault_fail<Created>(VaultErrorCode::already_exists, path);
  }
  Node node;
  node.permissions = node.durable_permissions = kFileMode;
  nodes_.push_back(std::move(node));
  nodes_[*parent].entries.emplace(name_of(path), nodes_.size() - 1);
  return VaultResult<Created>::success(
      std::make_unique<MemoryAppendFile>(*this, nodes_.size() - 1, path));
}

VaultResult<std::unique_ptr<AppendFile>> MemoryFileSystem::open_append(const std::string& path) {
  using Opened = std::unique_ptr<AppendFile>;
  if (const auto fault = begin(OperationKind::open_append, path); fault.kind == Fault::Kind::fail) {
    return VaultResult<Opened>::failure(failure(fault, "open_append").error());
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    return vault_fail<Opened>(VaultErrorCode::not_found, path);
  }
  if (nodes_[*node].is_directory || (nodes_[*node].permissions & 0200U) == 0) {
    return vault_fail<Opened>(VaultErrorCode::io_error, path);
  }
  return VaultResult<Opened>::success(std::make_unique<MemoryAppendFile>(*this, *node, path));
}

VaultResult<Bytes> MemoryFileSystem::read_range(const std::string& path, std::uint64_t offset,
                                                std::size_t max_bytes) {
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value() || nodes_[*node].is_directory) {
    return vault_fail<Bytes>(VaultErrorCode::not_found, path);
  }
  const auto& data = nodes_[*node].data;
  const auto from = std::min<std::uint64_t>(offset, data.size());
  const auto count = std::min<std::uint64_t>(max_bytes, data.size() - from);
  const auto begin = data.begin() + static_cast<std::ptrdiff_t>(from);
  return VaultResult<Bytes>::success(Bytes(begin, begin + static_cast<std::ptrdiff_t>(count)));
}

VaultResult<void> MemoryFileSystem::publish(const std::string& from, const std::string& to) {
  if (const auto fault = begin(OperationKind::publish, to); fault.kind == Fault::Kind::fail) {
    return failure(fault, "publish");
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(from);
  const auto old_parent = find_parent(from);
  const auto new_parent = find_parent(to);
  if (!node.has_value() || !old_parent.has_value() || !new_parent.has_value()) {
    return vault_fail<void>(VaultErrorCode::not_found, from);
  }
  if (find(to).has_value()) {
    return vault_fail<void>(VaultErrorCode::already_exists, to);
  }
  nodes_[*new_parent].entries.emplace(name_of(to), *node);
  nodes_[*old_parent].entries.erase(name_of(from));
  return VaultResult<void>::success();
}

VaultResult<void> MemoryFileSystem::seal(const std::string& path) {
  if (const auto fault = begin(OperationKind::seal, path); fault.kind == Fault::Kind::fail) {
    return failure(fault, "seal");
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    return vault_fail<void>(VaultErrorCode::not_found, path);
  }
  nodes_[*node].permissions = kSealedMode;
  nodes_[*node].changed = ++changes_;
  return VaultResult<void>::success();
}

VaultResult<void> MemoryFileSystem::truncate_tail(const std::string& path, std::uint64_t size) {
  if (const auto fault = begin(OperationKind::truncate_tail, path);
      fault.kind == Fault::Kind::fail) {
    return failure(fault, "truncate_tail");
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value()) {
    return vault_fail<void>(VaultErrorCode::not_found, path);
  }
  auto& target = nodes_[*node];
  if (target.data.size() <= size) {
    return vault_fail<void>(VaultErrorCode::invalid_argument, path);
  }
  target.data.resize(static_cast<std::size_t>(size));
  target.durable_bytes = target.data.size();
  target.changed = ++changes_;
  return VaultResult<void>::success();
}

VaultResult<void> MemoryFileSystem::remove(const std::string& path) {
  if (const auto fault = begin(OperationKind::remove, path); fault.kind == Fault::Kind::fail) {
    return failure(fault, "remove");
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  const auto parent = find_parent(path);
  if (!node.has_value() || !parent.has_value() || nodes_[*node].is_directory) {
    return vault_fail<void>(VaultErrorCode::not_found, path);
  }
  nodes_[*parent].entries.erase(name_of(path));
  return VaultResult<void>::success();
}

VaultResult<void> MemoryFileSystem::sync_directory(const std::string& path) {
  if (const auto fault = begin(OperationKind::sync_directory, path);
      fault.kind == Fault::Kind::fail) {
    return failure(fault, "sync_directory");
  }
  const std::scoped_lock guard(shared_->mutex);
  const auto node = find(path);
  if (!node.has_value() || !nodes_[*node].is_directory) {
    return vault_fail<void>(VaultErrorCode::not_found, path);
  }
  nodes_[*node].durable_entries = nodes_[*node].entries;
  return VaultResult<void>::success();
}

VaultResult<std::unique_ptr<FileLock>> MemoryFileSystem::lock(const std::string& path,
                                                              std::chrono::milliseconds timeout,
                                                              std::string_view /*holder*/) {
  using Locked = std::unique_ptr<FileLock>;
  if (const auto fault = begin(OperationKind::lock, path); fault.kind == Fault::Kind::fail) {
    return VaultResult<Locked>::failure(failure(fault, "lock").error());
  }
  std::unique_lock guard(shared_->mutex);
  const auto parent = find_parent(path);
  if (!parent.has_value()) {
    return vault_fail<Locked>(VaultErrorCode::not_found, path);
  }
  auto& holders = shared_->holders;
  const auto self = std::this_thread::get_id();
  const auto held = holders.find(path);
  const bool in_vain = held != holders.end() && held->second == self;
  if (in_vain ||
      !shared_->released.wait_for(guard, timeout, [&] { return !holders.contains(path); })) {
    return vault_fail<Locked>(VaultErrorCode::lock_timeout, path);
  }
  holders.emplace(path, self);
  if (!find(path).has_value()) {
    Node node;
    node.permissions = node.durable_permissions = kFileMode;
    nodes_.push_back(std::move(node));
    nodes_[*parent].entries.emplace(name_of(path), nodes_.size() - 1);
  }
  guard.unlock();
  return VaultResult<Locked>::success(std::make_unique<MemoryLock>(shared_, path));
}

VaultResult<VolumeInfo> MemoryFileSystem::volume(const std::string& path) {
  const std::scoped_lock guard(shared_->mutex);
  if (!find(path).has_value()) {
    return vault_fail<VolumeInfo>(VaultErrorCode::not_found, path);
  }
  return VaultResult<VolumeInfo>::success(volume_);
}

VaultResult<std::string> MemoryFileSystem::resolve(const std::string& path) {
  const std::scoped_lock guard(shared_->mutex);
  if (!find(path).has_value()) {
    return vault_fail<std::string>(VaultErrorCode::not_found, path);
  }
  return VaultResult<std::string>::success(path);
}

}  // namespace agentforge::forensics::testing
