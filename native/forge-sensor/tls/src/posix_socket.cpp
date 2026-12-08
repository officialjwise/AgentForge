#include "posix_socket.hpp"

#include <array>
#include <cerrno>
#include <climits>
#include <cstring>
#include <memory>
#include <system_error>

#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

namespace agentforge::sensor::tls::detail {
namespace {

using AddressList = std::unique_ptr<addrinfo, decltype(&freeaddrinfo)>;

Result<void, ConnectionError> add_status_flags(int fd, int flags, int fd_flags) {
  using R = Result<void, ConnectionError>;
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
  const int current = ::fcntl(fd, F_GETFL);
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
  if (current < 0 || ::fcntl(fd, F_SETFL, current | flags) < 0) {
    return R::failure(system_error(ConnectionErrorCode::network, "fcntl(F_SETFL)", errno));
  }
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
  const int descriptor = ::fcntl(fd, F_GETFD);
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
  if (descriptor < 0 || ::fcntl(fd, F_SETFD, descriptor | fd_flags) < 0) {
    return R::failure(system_error(ConnectionErrorCode::network, "fcntl(F_SETFD)", errno));
  }
  return R::success();
}

void set_no_delay(int fd) noexcept {
  const int on = 1;
  // Best effort: a socket without TCP_NODELAY still works, only with more latency.
  static_cast<void>(::setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &on, sizeof(on)));
}

}  // namespace

Deadline deadline_after(std::chrono::milliseconds timeout) noexcept {
  return std::chrono::steady_clock::now() + std::max(timeout, std::chrono::milliseconds{0});
}

int remaining_ms(Deadline deadline) noexcept {
  const auto left =
      std::chrono::ceil<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now());
  if (left.count() <= 0) {
    return 0;
  }
  return left.count() > INT_MAX ? INT_MAX : static_cast<int>(left.count());
}

ConnectionError error(ConnectionErrorCode code, std::string message) {
  return ConnectionError{code, std::move(message)};
}

ConnectionError system_error(ConnectionErrorCode code, std::string_view what, int errno_value) {
  std::string message(what);
  message += ": ";
  message += std::generic_category().message(errno_value);
  return ConnectionError{code, std::move(message)};
}

void Fd::reset() noexcept {
  if (fd_ >= 0) {
    static_cast<void>(::close(fd_));
    fd_ = -1;
  }
}

Result<WakePipe, ConnectionError> WakePipe::create() {
  using R = Result<WakePipe, ConnectionError>;
  std::array<int, 2> fds{-1, -1};
  if (::pipe(fds.data()) != 0) {
    return R::failure(system_error(ConnectionErrorCode::internal, "pipe", errno));
  }
  WakePipe pipe;
  pipe.read_ = Fd(fds[0]);
  pipe.write_ = Fd(fds[1]);
  for (const int fd : fds) {
    if (auto flagged = add_status_flags(fd, O_NONBLOCK, FD_CLOEXEC); !flagged) {
      return R::failure(std::move(flagged).error());
    }
  }
  return R::success(std::move(pipe));
}

void WakePipe::signal() const noexcept {
  const char byte = 1;
  // A full pipe is already readable, which is all a wake-up needs.
  static_cast<void>(::write(write_.get(), &byte, 1));
}

WaitResult wait_for(int fd, short events, int wake_fd, Deadline deadline) noexcept {
  for (;;) {
    std::array<pollfd, 2> fds{};
    fds[0].fd = fd;
    fds[0].events = events;
    nfds_t count = 1;
    if (wake_fd >= 0) {
      fds[1].fd = wake_fd;
      fds[1].events = POLLIN;
      count = 2;
    }
    const int timeout = remaining_ms(deadline);
    const int ready = ::poll(fds.data(), count, timeout);
    if (ready < 0) {
      if (errno == EINTR) {
        continue;
      }
      return WaitResult::failed;
    }
    if (count == 2 && (fds[1].revents & POLLIN) != 0) {
      return WaitResult::woken;
    }
    if ((fds[0].revents & (events | POLLERR | POLLHUP | POLLNVAL)) != 0) {
      return WaitResult::ready;
    }
    if (timeout == 0 || std::chrono::steady_clock::now() >= deadline) {
      return WaitResult::timed_out;
    }
  }
}

Result<void, ConnectionError> prepare_socket(int fd) {
  if (auto flagged = add_status_flags(fd, O_NONBLOCK, FD_CLOEXEC); !flagged) {
    return flagged;
  }
#ifdef SO_NOSIGPIPE
  const int on = 1;
  if (::setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof(on)) != 0) {
    return Result<void, ConnectionError>::failure(
        system_error(ConnectionErrorCode::network, "setsockopt(SO_NOSIGPIPE)", errno));
  }
#endif
  return Result<void, ConnectionError>::success();
}

int send_flags() noexcept {
#ifdef MSG_NOSIGNAL
  return MSG_NOSIGNAL;
#else
  return 0;
#endif
}

bool is_ip_literal(std::string_view text) {
  const std::string address(text);
  in_addr v4{};
  in6_addr v6{};
  return ::inet_pton(AF_INET, address.c_str(), &v4) == 1 ||
         ::inet_pton(AF_INET6, address.c_str(), &v6) == 1;
}

bool is_loopback_literal(std::string_view text) {
  const std::string address(text);
  in_addr v4{};
  if (::inet_pton(AF_INET, address.c_str(), &v4) == 1) {
    return (ntohl(v4.s_addr) >> 24U) == 127U;
  }
  in6_addr v6{};
  if (::inet_pton(AF_INET6, address.c_str(), &v6) == 1) {
    return IN6_IS_ADDR_LOOPBACK(&v6);
  }
  return false;
}

Result<Fd, ConnectionError> connect_tcp(const std::string& host, std::uint16_t port,
                                        std::chrono::milliseconds timeout) {
  using R = Result<Fd, ConnectionError>;
  const Deadline deadline = deadline_after(timeout);
  addrinfo hints{};
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_flags = AI_NUMERICSERV | (is_ip_literal(host) ? AI_NUMERICHOST : 0);
  addrinfo* found = nullptr;
  const std::string service = std::to_string(port);
  if (const int status = ::getaddrinfo(host.c_str(), service.c_str(), &hints, &found);
      status != 0) {
    return R::failure(error(ConnectionErrorCode::network,
                            "cannot resolve '" + host + "': " + ::gai_strerror(status)));
  }
  const AddressList addresses(found, &freeaddrinfo);
  ConnectionError last = error(ConnectionErrorCode::network, "no address for '" + host + "'");
  for (const addrinfo* address = addresses.get(); address != nullptr; address = address->ai_next) {
    Fd socket(::socket(address->ai_family, address->ai_socktype, address->ai_protocol));
    if (!socket.valid()) {
      last = system_error(ConnectionErrorCode::network, "socket", errno);
      continue;
    }
    if (auto prepared = prepare_socket(socket.get()); !prepared) {
      return R::failure(std::move(prepared).error());
    }
    if (::connect(socket.get(), address->ai_addr, address->ai_addrlen) != 0) {
      if (errno != EINPROGRESS) {
        last = system_error(ConnectionErrorCode::network, "connect", errno);
        continue;
      }
      const WaitResult waited = wait_for(socket.get(), POLLOUT, -1, deadline);
      if (waited == WaitResult::timed_out) {
        return R::failure(error(ConnectionErrorCode::timed_out,
                                "no TCP connection to '" + host + "' within the timeout"));
      }
      int status = 0;
      socklen_t length = sizeof(status);
      if (waited != WaitResult::ready ||
          ::getsockopt(socket.get(), SOL_SOCKET, SO_ERROR, &status, &length) != 0) {
        last = system_error(ConnectionErrorCode::network, "connect", errno);
        continue;
      }
      if (status != 0) {
        last = system_error(ConnectionErrorCode::network, "connect", status);
        continue;
      }
    }
    set_no_delay(socket.get());
    return R::success(std::move(socket));
  }
  return R::failure(std::move(last));
}

Result<BoundSocket, ConnectionError> listen_loopback(const std::string& address, std::uint16_t port,
                                                     int backlog) {
  using R = Result<BoundSocket, ConnectionError>;
  if (!is_loopback_literal(address)) {
    return R::failure(error(ConnectionErrorCode::configuration,
                            "the receiver binds only a loopback IP literal (127.0.0.0/8 or ::1), "
                            "not '" +
                                address + "'"));
  }
  sockaddr_storage storage{};
  socklen_t length = 0;
  int family = AF_INET;
  in_addr v4{};
  if (::inet_pton(AF_INET, address.c_str(), &v4) == 1) {
    sockaddr_in socket_address{};
    socket_address.sin_family = AF_INET;
    socket_address.sin_port = htons(port);
    socket_address.sin_addr = v4;
    std::memcpy(&storage, &socket_address, sizeof(socket_address));
    length = sizeof(socket_address);
  } else {
    family = AF_INET6;
    sockaddr_in6 socket_address{};
    socket_address.sin6_family = AF_INET6;
    socket_address.sin6_port = htons(port);
    socket_address.sin6_addr = in6addr_loopback;
    std::memcpy(&storage, &socket_address, sizeof(socket_address));
    length = sizeof(socket_address);
  }
  Fd socket(::socket(family, SOCK_STREAM, 0));
  if (!socket.valid()) {
    return R::failure(system_error(ConnectionErrorCode::network, "socket", errno));
  }
  const int on = 1;
  if (::setsockopt(socket.get(), SOL_SOCKET, SO_REUSEADDR, &on, sizeof(on)) != 0) {
    return R::failure(
        system_error(ConnectionErrorCode::network, "setsockopt(SO_REUSEADDR)", errno));
  }
  if (auto prepared = prepare_socket(socket.get()); !prepared) {
    return R::failure(std::move(prepared).error());
  }
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API takes sockaddr*.
  if (::bind(socket.get(), reinterpret_cast<const sockaddr*>(&storage), length) != 0) {
    return R::failure(system_error(ConnectionErrorCode::network,
                                   "bind " + address + ":" + std::to_string(port), errno));
  }
  if (::listen(socket.get(), backlog) != 0) {
    return R::failure(system_error(ConnectionErrorCode::network, "listen", errno));
  }
  sockaddr_storage bound{};
  socklen_t bound_length = sizeof(bound);
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API takes sockaddr*.
  if (::getsockname(socket.get(), reinterpret_cast<sockaddr*>(&bound), &bound_length) != 0) {
    return R::failure(system_error(ConnectionErrorCode::network, "getsockname", errno));
  }
  std::uint16_t bound_port = 0;
  if (bound.ss_family == AF_INET) {
    sockaddr_in socket_address{};
    std::memcpy(&socket_address, &bound, sizeof(socket_address));
    bound_port = ntohs(socket_address.sin_port);
  } else {
    sockaddr_in6 socket_address{};
    std::memcpy(&socket_address, &bound, sizeof(socket_address));
    bound_port = ntohs(socket_address.sin6_port);
  }
  return R::success(BoundSocket{std::move(socket), bound_port});
}

Result<Fd, ConnectionError> accept_ready(int listen_fd) {
  using R = Result<Fd, ConnectionError>;
  Fd accepted(::accept(listen_fd, nullptr, nullptr));
  if (!accepted.valid()) {
    if (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR || errno == ECONNABORTED) {
      return R::success(Fd());
    }
    return R::failure(system_error(ConnectionErrorCode::network, "accept", errno));
  }
  if (auto prepared = prepare_socket(accepted.get()); !prepared) {
    return R::failure(std::move(prepared).error());
  }
  set_no_delay(accepted.get());
  return R::success(std::move(accepted));
}

}  // namespace agentforge::sensor::tls::detail
