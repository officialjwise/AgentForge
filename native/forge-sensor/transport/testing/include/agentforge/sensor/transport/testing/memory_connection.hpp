#pragma once

// In-memory connections for tests of the sender and receiver sessions (Phase 1D): the same
// interfaces as TLS (connection.hpp), no sockets, with fault controls. Thread-safe: a sender and a
// receiver may run in different threads.

#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "agentforge/sensor/transport/connection.hpp"

namespace agentforge::sensor::transport::testing {

/// The shared state of one connection: two directions and the fault controls.
class MemoryLink {
 public:
  /// Each direction buffers at most `capacity` bytes; a writer waits for space, so a reader that
  /// does not read is a slow receiver.
  explicit MemoryLink(std::size_t capacity);

  /// Both ends fail every later call with `network`, as after a reset or a pulled cable.
  void sever();
  /// Bytes written by the client and not yet read by the server, and the reverse.
  [[nodiscard]] std::size_t client_to_server_bytes() const;
  [[nodiscard]] std::size_t server_to_client_bytes() const;
  [[nodiscard]] bool severed() const;

 private:
  friend class MemoryConnection;
  struct Direction {
    std::deque<std::uint8_t> bytes;
    /// The writing end closed: the reader sees `closed` once the bytes are read.
    bool writer_closed{false};
  };

  mutable std::mutex mutex_;
  std::condition_variable changed_;
  std::size_t capacity_;
  Direction to_server_;
  Direction to_client_;
  bool severed_{false};
};

/// One end of a MemoryLink.
class MemoryConnection final : public Connection {
 public:
  MemoryConnection(std::shared_ptr<MemoryLink> link, bool client_end, std::string peer_identity,
                   std::string peer_key_sha256 = "");
  ~MemoryConnection() override;
  MemoryConnection(const MemoryConnection&) = delete;
  MemoryConnection& operator=(const MemoryConnection&) = delete;
  MemoryConnection(MemoryConnection&&) = delete;
  MemoryConnection& operator=(MemoryConnection&&) = delete;

  [[nodiscard]] Result<std::size_t, ConnectionError> read_some(
      std::span<std::uint8_t> out, std::chrono::milliseconds timeout) override;
  [[nodiscard]] Result<void, ConnectionError> write_all(std::span<const std::uint8_t> bytes,
                                                        std::chrono::milliseconds timeout) override;
  void close() noexcept override;
  [[nodiscard]] const std::string& peer_identity() const noexcept override { return identity_; }
  [[nodiscard]] const std::string& peer_key_sha256() const noexcept override { return key_; }

 private:
  [[nodiscard]] MemoryLink::Direction& inbound() noexcept;
  [[nodiscard]] MemoryLink::Direction& outbound() noexcept;

  std::shared_ptr<MemoryLink> link_;
  bool client_end_;
  std::string identity_;
  std::string key_;
  /// Guarded by link_->mutex_.
  bool closed_{false};
};

struct MemoryConnectionPair {
  std::unique_ptr<Connection> client;
  std::unique_ptr<Connection> server;
  std::shared_ptr<MemoryLink> link;
};

/// `collector_identity` is what the server end reports as its peer (the collector ID from the
/// client certificate); `server_identity` what the client end reports. `collector_key_sha256` is
/// what the server end reports as the peer's key, empty as for a connection without certificates.
[[nodiscard]] MemoryConnectionPair make_memory_connection_pair(
    std::string collector_identity, std::string server_identity = "receiver.test",
    std::size_t capacity = std::size_t{1} << 20U, std::string collector_key_sha256 = "");

/// A Connector and a Listener joined in memory: each connect() makes a pair and queues its server
/// end for accept().
class MemoryNetwork {
 public:
  explicit MemoryNetwork(std::string collector_identity,
                         std::string server_identity = "receiver.test",
                         std::size_t capacity = std::size_t{1} << 20U);

  [[nodiscard]] std::unique_ptr<Connector> connector();
  [[nodiscard]] std::unique_ptr<Listener> listener();

  /// While true, connect() fails with `network` (the receiver is down).
  void refuse_connections(bool refuse);
  /// The identity later connections present (another certificate).
  void set_collector_identity(std::string identity);
  /// The key digest later connections present.
  void set_collector_key(std::string key_sha256);
  /// Per-direction capacity of later connections.
  void set_capacity(std::size_t capacity);
  /// The link of the newest connection, for fault injection; nullptr before the first.
  [[nodiscard]] std::shared_ptr<MemoryLink> last_link() const;
  /// Connections made so far.
  [[nodiscard]] std::size_t connections() const;

 private:
  class MemoryConnector;
  class MemoryListener;

  mutable std::mutex mutex_;
  std::condition_variable changed_;
  std::string collector_identity_;
  std::string collector_key_;
  std::string server_identity_;
  std::size_t capacity_;
  bool refusing_{false};
  bool listener_closed_{false};
  std::deque<std::unique_ptr<Connection>> pending_;
  std::vector<std::shared_ptr<MemoryLink>> links_;
};

}  // namespace agentforge::sensor::transport::testing
