#pragma once

// Helpers of the delivery tests: deterministic batch identifiers, synthetic events, small spools
// on the in-memory file system, and a reader that checks what the spool holds covers every
// sequence number of a stream exactly once.

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/delivery/spool_signal.hpp"
#include "agentforge/sensor/delivery/spool_sink.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "memory_file_system.hpp"

namespace agentforge::sensor::delivery::test {

using spool::testing::CrashMode;
using spool::testing::MemoryFileSystem;

inline constexpr std::string_view kStateDirectory = "/state";
inline constexpr std::string_view kTestCollector = "collector-delivery-1";

/// Batch identifiers 1, 2, 3, ... in the last eight bytes; can fail on chosen calls.
class CountingIds final : public transport::BatchIdSource {
 public:
  [[nodiscard]] Result<transport::RandomId, transport::ProtocolError> next() override {
    const std::lock_guard lock(mutex_);
    const std::uint64_t call = calls_++;
    if (fail_from_.has_value() && call >= *fail_from_ && (!once_ || call == *fail_from_)) {
      return Result<transport::RandomId, transport::ProtocolError>::failure(
          transport::ProtocolError{transport::ProtocolErrorCode::internal_error,
                                   "injected identifier failure"});
    }
    ++issued_;
    transport::RandomId id;
    id.bytes[0] = 0xBA;
    for (std::size_t index = 0; index < 8; ++index) {
      id.bytes[15 - index] = static_cast<std::uint8_t>((issued_ >> (8U * index)) & 0xFFU);
    }
    return Result<transport::RandomId, transport::ProtocolError>::success(id);
  }

  /// Calls from `call` on fail (counted from 0 since construction); only that one with `once`.
  void fail_from(std::uint64_t call, bool once = false) {
    const std::lock_guard lock(mutex_);
    fail_from_ = call;
    once_ = once;
  }
  void stop_failing() {
    const std::lock_guard lock(mutex_);
    fail_from_.reset();
  }
  [[nodiscard]] std::uint64_t calls() const {
    const std::lock_guard lock(mutex_);
    return calls_;
  }

 private:
  mutable std::mutex mutex_;
  std::uint64_t calls_{0};
  std::uint64_t issued_{0};
  std::optional<std::uint64_t> fail_from_;
  bool once_{false};
};

inline BootId test_boot(std::uint8_t last) {
  std::array<std::uint8_t, BootId::kByteLength> bytes{};
  bytes[6] = 0x40;  // version 4
  bytes[8] = 0x80;  // RFC 4122 variant
  bytes[15] = last;
  return BootId{bytes};
}

/// The stream nonce of every sink in these tests (DC-SEN-034).
inline transport::RandomId test_nonce() {
  transport::RandomId nonce;
  nonce.bytes.fill(0x5e);
  return nonce;
}

/// A process exec event of stream (kTestCollector, boot, epoch) with the given sequence number.
/// `padding` lengthens its config_version, to make the event large.

inline NormalizedEvent test_event(std::uint64_t sequence, std::uint64_t epoch = 1,
                                  BootId boot = test_boot(1), std::size_t padding = 0) {
  NormalizedEvent event;
  event.event.schema_minor = 2;
  event.event.event_type = EventType::process_exec;
  event.event.collector_id = std::string(kTestCollector);
  event.event.boot_id = boot;
  event.event.stream_epoch = epoch;
  event.event.sequence = sequence;
  event.event.monotonic_ns = 1'000'000 + sequence;
  event.event.process.pid = static_cast<std::uint32_t>(100 + (sequence % 1000));
  event.event.process.start_time_ns = 500 + sequence;
  event.event.process.comm = "syn-test";
  event.config_version = "test-config-1" + std::string(padding, 'p');
  return event;
}

inline std::vector<NormalizedEvent> test_events(std::uint64_t first, std::uint64_t last,
                                                std::uint64_t epoch = 1,
                                                BootId boot = test_boot(1)) {
  std::vector<NormalizedEvent> events;
  for (std::uint64_t sequence = first; sequence <= last; ++sequence) {
    events.push_back(test_event(sequence, epoch, boot));
  }
  return events;
}

/// A spool on the in-memory file system: 64 KiB segments, 16 KiB payloads, unencrypted unless
/// asked (the delivery output always encrypts; these tests are about coverage).
inline spool::SpoolOptions test_spool_options(std::uint64_t budget_bytes = std::uint64_t{4} << 20U,
                                              bool encryption = false) {
  spool::SpoolOptions options;
  options.directory = std::string(kStateDirectory);
  options.collector_id = std::string(kTestCollector);
  options.budget_bytes = budget_bytes;
  options.segment_bytes = std::uint64_t{64} * 1024;
  options.max_payload_bytes = std::size_t{16} * 1024;
  options.encryption = encryption;
  return options;
}

inline std::unique_ptr<spool::Spool> open_test_spool(spool::SpoolFileSystem& file_system,
                                                     const spool::SpoolOptions& options) {
  auto opened = spool::Spool::open(options, file_system);
  if (!opened) {
    ADD_FAILURE() << "spool open failed: " << opened.error().message;
    return nullptr;
  }
  return std::move(opened).value();
}

/// Every unsettled record, oldest first, read with a fresh cursor.
inline std::vector<spool::SpoolRecord> read_records(spool::Spool& spool) {
  spool::SpoolCursor cursor;
  std::vector<spool::SpoolRecord> all;
  for (;;) {
    auto records = spool.read_pending(cursor, 64);
    if (!records) {
      ADD_FAILURE() << "read_pending failed: " << records.error().message;
      return all;
    }
    if (records.value().empty()) {
      return all;
    }
    for (auto& record : records.value()) {
      all.push_back(std::move(record));
    }
  }
}

/// The BATCH a spool record carries; nullopt (and a test failure) when it does not decode.
inline std::optional<transport::BatchV1> decode_batch(const spool::SpoolRecord& record) {
  const std::string payload(record.payload.begin(), record.payload.end());
  auto decoded = transport::decode_frame(transport::Frame{transport::MessageType::batch, payload});
  if (!decoded.has_value()) {
    ADD_FAILURE() << "batch record does not decode: " << decoded.error().message;
    return std::nullopt;
  }
  const auto* batch = std::get_if<transport::BatchV1>(&decoded.value());
  if (batch == nullptr) {
    ADD_FAILURE() << "record is not a BATCH";
    return std::nullopt;
  }
  return *batch;
}

/// One stretch of sequence numbers and what covers it.
struct Span {
  std::uint64_t from{0};
  std::uint64_t to{0};
  /// "event", "pipeline:<reason>" or "spool:<reason>" (a batch's loss marker), or "spool_record"
  /// (a loss-marker record the spool wrote for dropped batches).
  std::string what;
};

struct StreamCoverage {
  std::vector<Span> spans;
  /// Event sequence numbers and JSON, in record order.
  std::vector<transport::BatchEvent> events;
  std::uint64_t batches{0};
  std::uint64_t spool_marker_records{0};

  /// Sequence numbers covered by spans whose `what` starts with `prefix`.
  [[nodiscard]] std::uint64_t covered_by(std::string_view prefix) const {
    std::uint64_t total = 0;
    for (const Span& span : spans) {
      if (span.what.starts_with(prefix)) {
        total += span.to - span.from + 1;
      }
    }
    return total;
  }
};

using StreamId = std::pair<BootId, std::uint64_t>;

/// What the spool holds, per stream (boot ID, epoch). Batch records are decoded and checked
/// against their record metadata and the collector ID.
inline std::map<StreamId, StreamCoverage> coverage_of(spool::Spool& spool,
                                                      std::string_view collector = kTestCollector) {
  std::map<StreamId, StreamCoverage> streams;
  for (const spool::SpoolRecord& record : read_records(spool)) {
    StreamCoverage& stream = streams[StreamId{record.meta.boot_id, record.meta.stream_epoch}];
    if (record.meta.kind == spool::RecordKind::loss_marker) {
      ++stream.spool_marker_records;
      stream.spans.push_back(
          Span{record.meta.first_sequence, record.meta.last_sequence, "spool_record"});
      continue;
    }
    const auto batch = decode_batch(record);
    if (!batch.has_value()) {
      continue;
    }
    ++stream.batches;
    EXPECT_EQ(batch->first_sequence, record.meta.first_sequence);
    EXPECT_EQ(batch->last_sequence, record.meta.last_sequence);
    EXPECT_EQ(batch->events.size(), record.meta.event_count);
    EXPECT_EQ(batch->stream.collector_id, collector);
    EXPECT_EQ(batch->stream.boot_id, record.meta.boot_id);
    EXPECT_EQ(batch->stream.stream_epoch, record.meta.stream_epoch);
    std::uint64_t inside = 0;
    for (const auto& event : batch->events) {
      stream.spans.push_back(Span{event.sequence, event.sequence, "event"});
      stream.events.push_back(event);
      ++inside;
    }
    for (const auto& marker : batch->loss_markers) {
      stream.spans.push_back(
          Span{marker.from_sequence, marker.to_sequence,
               std::string(transport::to_string(marker.stage)) + ":" + marker.reason});
      inside += marker.to_sequence - marker.from_sequence + 1;
    }
    // The sink leaves no unmarked hole inside a batch.
    EXPECT_EQ(inside, batch->last_sequence - batch->first_sequence + 1)
        << "batch " << batch->first_sequence << ".." << batch->last_sequence;
  }
  return streams;
}

inline constexpr std::uint64_t kNow = 5'000'000'000;
inline constexpr std::uint64_t kMillisecond = 1'000'000;

inline transport::BatcherOptions batching(
    std::uint32_t max_events = 1000, std::uint32_t max_bytes = 64U * 1024U,
    std::chrono::milliseconds max_delay = std::chrono::milliseconds{200}) {
  transport::BatcherOptions options;
  options.max_events = max_events;
  options.max_bytes = max_bytes;
  options.max_delay = max_delay;
  return options;
}

/// A SpoolSink over a fresh spool on the in-memory file system, with a fake clock at kNow.
struct SinkRig {
  MemoryFileSystem file_system;
  FakeClock clock{test_boot(1), kNow, std::nullopt};
  CountingIds ids;
  SpoolSignal signal;
  std::unique_ptr<spool::Spool> spool;
  std::unique_ptr<SpoolSink> sink;

  explicit SinkRig(transport::BatcherOptions options = batching(),
                   const spool::SpoolOptions& spool_options = test_spool_options()) {
    spool = open_test_spool(file_system, spool_options);
    if (spool == nullptr) {
      return;
    }
    auto created =
        SpoolSink::create(SpoolSinkOptions{options, test_nonce()}, *spool, clock, ids, &signal);
    if (!created) {
      ADD_FAILURE() << created.error().message;
      return;
    }
    sink = std::move(created).value();
  }

  [[nodiscard]] std::size_t submit(const std::vector<NormalizedEvent>& events) const {
    const auto ack = sink->submit(events);
    EXPECT_TRUE(ack.has_value());
    return ack.has_value() ? ack.value().accepted : 0;
  }

  void flush() const { EXPECT_TRUE(sink->flush(std::chrono::steady_clock::now()).has_value()); }

  [[nodiscard]] std::map<StreamId, StreamCoverage> coverage() const { return coverage_of(*spool); }
};

/// Success when the spans cover 1 to `last` exactly once (no hole, no overlap, nothing beyond).
inline ::testing::AssertionResult covers_exactly_once(const StreamCoverage& stream,
                                                      std::uint64_t last) {
  std::vector<Span> spans = stream.spans;
  std::sort(spans.begin(), spans.end(),
            [](const Span& left, const Span& right) { return left.from < right.from; });
  std::uint64_t next = 1;
  for (const Span& span : spans) {
    if (span.from != next || span.to < span.from) {
      return ::testing::AssertionFailure() << "expected " << next << " next, found " << span.from
                                           << ".." << span.to << " (" << span.what << ")";
    }
    next = span.to + 1;
  }
  if (next != last + 1) {
    return ::testing::AssertionFailure() << "covered up to " << next - 1 << ", expected " << last;
  }
  return ::testing::AssertionSuccess();
}

}  // namespace agentforge::sensor::delivery::test
