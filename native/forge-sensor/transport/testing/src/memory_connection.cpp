#include "agentforge/sensor/transport/testing/memory_connection.hpp"

#include <algorithm>
#include <utility>

namespace agentforge::sensor::transport::testing {
namespace {

ConnectionError error(ConnectionErrorCode code, std::string message) {
  return ConnectionError{code, std::move(message)};
}

}  // namespace

MemoryLink::MemoryLink(std::size_t capacity) : capacity_(std::max<std::size_t>(capacity, 1)) {}

void MemoryLink::sever() {
  {
    const std::lock_guard lock(mutex_);
    severed_ = true;
  }
  changed_.notify_all();
}

std::size_t MemoryLink::client_to_server_bytes() const {
  const std::lock_guard lock(mutex_);
  return to_server_.bytes.size();
}

std::size_t MemoryLink::server_to_client_bytes() const {
  const std::lock_guard lock(mutex_);
  return to_client_.bytes.size();
}

bool MemoryLink::severed() const {
  const std::lock_guard lock(mutex_);
  return severed_;
}

MemoryConnection::MemoryConnection(std::shared_ptr<MemoryLink> link, bool client_end,
                                   std::string peer_identity, std::string peer_key_sha256)
    : link_(std::move(link)),
      client_end_(client_end),
      identity_(std::move(peer_identity)),
      key_(std::move(peer_key_sha256)) {}

MemoryConnection::~MemoryConnection() { close(); }

MemoryLink::Direction& MemoryConnection::inbound() noexcept {
  return client_end_ ? link_->to_client_ : link_->to_server_;
}

MemoryLink::Direction& MemoryConnection::outbound() noexcept {
  return client_end_ ? link_->to_server_ : link_->to_client_;
}

Result<std::size_t, ConnectionError> MemoryConnection::read_some(
    std::span<std::uint8_t> out, std::chrono::milliseconds timeout) {
  using R = Result<std::size_t, ConnectionError>;
  std::unique_lock lock(link_->mutex_);
  MemoryLink::Direction& in = inbound();
  const auto ready = [&] {
    return closed_ || link_->severed_ || !in.bytes.empty() || in.writer_closed;
  };
  link_->changed_.wait_for(lock, timeout, ready);
  if (closed_) {
    return R::failure(error(ConnectionErrorCode::shut_down, "the connection was closed locally"));
  }
  if (link_->severed_) {
    return R::failure(error(ConnectionErrorCode::network, "the link was severed"));
  }
  if (in.bytes.empty()) {
    if (in.writer_closed) {
      return R::failure(error(ConnectionErrorCode::closed, "the peer closed the connection"));
    }
    return R::success(0);
  }
  const std::size_t count = std::min(out.size(), in.bytes.size());
  std::copy_n(in.bytes.begin(), count, out.begin());
  in.bytes.erase(in.bytes.begin(), in.bytes.begin() + static_cast<std::ptrdiff_t>(count));
  lock.unlock();
  link_->changed_.notify_all();
  return R::success(count);
}

Result<void, ConnectionError> MemoryConnection::write_all(std::span<const std::uint8_t> bytes,
                                                          std::chrono::milliseconds timeout) {
  using R = Result<void, ConnectionError>;
  const auto deadline = std::chrono::steady_clock::now() + timeout;
  std::unique_lock lock(link_->mutex_);
  MemoryLink::Direction& out = outbound();
  MemoryLink::Direction& in = inbound();
  std::size_t written = 0;
  while (written < bytes.size()) {
    const auto ready = [&] {
      return closed_ || link_->severed_ || in.writer_closed || out.bytes.size() < link_->capacity_;
    };
    if (!link_->changed_.wait_until(lock, deadline, ready)) {
      return R::failure(error(ConnectionErrorCode::timed_out, "the peer did not read in time"));
    }
    if (closed_) {
      return R::failure(error(ConnectionErrorCode::shut_down, "the connection was closed locally"));
    }
    if (link_->severed_) {
      return R::failure(error(ConnectionErrorCode::network, "the link was severed"));
    }
    if (in.writer_closed) {
      // The peer closed both directions: writing to it is a reset, as with TCP.
      return R::failure(error(ConnectionErrorCode::network, "the peer closed the connection"));
    }
    const std::size_t room = link_->capacity_ - out.bytes.size();
    const std::size_t count = std::min(room, bytes.size() - written);
    const auto chunk = bytes.subspan(written, count);
    out.bytes.insert(out.bytes.end(), chunk.begin(), chunk.end());
    written += count;
    link_->changed_.notify_all();
  }
  return R::success();
}

void MemoryConnection::close() noexcept {
  {
    const std::lock_guard lock(link_->mutex_);
    if (closed_) {
      return;
    }
    closed_ = true;
    outbound().writer_closed = true;
  }
  link_->changed_.notify_all();
}

MemoryConnectionPair make_memory_connection_pair(std::string collector_identity,
                                                 std::string server_identity, std::size_t capacity,
                                                 std::string collector_key_sha256) {
  auto link = std::make_shared<MemoryLink>(capacity);
  MemoryConnectionPair pair;
  pair.client = std::make_unique<MemoryConnection>(link, true, std::move(server_identity));
  pair.server = std::make_unique<MemoryConnection>(link, false, std::move(collector_identity),
                                                   std::move(collector_key_sha256));
  pair.link = std::move(link);
  return pair;
}

class MemoryNetwork::MemoryConnector final : public Connector {
 public:
  explicit MemoryConnector(MemoryNetwork& network) : network_(network) {}

  [[nodiscard]] Result<std::unique_ptr<Connection>, ConnectionError> connect(
      std::chrono::milliseconds /*timeout*/) override {
    using R = Result<std::unique_ptr<Connection>, ConnectionError>;
    std::unique_ptr<Connection> client;
    {
      const std::lock_guard lock(network_.mutex_);
      if (network_.refusing_ || network_.listener_closed_) {
        return R::failure(error(ConnectionErrorCode::network, "connection refused"));
      }
      auto pair =
          make_memory_connection_pair(network_.collector_identity_, network_.server_identity_,
                                      network_.capacity_, network_.collector_key_);
      network_.links_.push_back(pair.link);
      network_.pending_.push_back(std::move(pair.server));
      client = std::move(pair.client);
    }
    network_.changed_.notify_all();
    return R::success(std::move(client));
  }

 private:
  MemoryNetwork& network_;
};

class MemoryNetwork::MemoryListener final : public Listener {
 public:
  explicit MemoryListener(MemoryNetwork& network) : network_(network) {}
  ~MemoryListener() override { close(); }
  MemoryListener(const MemoryListener&) = delete;
  MemoryListener& operator=(const MemoryListener&) = delete;
  MemoryListener(MemoryListener&&) = delete;
  MemoryListener& operator=(MemoryListener&&) = delete;

  [[nodiscard]] Result<std::unique_ptr<Connection>, ConnectionError> accept(
      std::chrono::milliseconds timeout) override {
    using R = Result<std::unique_ptr<Connection>, ConnectionError>;
    std::unique_lock lock(network_.mutex_);
    network_.changed_.wait_for(lock, timeout,
                               [this] { return closed_ || !network_.pending_.empty(); });
    if (closed_) {
      return R::failure(error(ConnectionErrorCode::shut_down, "the listener was closed"));
    }
    if (network_.pending_.empty()) {
      return R::success(nullptr);
    }
    auto connection = std::move(network_.pending_.front());
    network_.pending_.pop_front();
    return R::success(std::move(connection));
  }

  [[nodiscard]] std::uint16_t port() const noexcept override { return 0; }

  void close() noexcept override {
    {
      const std::lock_guard lock(network_.mutex_);
      if (closed_) {
        return;
      }
      closed_ = true;
      network_.listener_closed_ = true;
      network_.pending_.clear();
    }
    network_.changed_.notify_all();
  }

 private:
  MemoryNetwork& network_;
  /// Guarded by network_.mutex_.
  bool closed_{false};
};

MemoryNetwork::MemoryNetwork(std::string collector_identity, std::string server_identity,
                             std::size_t capacity)
    : collector_identity_(std::move(collector_identity)),
      server_identity_(std::move(server_identity)),
      capacity_(capacity) {}

std::unique_ptr<Connector> MemoryNetwork::connector() {
  return std::make_unique<MemoryConnector>(*this);
}

std::unique_ptr<Listener> MemoryNetwork::listener() {
  {
    const std::lock_guard lock(mutex_);
    listener_closed_ = false;
  }
  return std::make_unique<MemoryListener>(*this);
}

void MemoryNetwork::refuse_connections(bool refuse) {
  const std::lock_guard lock(mutex_);
  refusing_ = refuse;
}

void MemoryNetwork::set_collector_identity(std::string identity) {
  const std::lock_guard lock(mutex_);
  collector_identity_ = std::move(identity);
}

void MemoryNetwork::set_collector_key(std::string key_sha256) {
  const std::lock_guard lock(mutex_);
  collector_key_ = std::move(key_sha256);
}

void MemoryNetwork::set_capacity(std::size_t capacity) {
  const std::lock_guard lock(mutex_);
  capacity_ = capacity;
}

std::shared_ptr<MemoryLink> MemoryNetwork::last_link() const {
  const std::lock_guard lock(mutex_);
  return links_.empty() ? nullptr : links_.back();
}

std::size_t MemoryNetwork::connections() const {
  const std::lock_guard lock(mutex_);
  return links_.size();
}

}  // namespace agentforge::sensor::transport::testing
