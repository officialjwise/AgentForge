#include "agentforge/forensics/config.hpp"

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/forensics/layout.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

constexpr std::string_view kConfigVersion = "1";
constexpr std::uint64_t kMinSegmentBytes = 4'096;
constexpr std::uint64_t kMaxSegmentBytes = 1ULL << 30U;
constexpr std::int64_t kMaxCheckpointEntries = 100'000;
constexpr std::int64_t kMaxCheckpointSeconds = 86'400;
constexpr std::int64_t kMaxQueueBatches = 4'096;
constexpr std::int64_t kMaxSessions = 256;

[[nodiscard]] VaultResult<void> invalid(std::string detail) {
  return vault_fail<void>(VaultErrorCode::config_invalid, std::move(detail));
}

template <typename T>
[[nodiscard]] bool within(T value, std::int64_t minimum, std::int64_t maximum) {
  return static_cast<std::int64_t>(value) >= minimum && static_cast<std::int64_t>(value) <= maximum;
}

[[nodiscard]] bool is_plain_absolute_path(std::string_view path) {
  return path.size() > 1 && path.size() <= 1'024 && path.starts_with('/') &&
         path.find("//") == std::string_view::npos && path.find("/../") == std::string_view::npos &&
         path.find("/./") == std::string_view::npos && !path.ends_with('/') &&
         !path.ends_with("/..") && !path.ends_with("/.");
}

}  // namespace

VaultResult<void> validate_config(const VaultConfig& config) {
  if (!evidence::ledger::log_id(evidence::ledger::LogKind::registry, config.vault_id,
                                std::nullopt)) {
    return invalid("vault_id is not a plain identifier");
  }
  if (!evidence::parse_id("usr", config.development_actor_id)) {
    return invalid("development_actor_id is not a usr_ identifier");
  }
  if (!is_plain_absolute_path(config.keystore_directory) ||
      !is_plain_absolute_path(config.anchor_directory)) {
    return invalid("the keystore and anchor directories need absolute, plain paths");
  }
  if (directories_overlap(config.keystore_directory, config.anchor_directory)) {
    return invalid("the keystore and anchor directories overlap");
  }
  if (config.segment_bytes < kMinSegmentBytes || config.segment_bytes > kMaxSegmentBytes) {
    return invalid("segment_bytes is out of range");
  }
  if (!within(config.checkpoint_entries, 1, kMaxCheckpointEntries) ||
      !within(config.checkpoint_seconds, 1, kMaxCheckpointSeconds)) {
    return invalid("the checkpoint cadence is out of range");
  }
  if (!within(config.writer_queue_batches, 1, kMaxQueueBatches) ||
      !within(config.max_sessions, 1, kMaxSessions)) {
    return invalid("a limit is out of range");
  }
  return VaultResult<void>::success();
}

evidence::JsonValue config_to_json(const VaultConfig& config) {
  using evidence::JsonValue;
  return JsonValue::object({
      {"config_version", kConfigVersion},
      {"vault_id", config.vault_id},
      {"data_class", kDataClass},
      {"created_at_utc", evidence::format_utc(config.created_at_utc)},
      {"development_actor_id", config.development_actor_id},
      {"keystore_directory", config.keystore_directory},
      {"anchor_directory", config.anchor_directory},
      {"sync_mode", to_string(config.sync_mode)},
      {"accept_unsigned", config.accept_unsigned},
      {"allow_test_keys", config.allow_test_keys},
      {"segment_bytes", evidence::to_decimal(config.segment_bytes)},
      {"checkpoint_entries", static_cast<std::int64_t>(config.checkpoint_entries)},
      {"checkpoint_seconds", static_cast<std::int64_t>(config.checkpoint_seconds)},
      {"writer_queue_batches", static_cast<std::int64_t>(config.writer_queue_batches)},
      {"max_sessions", static_cast<std::int64_t>(config.max_sessions)},
  });
}

VaultResult<VaultConfig> decode_config(const evidence::JsonValue& value) {
  detail::StrictObject object(
      value, "vault.json", VaultErrorCode::config_invalid,
      {"config_version", "vault_id", "data_class", "created_at_utc", "development_actor_id",
       "keystore_directory", "anchor_directory", "sync_mode", "accept_unsigned", "allow_test_keys",
       "segment_bytes", "checkpoint_entries", "checkpoint_seconds", "writer_queue_batches",
       "max_sessions"});
  object.constant("config_version", kConfigVersion);
  object.constant("data_class", kDataClass);
  VaultConfig config;
  config.vault_id = object.string("vault_id");
  config.created_at_utc = object.time("created_at_utc");
  config.development_actor_id = object.string("development_actor_id");
  config.keystore_directory = object.string("keystore_directory");
  config.anchor_directory = object.string("anchor_directory");
  const std::string sync_mode = object.string("sync_mode");
  if (sync_mode == to_string(SyncMode::process_crash_only)) {
    config.sync_mode = SyncMode::process_crash_only;
  } else if (sync_mode != to_string(SyncMode::full)) {
    object.problem("sync_mode is not a known mode");
  }
  config.accept_unsigned = object.boolean("accept_unsigned");
  config.allow_test_keys = object.boolean("allow_test_keys");
  config.segment_bytes = object.decimal("segment_bytes");
  config.checkpoint_entries =
      static_cast<std::uint32_t>(object.integer("checkpoint_entries", 1, kMaxCheckpointEntries));
  config.checkpoint_seconds =
      static_cast<std::uint32_t>(object.integer("checkpoint_seconds", 1, kMaxCheckpointSeconds));
  config.writer_queue_batches =
      static_cast<std::uint32_t>(object.integer("writer_queue_batches", 1, kMaxQueueBatches));
  config.max_sessions = static_cast<std::uint32_t>(object.integer("max_sessions", 1, kMaxSessions));
  if (!object.ok()) {
    return object.failure<VaultConfig>();
  }
  if (auto valid = validate_config(config); !valid) {
    return VaultResult<VaultConfig>::failure(std::move(valid).error());
  }
  return VaultResult<VaultConfig>::success(std::move(config));
}

VaultResult<std::string> encode_config(const VaultConfig& config) {
  if (auto valid = validate_config(config); !valid) {
    return VaultResult<std::string>::failure(std::move(valid).error());
  }
  auto canonical = evidence::canonicalize(config_to_json(config));
  if (!canonical) {
    return VaultResult<std::string>::failure(
        vault_error(VaultErrorCode::config_invalid, "canonical form", canonical.error()));
  }
  return VaultResult<std::string>::success(std::move(canonical).value() + "\n");
}

VaultResult<evidence::Sha256Digest> config_hash(const VaultConfig& config) {
  using Digest = evidence::Sha256Digest;
  auto text = encode_config(config);
  if (!text) {
    return VaultResult<Digest>::failure(std::move(text).error());
  }
  text.value().pop_back();  // The newline is not part of the canonical form.
  auto digest = evidence::tagged_hash(evidence::HashTag::raw_object, text.value());
  if (!digest) {
    return VaultResult<Digest>::failure(
        vault_error(VaultErrorCode::internal_error, "configuration hash", digest.error()));
  }
  return VaultResult<Digest>::success(digest.value());
}

}  // namespace agentforge::forensics
