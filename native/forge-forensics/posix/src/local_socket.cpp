// The local channel of forge-accessd on macOS and Linux: a Unix domain socket.

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <utility>

#include <fcntl.h>
#include <poll.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/un.h>
#include <unistd.h>

#include "local_channel.hpp"

namespace agentforge::forensics {
namespace {

constexpr mode_t kPrivateFile = 0600;
constexpr mode_t kOthers = 0077;
constexpr int kBacklog = 16;
constexpr int kLongestPollMs = 1000;

[[nodiscard]] VaultError errno_error(std::string_view step, VaultErrorCode code) {
  return {code, std::string(step) + " failed, errno " + std::to_string(errno)};
}

template <typename T>
[[nodiscard]] VaultResult<T> errno_failure(std::string_view step,
                                           VaultErrorCode code = VaultErrorCode::io_error) {
  return VaultResult<T>::failure(errno_error(step, code));
}

class Descriptor {
 public:
  explicit Descriptor(int fd) noexcept : fd_(fd) {}
  Descriptor(Descriptor&& other) noexcept : fd_(std::exchange(other.fd_, -1)) {}
  Descriptor(const Descriptor&) = delete;
  Descriptor& operator=(const Descriptor&) = delete;
  Descriptor& operator=(Descriptor&&) = delete;
  ~Descriptor() {
    if (fd_ >= 0) {
      ::close(fd_);
    }
  }
  [[nodiscard]] int get() const noexcept { return fd_; }
  [[nodiscard]] bool valid() const noexcept { return fd_ >= 0; }

 private:
  int fd_;
};

/// Close on exec, never block, and no signal when the other end is gone.
[[nodiscard]] bool prepare(int fd) {
  // NOLINTBEGIN(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
  const int flags = ::fcntl(fd, F_GETFL);
  const bool prepared = flags >= 0 && ::fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0 &&
                        ::fcntl(fd, F_SETFD, FD_CLOEXEC) == 0;
  // NOLINTEND(cppcoreguidelines-pro-type-vararg)
#if defined(SO_NOSIGPIPE)
  const int on = 1;
  return prepared && ::setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof(on)) == 0;
#else
  return prepared;
#endif
}

/// Milliseconds until `until`, at most one poll's worth. Zero or less: the time is over.
[[nodiscard]] int left_ms(LocalConnection::Time until) {
  const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(
                        until - std::chrono::steady_clock::now())
                        .count();
  return static_cast<int>(std::clamp<std::int64_t>(left, 0, kLongestPollMs));
}

/// Waits until the socket can be read or written. False at `until`.
[[nodiscard]] VaultResult<bool> wait_for(int fd, short events, LocalConnection::Time until) {
  while (true) {
    const int wait = left_ms(until);
    if (wait <= 0) {
      return VaultResult<bool>::success(false);
    }
    struct pollfd one {};
    one.fd = fd;
    one.events = events;
    const int ready = ::poll(&one, 1, wait);
    if (ready > 0) {
      return VaultResult<bool>::success(true);
    }
    if (ready < 0 && errno != EINTR) {
      return errno_failure<bool>("poll");
    }
  }
}

class PosixConnection final : public LocalConnection {
 public:
  explicit PosixConnection(Descriptor fd) noexcept : fd_(std::move(fd)) {}

  [[nodiscard]] VaultResult<std::uint32_t> peer_user() override {
#if defined(__linux__)
    struct ucred peer {};
    socklen_t size = sizeof(peer);
    if (::getsockopt(fd_.get(), SOL_SOCKET, SO_PEERCRED, &peer, &size) != 0) {
      return errno_failure<std::uint32_t>("SO_PEERCRED");
    }
    return VaultResult<std::uint32_t>::success(static_cast<std::uint32_t>(peer.uid));
#else
    uid_t user = 0;
    gid_t group = 0;
    if (::getpeereid(fd_.get(), &user, &group) != 0) {
      return errno_failure<std::uint32_t>("getpeereid");
    }
    return VaultResult<std::uint32_t>::success(static_cast<std::uint32_t>(user));
#endif
  }

  [[nodiscard]] VaultResult<void> read_exact(std::span<std::uint8_t> into, Time until) override {
    std::size_t done = 0;
    while (done < into.size()) {
      const auto ready = wait_for(fd_.get(), POLLIN, until);
      if (!ready) {
        return VaultResult<void>::failure(ready.error());
      }
      if (!ready.value()) {
        return vault_fail<void>(VaultErrorCode::lock_timeout, "nothing more arrived in time");
      }
      const auto rest = into.subspan(done);
      const ssize_t got = ::recv(fd_.get(), rest.data(), rest.size(), 0);
      if (got == 0) {
        return vault_fail<void>(VaultErrorCode::io_error, "the other end closed the connection");
      }
      if (got < 0) {
        if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) {
          continue;
        }
        return errno_failure<void>("recv");
      }
      done += static_cast<std::size_t>(got);
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> write_all(ByteView bytes, Time until) override {
#if defined(MSG_NOSIGNAL)
    constexpr int kFlags = MSG_NOSIGNAL;
#else
    constexpr int kFlags = 0;
#endif
    std::size_t done = 0;
    while (done < bytes.size()) {
      const auto ready = wait_for(fd_.get(), POLLOUT, until);
      if (!ready) {
        return VaultResult<void>::failure(ready.error());
      }
      if (!ready.value()) {
        return vault_fail<void>(VaultErrorCode::lock_timeout, "the other end did not read in time");
      }
      const auto rest = bytes.subspan(done);
      const ssize_t sent = ::send(fd_.get(), rest.data(), rest.size(), kFlags);
      if (sent < 0) {
        if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) {
          continue;
        }
        return errno_failure<void>("send");
      }
      done += static_cast<std::size_t>(sent);
    }
    return VaultResult<void>::success();
  }

 private:
  Descriptor fd_;
};

/// The address of a socket file. invalid_argument when the path does not fit.
[[nodiscard]] VaultResult<struct sockaddr_un> address_of(const std::string& path) {
  struct sockaddr_un address {};
  address.sun_family = AF_UNIX;
  if (path.empty() || path.front() != '/' || path.size() >= sizeof(address.sun_path)) {
    return vault_fail<struct sockaddr_un>(VaultErrorCode::invalid_argument,
                                          "the socket path must be absolute and shorter than " +
                                              std::to_string(sizeof(address.sun_path)) + " bytes");
  }
  std::memcpy(&address.sun_path[0], path.data(), path.size());
  return VaultResult<struct sockaddr_un>::success(address);
}

[[nodiscard]] Descriptor new_socket() { return Descriptor(::socket(AF_UNIX, SOCK_STREAM, 0)); }

class PosixListener final : public LocalListener {
 public:
  PosixListener(Descriptor lock, Descriptor socket, std::string path) noexcept
      : lock_(std::move(lock)), socket_(std::move(socket)), path_(std::move(path)) {}
  PosixListener(const PosixListener&) = delete;
  PosixListener& operator=(const PosixListener&) = delete;
  PosixListener(PosixListener&&) = delete;
  PosixListener& operator=(PosixListener&&) = delete;
  ~PosixListener() override {
    // The lock is still held, so the file is this listener's.
    ::unlink(path_.c_str());
  }

  [[nodiscard]] VaultResult<std::unique_ptr<LocalConnection>> accept(
      std::chrono::milliseconds wait) override {
    using Accepted = VaultResult<std::unique_ptr<LocalConnection>>;
    const auto ready = wait_for(socket_.get(), POLLIN, std::chrono::steady_clock::now() + wait);
    if (!ready) {
      return Accepted::failure(ready.error());
    }
    if (!ready.value()) {
      return Accepted::success(nullptr);
    }
    Descriptor fd(::accept(socket_.get(), nullptr, nullptr));
    if (!fd.valid()) {
      if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK || errno == ECONNABORTED) {
        return Accepted::success(nullptr);
      }
      return errno_failure<std::unique_ptr<LocalConnection>>("accept");
    }
    if (!prepare(fd.get())) {
      // The trouble of one connection and not of the listener. macOS, for one, sets no option on a
      // connection that its caller has left already. It is dropped, and the next caller is taken.
      return Accepted::success(nullptr);
    }
    return Accepted::success(std::make_unique<PosixConnection>(std::move(fd)));
  }

 private:
  Descriptor lock_;
  Descriptor socket_;
  std::string path_;
};

}  // namespace

VaultResult<std::unique_ptr<LocalListener>> listen_local(const std::string& path) {
  using Listening = std::unique_ptr<LocalListener>;
  const auto address = address_of(path);
  if (!address) {
    return VaultResult<Listening>::failure(address.error());
  }
  const auto slash = path.rfind('/');
  const std::string directory = slash == 0 ? "/" : path.substr(0, slash);
  struct stat info {};
  if (::lstat(directory.c_str(), &info) != 0) {
    return errno_failure<Listening>("look at the socket's directory", VaultErrorCode::not_found);
  }
  if (!S_ISDIR(info.st_mode) || info.st_uid != ::geteuid() || (info.st_mode & kOthers) != 0) {
    return vault_fail<Listening>(
        VaultErrorCode::unsafe_path,
        "the socket's directory must belong to this user and be closed to others (0700): " +
            directory);
  }
  const std::string lock_path = path + ".lock";
  // NOLINTBEGIN(cppcoreguidelines-pro-type-vararg): open(2) is variadic.
  Descriptor lock(
      ::open(lock_path.c_str(), O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, kPrivateFile));
  // NOLINTEND(cppcoreguidelines-pro-type-vararg)
  if (!lock.valid()) {
    return errno_failure<Listening>("open the socket's lock file");
  }
  if (::flock(lock.get(), LOCK_EX | LOCK_NB) != 0) {
    return errno == EWOULDBLOCK ? vault_fail<Listening>(VaultErrorCode::already_exists,
                                                        "another service listens on " + path)
                                : errno_failure<Listening>("lock the socket's lock file");
  }
  // With the lock held, a file at the path is what a service that no longer runs left behind.
  if (::lstat(path.c_str(), &info) == 0) {
    if (!S_ISSOCK(info.st_mode) || info.st_uid != ::geteuid()) {
      return vault_fail<Listening>(VaultErrorCode::unsafe_path,
                                   "something that is not this user's socket is at " + path);
    }
    if (::unlink(path.c_str()) != 0) {
      return errno_failure<Listening>("remove the old socket");
    }
  } else if (errno != ENOENT) {
    return errno_failure<Listening>("look at the socket path");
  }
  Descriptor socket = new_socket();
  if (!socket.valid() || !prepare(socket.get())) {
    return errno_failure<Listening>("create the socket");
  }
  // NOLINTBEGIN(cppcoreguidelines-pro-type-reinterpret-cast): the sockets interface asks for it.
  if (::bind(socket.get(), reinterpret_cast<const struct sockaddr*>(&address.value()),
             sizeof(address.value())) != 0) {
    return errno_failure<Listening>("bind the socket");
  }
  // NOLINTEND(cppcoreguidelines-pro-type-reinterpret-cast)
  // Nobody can connect before listen(), so the file is private before anyone can use it.
  if (::chmod(path.c_str(), kPrivateFile) != 0 || ::listen(socket.get(), kBacklog) != 0) {
    const auto error = errno_error("open the socket for callers", VaultErrorCode::io_error);
    ::unlink(path.c_str());
    return VaultResult<Listening>::failure(error);
  }
  return VaultResult<Listening>::success(
      std::make_unique<PosixListener>(std::move(lock), std::move(socket), path));
}

VaultResult<std::unique_ptr<LocalConnection>> connect_local(const std::string& path) {
  using Connected = std::unique_ptr<LocalConnection>;
  const auto address = address_of(path);
  if (!address) {
    return VaultResult<Connected>::failure(address.error());
  }
  Descriptor socket = new_socket();
  if (!socket.valid()) {
    return errno_failure<Connected>("create the socket");
  }
  // A local socket connects at once or not at all, so this one call may block.
  // NOLINTBEGIN(cppcoreguidelines-pro-type-reinterpret-cast): the sockets interface asks for it.
  while (::connect(socket.get(), reinterpret_cast<const struct sockaddr*>(&address.value()),
                   sizeof(address.value())) != 0) {
    // NOLINTEND(cppcoreguidelines-pro-type-reinterpret-cast)
    if (errno == EINTR) {
      continue;
    }
    return errno == ENOENT || errno == ECONNREFUSED
               ? vault_fail<Connected>(VaultErrorCode::not_found, "nothing listens on " + path)
               : errno_failure<Connected>("connect");
  }
  if (!prepare(socket.get())) {
    return errno_failure<Connected>("prepare the connection");
  }
  return VaultResult<Connected>::success(std::make_unique<PosixConnection>(std::move(socket)));
}

std::uint32_t process_user() noexcept { return static_cast<std::uint32_t>(::geteuid()); }

}  // namespace agentforge::forensics
