#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/forensics/envelope_builder.hpp"
#include "agentforge/forensics/submission.hpp"
#include "agentforge/transport/protocol_v1.hpp"
#include "support.hpp"

namespace agentforge::forensics::testing {

/// A collector that produces synthetic sensor events and hands them in as signed batches, or as
/// unsigned batches of transport 1.0. Every record it ever made stays available, so a test can
/// send any part of a stream again, late, or changed.
class SimulatedSource {
 public:
  struct Options {
    std::string collector_id = "col-1";
    std::string source_id = "src-a";
    std::string key_label = "key-1";
    std::uint64_t epoch = 1;
    char nonce_digit = 'a';
  };

  explicit SimulatedSource(Options options)
      : options_(std::move(options)),
        random_(options_.collector_id + options_.source_id + std::to_string(options_.epoch) +
                options_.nonce_digit),
        nonce_(32, options_.nonce_digit) {}
  SimulatedSource() : SimulatedSource(Options()) {}

  [[nodiscard]] Submitter submitter() const {
    return {.collector_id = options_.collector_id,
            .session_id = std::string(32, '5'),
            .authentication = std::string(kAuthenticatedByMtls),
            .certificate_spki_sha256 = std::string(kSpki)};
  }
  [[nodiscard]] evidence::StreamKey stream() const {
    return {.source_id = options_.source_id, .stream_epoch = options_.epoch};
  }
  [[nodiscard]] const std::string& nonce() const { return nonce_; }
  [[nodiscard]] const std::vector<evidence::SourceRecord>& records() const { return records_; }
  [[nodiscard]] std::uint64_t last_sequence() const {
    return records_.empty() ? 0 : records_.back().ordering.source_sequence;
  }

  /// Makes `count` process events with the next sequence numbers.
  void produce(std::size_t count) {
    for (std::size_t index = 0; index < count; ++index) {
      add("sensor.process", process_event(last_sequence() + 1));
    }
  }
  /// Loses numbers: the next record follows after a hole, chained to the last one made.
  void lose(std::uint64_t count) { lost_ += count; }
  /// Makes the statement of a loss, itself a record of the stream.
  void state_loss(std::optional<SequenceRange> range, std::optional<std::uint64_t> count) {
    add("sensor.lifecycle", loss_event(last_sequence() + lost_ + 1, range, count));
  }
  void add(std::string type, evidence::JsonValue event) {
    evidence::SourceRecord record;
    record.ordering = {.source_id = options_.source_id,
                       .stream_epoch = options_.epoch,
                       .source_sequence = last_sequence() + lost_ + 1,
                       .boot_id = std::string(kBootId)};
    lost_ = 0;
    record.salt = evidence::generate_salt(random_).value();
    if (!records_.empty()) {
      record.predecessor_hash = evidence::source_record_hash(records_.back()).value();
    }
    record.event_type = std::move(type);
    record.event = std::move(event);
    records_.push_back(std::move(record));
  }

  /// The records with these sequence numbers.
  [[nodiscard]] std::vector<evidence::SourceRecord> part(std::uint64_t first,
                                                         std::uint64_t last) const {
    std::vector<evidence::SourceRecord> selected;
    for (const auto& record : records_) {
      const auto sequence = record.ordering.source_sequence;
      if (sequence >= first && sequence <= last) {
        selected.push_back(record);
      }
    }
    return selected;
  }

  /// What the first manifest of the epoch says about the one before.
  void follows(evidence::PreviousEpoch previous) {
    previous_epoch_ = previous;
    previous_reason_.reset();
  }
  void lost_its_state() { previous_reason_ = std::string(evidence::kSourceStateLost); }
  [[nodiscard]] evidence::PreviousEpoch end() const {
    return {.stream_epoch = options_.epoch,
            .last_sequence = last_sequence(),
            .last_record_hash = evidence::source_record_hash(records_.back()).value()};
  }

  /// A signed batch of these records. `number` makes the batch_id: the same number is the same
  /// identifier.
  [[nodiscard]] evidence::SignedManifest sign(const std::vector<evidence::SourceRecord>& records,
                                              std::uint32_t number) const {
    const auto key = evidence::testing::test_key(options_.key_label);
    evidence::ManifestParameters parameters;
    parameters.batch_id = batch_id(number);
    parameters.source_type = "synthetic_fixture";
    parameters.collector_id = options_.collector_id;
    if (records.front().ordering.source_sequence == records_.front().ordering.source_sequence) {
      parameters.previous_epoch = previous_epoch_;
      parameters.previous_epoch_reason = previous_reason_;
    } else {
      parameters.prev_manifest_hash = evidence::source_record_hash(records.front()).value();
    }
    parameters.key_id = evidence::derive_key_id("ed25519", key.public_key().value()).value();
    auto manifest = evidence::build_manifest(records, std::move(parameters));
    EXPECT_TRUE(manifest);
    return evidence::sign_manifest(std::move(manifest).value(), key).value();
  }
  [[nodiscard]] Submission batch(const std::vector<evidence::SourceRecord>& records,
                                 std::uint32_t number) const {
    return submit(sign(records, number), records);
  }
  [[nodiscard]] Submission batch(std::uint64_t first, std::uint64_t last,
                                 std::uint32_t number) const {
    return batch(part(first, last), number);
  }
  /// The document as the vault receives it, read back.
  [[nodiscard]] Submission submit(const evidence::SignedManifest& manifest,
                                  const std::vector<evidence::SourceRecord>& records) const {
    auto document = encode_signed_batch(manifest, records, nonce_).value();
    return expect_read(read_signed_batch(document));
  }

  /// The same events as an unsigned batch of transport 1.0. `covered` can be wider than them.
  [[nodiscard]] Submission unsigned_batch(std::uint64_t first, std::uint64_t last,
                                          std::uint32_t number,
                                          std::optional<SequenceRange> covered = std::nullopt) {
    const auto batch = transport_batch(first, last, number, covered);
    std::string received = "unsigned batch " + std::to_string(number) + " of " + batch_id(number) +
                           " " + std::to_string(first) + "-" + std::to_string(last);
    return expect_read(read_transport_batch(received, batch, random_).value());
  }
  [[nodiscard]] transport::BatchV1 transport_batch(
      std::uint64_t first, std::uint64_t last, std::uint32_t number,
      std::optional<SequenceRange> covered = std::nullopt) const {
    transport::BatchV1 batch;
    batch.batch_id.bytes = evidence::parse_id(evidence::kBatchIdPrefix, batch_id(number)).value();
    batch.stream = transport_stream();
    batch.first_sequence = covered.has_value() ? covered->first : first;
    batch.last_sequence = covered.has_value() ? covered->last : last;
    for (const auto& record : part(first, last)) {
      batch.events.push_back({.sequence = record.ordering.source_sequence,
                              .json = evidence::canonicalize(record.event).value()});
    }
    return batch;
  }
  [[nodiscard]] transport::StreamIdentity transport_stream() const {
    return {.collector_id = options_.collector_id,
            .boot_id = transport::BootId::parse(kBootId).value(),
            .stream_epoch = options_.epoch,
            .stream_nonce = transport::RandomId::parse(nonce_).value()};
  }

  [[nodiscard]] static std::string batch_id(std::uint32_t number) {
    evidence::Uuid uuid{0x01, 0x90, 0, 0, 0, 0, 0x70, 0, 0x80};
    uuid[12] = static_cast<std::uint8_t>(number >> 24U);
    uuid[13] = static_cast<std::uint8_t>((number >> 16U) & 0xFFU);
    uuid[14] = static_cast<std::uint8_t>((number >> 8U) & 0xFFU);
    uuid[15] = static_cast<std::uint8_t>(number & 0xFFU);
    return evidence::format_id(evidence::kBatchIdPrefix, uuid);
  }

  [[nodiscard]] evidence::JsonValue process_event(std::uint64_t sequence) const {
    return parse(
        R"({"schema":"agentforge.sensor.process_event","schema_version":"1.0",)"
        R"("event_type":"process_exec","source_kind":"synthetic_fixture","collector_id":")" +
        options_.collector_id + R"(","boot_id":")" + std::string(kBootId) +
        R"(","stream_epoch":")" + std::to_string(options_.epoch) + R"(","sequence":")" +
        std::to_string(sequence) + R"(","monotonic_ns":")" +
        std::to_string(1'000'000'000 + sequence) +
        R"(","observed_time_utc":"2026-03-01T11:59:00Z",)"
        R"("process":{"pid":4100,"start_time_ns":"1000000000","uid":1000,"comm":"syn-shell"},)"
        R"("parent":null,"cgroup_id":"4242","exit_code":null,)"
        R"("synthetic_workload_id":"wl-synthetic-0001"})");
  }

 private:
  [[nodiscard]] static Submission expect_read(Checked<Submission> submission) {
    if (const auto* refused = std::get_if<Refused>(&submission); refused != nullptr) {
      ADD_FAILURE() << refused->reason << ": " << refused->detail;
    }
    return std::get<Submission>(std::move(submission));
  }

  static constexpr std::string_view kBootId = "00000000-0000-4000-8000-000000000001";

  [[nodiscard]] static evidence::JsonValue parse(const std::string& text) {
    auto value = evidence::parse_json(text);
    EXPECT_TRUE(value) << text;
    return std::move(value).value();
  }
  [[nodiscard]] static std::string quoted(const std::optional<std::uint64_t>& number) {
    return number.has_value() ? "\"" + std::to_string(*number) + "\"" : "null";
  }
  [[nodiscard]] evidence::JsonValue loss_event(std::uint64_t sequence,
                                               const std::optional<SequenceRange>& range,
                                               const std::optional<std::uint64_t>& count) const {
    const auto from = range.has_value() ? std::optional(range->first) : std::nullopt;
    const auto to = range.has_value() ? std::optional(range->last) : std::nullopt;
    return parse(
        R"({"schema":"agentforge.sensor.lifecycle_event","schema_version":"1.0",)"
        R"("lifecycle_type":"loss_marker","source_kind":"synthetic_fixture","collector_id":")" +
        options_.collector_id + R"(","boot_id":")" + std::string(kBootId) +
        R"(","stream_epoch":")" + std::to_string(options_.epoch) + R"(","sequence":")" +
        std::to_string(sequence) + R"(","monotonic_ns":")" +
        std::to_string(1'000'000'000 + sequence) +
        R"(","observed_time_utc":"2026-03-01T11:59:00Z","config_version":"test-config-1",)"
        R"("build":null,"hooks":null,"hook_change":null,"loss_marker":)"
        R"({"stage":"kernel","reason":"ring_buffer_full","from_sequence":)" +
        quoted(from) + R"(,"to_sequence":)" + quoted(to) + R"(,"count":)" + quoted(count) +
        R"(},"loss":null,"uptime_ns":null})");
  }

  Options options_;
  evidence::testing::DeterministicRandom random_;
  std::string nonce_;
  std::vector<evidence::SourceRecord> records_;
  std::uint64_t lost_ = 0;
  std::optional<evidence::PreviousEpoch> previous_epoch_;
  std::optional<std::string> previous_reason_ = std::string(evidence::kFirstEpochOfSource);
};

}  // namespace agentforge::forensics::testing
