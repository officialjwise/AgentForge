#pragma once

// Fixture builder for the spool audit tests and its cross-check: writes spool state directories
// with the spool library. This is fixture creation only; the audit tool itself never includes the
// spool library (see ../spool_audit.hpp).

#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"

namespace agentforge::sensor::spool::audit_fixture {

inline constexpr const char* kCollectorId = "collector-test-1";
/// Header of a segment of this fixture: 78 bytes plus the collector ID.
inline constexpr std::size_t kHeaderBytes = 78 + 16;
/// A frame of a batch with the fixture's default 32-byte payload: length prefix, index, body, tag.
inline constexpr std::size_t kDefaultFrameBytes = 4 + 8 + 96 + 32 + 16;

struct FixtureBatch {
  RecordId id;
  BootId boot_id;
  std::uint64_t stream_epoch{1};
  std::array<std::uint8_t, kStreamNonceBytes> stream_nonce{};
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
    input.stream_nonce = stream_nonce;
    input.first_sequence = first;
    input.last_sequence = last;
    input.event_count = events;
    input.created_monotonic_ns = created;
    input.payload = payload;
    return input;
  }
};

/// Batch number n (from 1): sequences [10n, 10n + 9], a payload derived from n, a distinct
/// 64-bit epoch and creation time so that the audit's decimal strings are exercised.
inline FixtureBatch make_batch(std::uint32_t number, std::size_t payload_bytes = 32) {
  FixtureBatch batch;
  batch.id.bytes[0] = 0xB0;
  batch.id.bytes[12] = static_cast<std::uint8_t>(number >> 24U);
  batch.id.bytes[13] = static_cast<std::uint8_t>(number >> 16U);
  batch.id.bytes[14] = static_cast<std::uint8_t>(number >> 8U);
  batch.id.bytes[15] = static_cast<std::uint8_t>(number);
  std::array<std::uint8_t, BootId::kByteLength> boot_bytes{};
  boot_bytes.fill(0x11);
  boot_bytes[0] = 0xAB;
  batch.boot_id = BootId(boot_bytes);
  batch.stream_epoch = 1;
  for (std::size_t index = 0; index < batch.stream_nonce.size(); ++index) {
    batch.stream_nonce[index] = static_cast<std::uint8_t>(0xA0 + index);
  }
  batch.first = std::uint64_t{number} * 10;
  batch.last = batch.first + 9;
  batch.created = 9'007'199'254'740'993ULL + number;  // above 2^53 - 1
  batch.payload.resize(payload_bytes);
  for (std::size_t index = 0; index < payload_bytes; ++index) {
    batch.payload[index] = static_cast<std::uint8_t>((std::size_t{number} * 31U + index) & 0xFFU);
  }
  return batch;
}

inline SpoolOptions options_for(const std::filesystem::path& directory, bool encryption = true) {
  SpoolOptions options;
  options.directory = directory.string();
  options.collector_id = kCollectorId;
  options.encryption = encryption;
  options.max_payload_bytes = 256;
  options.segment_bytes = 1024;
  options.budget_bytes = std::uint64_t{16} * 1024;
  return options;
}

/// A spool on the machine's real file system. Fixture creation only.
class FixtureSpool {
 public:
  /// Opens or creates the spool; `ok()` is false and `error()` set when that fails.
  explicit FixtureSpool(SpoolOptions options) : file_system_(make_posix_file_system()) {
    auto opened = Spool::open(std::move(options), *file_system_);
    if (!opened) {
      error_ = opened.error().message;
      return;
    }
    spool_ = std::move(opened).value();
  }
  [[nodiscard]] bool ok() const noexcept { return spool_ != nullptr; }
  [[nodiscard]] const std::string& error() const noexcept { return error_; }
  [[nodiscard]] Spool& spool() { return *spool_; }

 private:
  std::unique_ptr<SpoolFileSystem> file_system_;
  std::unique_ptr<Spool> spool_;
  std::string error_;
};

/// Appends batches 1..count; returns an empty string on success, else an error text.
inline std::string append_batches(Spool& spool, std::uint32_t count,
                                  std::vector<FixtureBatch>& written) {
  for (std::uint32_t number = 1; number <= count; ++number) {
    written.push_back(make_batch(number));
    auto appended = spool.append(written.back().input());
    if (!appended) {
      return appended.error().message;
    }
  }
  return {};
}

}  // namespace agentforge::sensor::spool::audit_fixture
