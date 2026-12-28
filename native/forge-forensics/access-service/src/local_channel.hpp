#pragma once

#include <chrono>
#include <cstdint>
#include <memory>
#include <span>
#include <string>

#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"

/// A stream between two processes of one machine: a Unix domain socket. It has no network
/// address, so nothing outside the machine can reach it, and the operating system says which user
/// is at the other end. The implementation is in posix/, the one directory of this component with
/// operating-system headers.
namespace agentforge::forensics {

class LocalConnection {
 public:
  using Time = std::chrono::steady_clock::time_point;

  LocalConnection() = default;
  LocalConnection(const LocalConnection&) = delete;
  LocalConnection& operator=(const LocalConnection&) = delete;
  LocalConnection(LocalConnection&&) = delete;
  LocalConnection& operator=(LocalConnection&&) = delete;
  virtual ~LocalConnection() = default;

  /// The user of the process at the other end, as the operating system states it. Nothing the
  /// other end sends can change it.
  [[nodiscard]] virtual VaultResult<std::uint32_t> peer_user() = 0;
  /// Fills `into` completely. io_error when the other end closed first, lock_timeout at `until`.
  [[nodiscard]] virtual VaultResult<void> read_exact(std::span<std::uint8_t> into, Time until) = 0;
  /// Writes every byte. io_error when the other end is gone, lock_timeout at `until`.
  [[nodiscard]] virtual VaultResult<void> write_all(ByteView bytes, Time until) = 0;
};

class LocalListener {
 public:
  LocalListener() = default;
  LocalListener(const LocalListener&) = delete;
  LocalListener& operator=(const LocalListener&) = delete;
  LocalListener(LocalListener&&) = delete;
  LocalListener& operator=(LocalListener&&) = delete;
  virtual ~LocalListener() = default;

  /// The next caller. Null when none came within `wait`, and when the one that came was gone again
  /// before it could be taken. An error means that nobody can be taken any more.
  [[nodiscard]] virtual VaultResult<std::unique_ptr<LocalConnection>> accept(
      std::chrono::milliseconds wait) = 0;
};

/// Listens on a new socket file at `path`, which only this user can open (mode 0600). Its
/// directory must belong to this user and be closed to others (0700). A second file beside it,
/// `path` + ".lock", is locked for as long as the listener lives: a second service on the same
/// path is refused (already_exists), and a socket file that a dead service left is replaced.
/// When the listener is destroyed the socket file is removed.
[[nodiscard]] VaultResult<std::unique_ptr<LocalListener>> listen_local(const std::string& path);
/// not_found when nothing listens there.
[[nodiscard]] VaultResult<std::unique_ptr<LocalConnection>> connect_local(const std::string& path);
/// The user this process runs as.
[[nodiscard]] std::uint32_t process_user() noexcept;

}  // namespace agentforge::forensics
