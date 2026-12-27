#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/signing/batch_signer.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

namespace agentforge::sensor::signing {

struct SignedFileSinkOptions {
  /// Where the signed batches go, one file each. Made with owner-only permissions.
  std::string directory;
  /// 32 hexadecimal digits, drawn for this run.
  std::string stream_nonce;
  std::size_t max_events = 256;
  std::chrono::milliseconds max_delay{1'000};
  /// The files that wait there. At the limit nothing more is taken until some were collected.
  std::uint64_t max_bytes = std::uint64_t{64} << 20U;
};

/// Health of the signing output. Nothing is lost here without being counted.
struct SigningCounters {
  std::uint64_t batches_written = 0;
  std::uint64_t events_signed = 0;
  /// Events of batches that could not be signed. They leave a gap in the numbers.
  std::uint64_t events_failed = 0;
  std::uint64_t signing_failures = 0;
  /// Events not taken because a signed batch still waits for room or for a working disk.
  std::uint64_t events_refused = 0;
  std::uint64_t write_failures = 0;
  /// Something in the list above went wrong and is not over.
  bool degraded = false;
};

/// The sensor's signed output: groups events, signs them and writes every batch to a file that a
/// vault ingests. The protocol of the live connection carries no signature yet (ADR-0040, section
/// 14), so files are the one way for signed evidence.
///
/// **It never writes anything unsigned.** A batch that cannot be signed is lost and counted. One
/// that is signed and cannot be written stays in memory and is tried again, byte for byte the same,
/// and until then no new event is taken.
///
/// Called like every sink, from the pipeline's consumer thread; counters() from any.
class SignedFileSink final : public EventSink {
 public:
  /// The signer, the files and the clock must outlive the sink. invalid_argument when an option is
  /// out of range.
  [[nodiscard]] static Result<std::unique_ptr<SignedFileSink>> create(SignedFileSinkOptions options,
                                                                      BatchSigner& signer,
                                                                      spool::SpoolFileSystem& files,
                                                                      const Clock& clock);

  [[nodiscard]] Result<SinkAck> submit(std::span<const NormalizedEvent> events) override;
  [[nodiscard]] Result<void> poll(Deadline deadline) override;
  /// Signs and writes what is open.
  [[nodiscard]] Result<void> flush(Deadline deadline) override;

  [[nodiscard]] SigningCounters counters() const;

 private:
  SignedFileSink(SignedFileSinkOptions options, BatchSigner& signer, spool::SpoolFileSystem& files,
                 const Clock& clock)
      : options_(std::move(options)), signer_(&signer), files_(&files), clock_(&clock) {}

  /// False: the event belongs to a stream that cannot begin, or cannot be read back.
  [[nodiscard]] bool add(const NormalizedEvent& normalized);
  /// Signs the open batch. The result waits in unwritten_.
  void sign_open_batch();
  /// True when nothing waits any more.
  [[nodiscard]] bool write_waiting();
  [[nodiscard]] Result<void> write_file(const SignedBatch& batch);
  [[nodiscard]] Result<std::uint64_t> bytes_waiting() const;

  SignedFileSinkOptions options_;
  BatchSigner* signer_;
  spool::SpoolFileSystem* files_;
  const Clock* clock_;

  std::optional<std::uint64_t> epoch_;
  std::vector<EventToSign> open_;
  std::uint64_t opened_ns_ = 0;
  std::optional<SignedBatch> unwritten_;

  mutable std::mutex counters_mutex_;
  SigningCounters counters_;
};

}  // namespace agentforge::sensor::signing
