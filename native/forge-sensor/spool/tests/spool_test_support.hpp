#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/spool/spool.hpp"
#include "memory_file_system.hpp"

namespace agentforge::sensor::spool::testing {

inline constexpr const char* kDirectory = "/spool";
inline constexpr const char* kCollector = "collector-test-1";

inline RecordId record_id(std::uint32_t number) {
  RecordId id;
  id.bytes[0] = 0xB0;
  id.bytes[12] = static_cast<std::uint8_t>(number >> 24U);
  id.bytes[13] = static_cast<std::uint8_t>(number >> 16U);
  id.bytes[14] = static_cast<std::uint8_t>(number >> 8U);
  id.bytes[15] = static_cast<std::uint8_t>(number);
  return id;
}

inline BootId boot(std::uint8_t value) {
  std::array<std::uint8_t, BootId::kByteLength> bytes{};
  bytes.fill(value);
  return BootId(bytes);
}

/// A synthetic batch: number n carries sequences [10n, 10n + 9] and a payload derived from n.
struct TestBatch {
  RecordId id;
  BootId boot_id;
  std::uint64_t stream_epoch{1};
  std::uint64_t first{0};
  std::uint64_t last{0};
  std::uint32_t events{10};
  std::uint64_t created{0};
  Bytes payload;

  [[nodiscard]] BatchInput input() const {
    BatchInput input;
    input.batch_id = id;
    input.boot_id = boot_id;
    input.stream_epoch = stream_epoch;
    input.first_sequence = first;
    input.last_sequence = last;
    input.event_count = events;
    input.created_monotonic_ns = created;
    input.payload = payload;
    return input;
  }
};

inline TestBatch make_batch(std::uint32_t number, std::size_t payload_bytes = 32,
                            std::uint64_t epoch = 1) {
  TestBatch batch;
  batch.id = record_id(number);
  batch.boot_id = boot(0x11);
  batch.stream_epoch = epoch;
  batch.first = std::uint64_t{number} * 10;
  batch.last = batch.first + 9;
  batch.created = 1'000'000 + std::uint64_t{number};
  batch.payload.resize(payload_bytes);
  for (std::size_t index = 0; index < payload_bytes; ++index) {
    batch.payload[index] = static_cast<std::uint8_t>((std::size_t{number} * 31U + index) & 0xFFU);
  }
  return batch;
}

inline SpoolOptions small_options(bool encryption = true) {
  SpoolOptions options;
  options.directory = kDirectory;
  options.collector_id = kCollector;
  options.encryption = encryption;
  options.max_payload_bytes = 256;
  options.segment_bytes = 1024;
  options.budget_bytes = std::uint64_t{16} * 1024;
  return options;
}

inline std::unique_ptr<Spool> open_spool(SpoolFileSystem& file_system,
                                         const SpoolOptions& options) {
  auto opened = Spool::open(options, file_system);
  if (!opened) {
    ADD_FAILURE() << "open failed: " << opened.error().message;
    return nullptr;
  }
  return std::move(opened).value();
}

/// Every unsettled record, read with a fresh cursor.
inline std::vector<SpoolRecord> read_all(Spool& spool) {
  SpoolCursor cursor;
  std::vector<SpoolRecord> all;
  for (;;) {
    auto batch = spool.read_pending(cursor, 64);
    if (!batch) {
      ADD_FAILURE() << "read_pending failed: " << batch.error().message;
      return all;
    }
    if (batch.value().empty()) {
      return all;
    }
    for (auto& record : batch.value()) {
      all.push_back(std::move(record));
    }
  }
}

inline void expect_matches(const SpoolRecord& record, const TestBatch& batch) {
  EXPECT_EQ(record.meta.kind, RecordKind::batch);
  EXPECT_EQ(record.meta.id, batch.id);
  EXPECT_EQ(record.meta.boot_id, batch.boot_id);
  EXPECT_EQ(record.meta.stream_epoch, batch.stream_epoch);
  EXPECT_EQ(record.meta.first_sequence, batch.first);
  EXPECT_EQ(record.meta.last_sequence, batch.last);
  EXPECT_EQ(record.meta.event_count, batch.events);
  EXPECT_EQ(record.meta.created_monotonic_ns, batch.created);
  EXPECT_EQ(record.payload, batch.payload);
}

inline std::string segment_path(std::uint32_t id) {
  std::string digits = std::to_string(id);
  digits.insert(0, 10 - digits.size(), '0');
  return std::string(kDirectory) + "/segment-" + digits + ".afs";
}

}  // namespace agentforge::sensor::spool::testing
