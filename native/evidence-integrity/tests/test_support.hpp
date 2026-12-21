#pragma once

// Shared helpers for the evidence-integrity tests: synthetic sensor events, record chains, signed
// manifests and a trust set built from public test keys. All data is synthetic.

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::test {

inline constexpr std::string_view kBootId = "6f1c3c2e-1d2b-4c47-9a39-0d6b8f0c2a11";
inline constexpr std::string_view kValidFrom = "2026-01-01T00:00:00Z";

/// A small synthetic sensor.process event; `n` varies the content.
inline JsonValue process_event(std::uint64_t n) {
  return JsonValue::object({
      {"process", JsonValue::object({{"pid", static_cast<std::int64_t>(1000 + n)},
                                     {"executable", "/usr/bin/synthetic-workload"},
                                     {"exit_code", nullptr}})},
      {"lifecycle", "exec"},
  });
}

/// Records 1..count of one stream, chained, with deterministic salts.
inline std::vector<SourceRecord> make_chain(std::string source_id, std::uint64_t epoch,
                                            std::uint64_t count, std::string seed = "chain",
                                            std::uint64_t first_sequence = 1) {
  testing::DeterministicRandom random(std::move(seed));
  RecordChainBuilder builder(std::move(source_id), epoch, std::string(kBootId));
  std::vector<SourceRecord> records;
  for (std::uint64_t index = 0; index < count; ++index) {
    auto record =
        builder.append(first_sequence + index, "sensor.process", process_event(index), random);
    EXPECT_TRUE(record.has_value());
    records.push_back(std::move(record).value());
  }
  return records;
}

/// The key record of a public test key, trusted for one purpose (test_only).
inline KeyRecord test_key_record(std::string_view label, KeyPurpose purpose,
                                 std::optional<UtcTime> valid_until = std::nullopt) {
  auto key = testing::test_key(label);
  auto record = make_key_record(key.public_key().value(), purpose, KeyOwnerType::collector,
                                "collector-test", testing::utc(kValidFrom), valid_until, true);
  EXPECT_TRUE(record.has_value());
  return std::move(record).value();
}

inline KeyRegistry registry_of(std::vector<KeyRecord> records) {
  KeyRegistry registry;
  for (auto& record : records) {
    EXPECT_TRUE(registry.add(std::move(record)).has_value());
  }
  return registry;
}

/// Policy v1 with test keys allowed (the only keys tests have).
inline VerificationPolicy test_policy() {
  VerificationPolicy policy;
  policy.allow_test_keys = true;
  return policy;
}

inline SignatureContext submission_at(std::string_view time) {
  SignatureContext context;
  context.mode = VerificationMode::submission;
  context.verification_time_utc = testing::utc(time);
  return context;
}

/// A signed manifest over `records`, first of its epoch unless `previous` is given.
inline SignedManifest signed_batch(std::span<const SourceRecord> records,
                                   std::string_view key_label, std::uint64_t batch_number,
                                   const std::optional<Sha256Digest>& previous = std::nullopt) {
  auto key = testing::test_key(key_label);
  ManifestParameters parameters;
  Uuid uuid{0x01, 0x90, 0x00, 0x00, 0x00, 0x00, 0x70, 0x00, 0x80, 0x00};
  uuid[15] = static_cast<std::uint8_t>(batch_number & 0xFFU);
  uuid[14] = static_cast<std::uint8_t>((batch_number >> 8U) & 0xFFU);
  parameters.batch_id = format_id(kBatchIdPrefix, uuid);
  parameters.source_type = "forge_sensor";
  parameters.collector_id = "collector-test";
  parameters.prev_manifest_hash = previous;
  if (!previous.has_value()) {
    parameters.previous_epoch_reason = std::string(kFirstEpochOfSource);
  }
  parameters.key_id = derive_key_id(kAlgEd25519, key.public_key().value()).value();
  auto manifest = build_manifest(records, std::move(parameters));
  EXPECT_TRUE(manifest.has_value()) << (manifest ? "" : manifest.error().detail);
  auto signed_manifest = sign_manifest(std::move(manifest).value(), key);
  EXPECT_TRUE(signed_manifest.has_value());
  return std::move(signed_manifest).value();
}

inline bool has_item(const std::vector<VerificationItem>& items, VerificationStatus status,
                     ReasonCode reason) {
  return std::ranges::any_of(items, [&](const VerificationItem& item) {
    return item.status == status && item.reason == reason;
  });
}

inline std::string dump(const std::vector<VerificationItem>& items) {
  std::string out;
  for (const auto& item : items) {
    out += item.subject + " " + item.check + " " + std::string(to_string(item.status)) + " " +
           std::string(to_string(item.reason)) + " " + item.detail + "\n";
  }
  return out;
}

}  // namespace agentforge::evidence::test
