#pragma once

// POSIX socket helpers of the TLS library (internal): owned descriptors, a wake pipe, bounded
// waits, a non-blocking connect and a loopback-only listen. macOS and Linux.

#include <chrono>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"

namespace agentforge::sensor::tls::detail {

using transport::ConnectionError;
using transport::ConnectionErrorCode;
using Deadline = std::chrono::steady_clock::time_point;

[[nodiscard]] Deadline deadline_after(std::chrono::milliseconds timeout) noexcept;
/// Milliseconds left until `deadline`, at least 0.
[[nodiscard]] int remaining_ms(Deadline deadline) noexcept;
[[nodiscard]] ConnectionError error(ConnectionErrorCode code, std::string message);
/// "<what>: <strerror(errno_value)>".
[[nodiscard]] ConnectionError system_error(ConnectionErrorCode code, std::string_view what,
                                           int errno_value);

/// An owned file descriptor.
class Fd {
 public:
  Fd() noexcept = default;
  explicit Fd(int fd) noexcept : fd_(fd) {}
  ~Fd() { reset(); }
  Fd(Fd&& other) noexcept : fd_(std::exchange(other.fd_, -1)) {}
  Fd& operator=(Fd&& other) noexcept {
    if (this != &other) {
      reset();
      fd_ = std::exchange(other.fd_, -1);
    }
    return *this;
  }
  Fd(const Fd&) = delete;
  Fd& operator=(const Fd&) = delete;

  [[nodiscard]] int get() const noexcept { return fd_; }
  [[nodiscard]] bool valid() const noexcept { return fd_ >= 0; }
  void reset() noexcept;

 private:
  int fd_{-1};
};

/// A pipe whose read end becomes readable, for good, once signal() is called: a poll() that also
/// watches it returns at once from then on.
class WakePipe {
 public:
  [[nodiscard]] static Result<WakePipe, ConnectionError> create();
  void signal() const noexcept;
  [[nodiscard]] int read_fd() const noexcept { return read_.get(); }

 private:
  Fd read_;
  Fd write_;
};

enum class WaitResult : std::uint8_t { ready, timed_out, woken, failed };

/// Waits until `fd` has one of `events` (POLLIN, POLLOUT), the wake descriptor (if >= 0) is
/// readable, or the deadline passes. EINTR is retried with the time left. `ready` also covers
/// error and hang-up conditions on `fd`: the next I/O call reports them.
[[nodiscard]] WaitResult wait_for(int fd, short events, int wake_fd, Deadline deadline) noexcept;

/// Non-blocking, close-on-exec, and on macOS SO_NOSIGPIPE.
[[nodiscard]] Result<void, ConnectionError> prepare_socket(int fd);

/// Flags for send(2): MSG_NOSIGNAL where it exists (Linux), so a write to a reset connection
/// fails with EPIPE instead of raising SIGPIPE. macOS uses SO_NOSIGPIPE instead.
[[nodiscard]] int send_flags() noexcept;

/// True for an IPv4 or IPv6 literal.
[[nodiscard]] bool is_ip_literal(std::string_view text);
/// True for an IPv4 literal in 127.0.0.0/8 or the IPv6 literal ::1.
[[nodiscard]] bool is_loopback_literal(std::string_view text);

/// Resolves `host` and connects to the first address that accepts, within `timeout`. TCP_NODELAY
/// is set. Name resolution uses the system resolver and is not bounded by the timeout; an IP
/// literal involves no lookup.
[[nodiscard]] Result<Fd, ConnectionError> connect_tcp(const std::string& host, std::uint16_t port,
                                                      std::chrono::milliseconds timeout);

struct BoundSocket {
  Fd socket;
  std::uint16_t port{0};
};

/// Binds and listens on a loopback IP literal (refused otherwise with `configuration`).
[[nodiscard]] Result<BoundSocket, ConnectionError> listen_loopback(const std::string& address,
                                                                   std::uint16_t port, int backlog);

/// Accepts one connection without waiting (the caller polled first): nullopt-like empty Fd when
/// none is pending. The accepted socket is prepared with prepare_socket and TCP_NODELAY.
[[nodiscard]] Result<Fd, ConnectionError> accept_ready(int listen_fd);

}  // namespace agentforge::sensor::tls::detail
