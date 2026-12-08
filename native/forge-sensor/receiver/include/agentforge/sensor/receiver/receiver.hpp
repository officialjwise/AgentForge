#pragma once

// The development (loopback test) receiver's server loop (Phase 1D; ADR-0023 decision 13).
//
// run() accepts connections from a transport::Listener and serves each in its own thread, up to
// max_sessions at a time; a connection beyond that gets ERROR server_busy and is closed. stop()
// makes every open session send ERROR shutting_down and close, and run() returns once all of them
// have ended. Counters are readable at any time and summary_json() prints them with the store's
// recovery report and stream state.
//
// This receiver exists to test the collector's sender over loopback. It is not the Phase 2B
// ingestion endpoint: it assigns no tenant, verifies no evidence and keeps no custody records.

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/receiver/batch_store.hpp"
#include "agentforge/sensor/receiver/enrollment.hpp"
#include "agentforge/sensor/receiver/session.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/transport/connection.hpp"

namespace agentforge::sensor::receiver {

inline constexpr std::size_t kMaxSessionsLimit = 64;

struct ReceiverOptions {
  StoreOptions store;
  SessionSettings session;
  /// Sessions served at the same time, 1 to kMaxSessionsLimit.
  std::size_t max_sessions{4};
  /// Longest single wait in accept(); a stop is noticed at least this often.
  std::chrono::milliseconds accept_wait{100};
  /// TEST-ONLY behaviour (session.hpp); all off by default.
  TestHooks hooks;
};

class Receiver {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// Identifier of summary_json()'s format.
  static constexpr std::string_view kSummaryFormat = "agentforge.sensor.receiver_summary";
  static constexpr std::uint32_t kSummaryVersion = 1;

  /// Validates the options and opens (recovers) the store. `file_system` and `clock` must outlive
  /// the receiver.
  [[nodiscard]] static Result<std::unique_ptr<Receiver>> create(ReceiverOptions options,
                                                                Enrollment enrollment,
                                                                spool::SpoolFileSystem& file_system,
                                                                const Clock& clock);

  Receiver(ConstructionKey key, ReceiverOptions options, Enrollment enrollment,
           std::unique_ptr<BatchStore> store, spool::SpoolFileSystem& file_system,
           const Clock& clock);
  Receiver(const Receiver&) = delete;
  Receiver& operator=(const Receiver&) = delete;
  Receiver(Receiver&&) = delete;
  Receiver& operator=(Receiver&&) = delete;
  /// Requires run() to have returned (or never to have been called).
  ~Receiver();

  /// Serves sessions until stop(), the crash hook or the end of the listener; then waits for every
  /// session to end, writes the stream state file (not after a crash point) and closes the store's
  /// segments. A failure of one peer's connection attempt (accept() failing with tls, identity,
  /// closed, network or timed_out) is counted in accept_failures and service goes on; a closed
  /// listener (shut_down) ends the run in order; any other listener failure ends it too, and
  /// run() then fails with io_error. Also fails with invalid_state when called a second time, and
  /// with the store's error when the stream state cannot be written. Does not close the listener.
  [[nodiscard]] Result<void> run(transport::Listener& listener);
  /// Orderly stop. Thread-safe; callable before, during or after run().
  void stop();

  [[nodiscard]] bool crash_point_reached() const noexcept;
  [[nodiscard]] const ReceiverCounters& counters() const noexcept;
  [[nodiscard]] std::size_t active_sessions() const noexcept;
  [[nodiscard]] const StoreRecovery& recovery() const noexcept;
  [[nodiscard]] BatchStore& store() noexcept;
  /// One JSON object (format kSummaryFormat, version 1): counters, store recovery and statistics,
  /// and the stream state. Counters are JSON integers.
  [[nodiscard]] std::string summary_json() const;

 private:
  struct Worker;

  /// After accept() failed: true to go on serving (one peer's failed connection attempt, counted);
  /// false to stop (the listener was closed, or failed: then `outcome` holds the failure).
  [[nodiscard]] bool serve_after_failed_accept(const transport::ConnectionError& error,
                                               Result<void>& outcome);
  void reap(bool wait_for_all);
  void refuse_busy(transport::Connection& connection);
  void start_session(std::unique_ptr<transport::Connection> connection);

  ReceiverOptions options_;
  Enrollment enrollment_;
  std::unique_ptr<BatchStore> store_;
  std::unique_ptr<SessionContext> context_;
  /// Touched by the run() thread only.
  std::vector<std::unique_ptr<Worker>> workers_;
  std::atomic<std::size_t> active_{0};
  std::atomic<bool> ran_{false};
};

}  // namespace agentforge::sensor::receiver
