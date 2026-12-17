// libFuzzer harness: a spool segment file (Phase 1D, spool/FORMAT.md).
//
// 1. Format level: the header parser and the frame splitter on the raw bytes; every record that
//    opens (with the fixed fuzz key, or with its checksum) must seal back to the same bytes.
// 2. Recovery: the bytes become segment 1 of an unencrypted spool on the in-memory file system;
//    opening it must not crash, every returned record must be valid, and once every returned
//    record is durably acknowledged a reopened spool must return nothing.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <span>
#include <string>

#include "agentforge/sensor/spool/format.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "memory_file_system.hpp"
#include "spool_seed.hpp"

namespace spool = agentforge::sensor::spool;

namespace {

constexpr std::size_t kMaxPayload = 4096;

void check_format(std::span<const std::uint8_t> bytes) {
  const auto parsed = spool::parse_segment_header(bytes);
  if (!parsed) {
    return;
  }
  static const spool::SpoolKey key(spool::fuzzing::fixed_key_bytes());
  const auto& header = parsed.value().header;
  const auto header_bytes = bytes.first(parsed.value().length);
  auto rest = bytes.subspan(parsed.value().length);
  while (!rest.empty()) {
    const auto frame = spool::next_record_frame(rest, kMaxPayload, header.encrypted);
    if (frame.status != spool::FrameStatus::complete) {
      return;
    }
    if (frame.frame.size() > spool::record_frame_bytes(kMaxPayload, header.encrypted)) {
      std::abort();  // the length bound was not applied
    }
    auto opened = spool::open_record(header_bytes, header, &key, frame);
    if (opened) {
      auto sealed = spool::seal_record(header_bytes, header, &key, frame.record_index,
                                       opened.value().meta, opened.value().payload);
      if (!sealed || !std::equal(sealed.value().begin(), sealed.value().end(), frame.frame.begin(),
                                 frame.frame.end())) {
        std::abort();  // an accepted record does not round-trip
      }
    }
    rest = rest.subspan(frame.frame.size());
  }
}

void check_recovery(std::span<const std::uint8_t> bytes) {
  spool::testing::MemoryFileSystem fs;
  spool::SpoolOptions options;
  options.directory = "/spool";
  options.collector_id = spool::fuzzing::kCollectorId;
  options.encryption = false;
  options.max_payload_bytes = kMaxPayload;
  options.segment_bytes = std::uint64_t{64} * 1024;
  options.budget_bytes = std::uint64_t{256} * 1024;
  options.max_quarantine_bytes = std::uint64_t{64} * 1024;
  {
    auto created = spool::Spool::open(options, fs);
    if (!created) {
      std::abort();
    }
  }
  {
    auto file = fs.create_file("/spool/segment-0000000001.afs", spool::CreateMode::exclusive);
    if (!file || !file.value()->append(bytes) || !file.value()->sync() ||
        !fs.sync_directory("/spool")) {
      std::abort();
    }
  }
  {
    auto opened = spool::Spool::open(options, fs);
    if (!opened) {
      return;  // a newer or earlier major format, another collector's segment, or a damaged
               // segment larger than max_quarantine_bytes: refused, not read
    }
    auto& instance = *opened.value();
    spool::SpoolCursor cursor;
    for (;;) {
      auto records = instance.read_pending(cursor, 16);
      if (!records) {
        std::abort();
      }
      if (records.value().empty()) {
        break;
      }
      for (const auto& record : records.value()) {
        if (record.meta.first_sequence > record.meta.last_sequence ||
            record.payload.size() > kMaxPayload) {
          std::abort();
        }
        auto acked = instance.acknowledge(record.meta.id, true);
        if (!acked || acked.value() != spool::AckOutcome::applied) {
          std::abort();
        }
      }
    }
    if (instance.usage().pending_records != 0) {
      std::abort();
    }
  }
  auto reopened = spool::Spool::open(options, fs);
  if (!reopened) {
    std::abort();  // the first open accepted the state, so the second must too
  }
  spool::SpoolCursor cursor;
  auto records = reopened.value()->read_pending(cursor, 16);
  if (!records || !records.value().empty()) {
    std::abort();  // a durably acknowledged record came back
  }
}

}  // namespace

// NOLINTNEXTLINE(readability-identifier-naming): the libFuzzer entry point name is fixed.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  const std::span<const std::uint8_t> bytes(data, size);
  check_format(bytes);
  check_recovery(bytes);
  return 0;
}
