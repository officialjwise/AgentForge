#include "agentforge/forensics/verifier/trust_file.hpp"

#include <algorithm>
#include <set>
#include <utility>

#include "agentforge/evidence/ids.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::ErrorCode;
using evidence::JsonValue;

constexpr std::size_t kMaxItems = 1'024;
constexpr std::size_t kMaxLogIdBytes = 128;

template <typename T>
[[nodiscard]] evidence::Result<T> invalid(std::string what) {
  return evidence::fail<T>(ErrorCode::invalid_record, "trust: " + std::move(what));
}

[[nodiscard]] bool is_log_id(std::string_view text) {
  return !text.empty() && text.size() <= kMaxLogIdBytes && std::ranges::all_of(text, [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' ||
           c == '_' || c == ':' || c == '-';
  });
}

[[nodiscard]] std::optional<PinnedCheckpoint> read_pin(const JsonValue& value) {
  const auto ledger_id = text_of(value, "ledger_id");
  const auto position = decimal_of(value, "position");
  const auto hash = hash_of(value, "checkpoint_hash");
  if (!has_members(value, {"ledger_id", "position", "checkpoint_hash"}) || !is_log_id(ledger_id) ||
      !position.has_value() || *position == 0 || !hash.has_value()) {
    return std::nullopt;
  }
  return PinnedCheckpoint{.ledger_id = ledger_id, .position = *position, .checkpoint_hash = *hash};
}

[[nodiscard]] evidence::Result<void> read_keys(const JsonValue& document, TrustFile& trust) {
  const auto* keys = array_of(document, "keys");
  if (keys == nullptr || keys->empty() || keys->size() > kMaxItems) {
    return invalid<void>("keys: from 1 to 1024");
  }
  for (std::size_t index = 0; index < keys->size(); ++index) {
    auto record = evidence::decode_key_record((*keys)[index]);
    if (!record) {
      return invalid<void>("keys[" + std::to_string(index) + "]: " + record.error().detail);
    }
    // The registry accepts the same record twice. A file that repeats one was put together badly.
    if (trust.keys.find(record.value().key_id) != nullptr) {
      return invalid<void>("keys[" + std::to_string(index) + "]: the key is there twice");
    }
    if (auto added = trust.keys.add(std::move(record).value()); !added) {
      return added;
    }
  }
  return evidence::Result<void>::success();
}

[[nodiscard]] evidence::Result<void> read_pins(const JsonValue& document, TrustFile& trust) {
  const auto* pins = array_of(document, "pinned_checkpoints");
  if (pins == nullptr || pins->size() > kMaxItems) {
    return invalid<void>("pinned_checkpoints: at most 1024");
  }
  std::set<std::pair<std::string, std::uint64_t>> seen;
  for (std::size_t index = 0; index < pins->size(); ++index) {
    auto pin = read_pin((*pins)[index]);
    if (!pin.has_value() || !seen.emplace(pin->ledger_id, pin->position).second) {
      return invalid<void>("pinned_checkpoints[" + std::to_string(index) +
                           "]: not a checkpoint, or its position is pinned twice");
    }
    trust.pinned_checkpoints.push_back(std::move(*pin));
  }
  return evidence::Result<void>::success();
}

}  // namespace

evidence::Result<TrustFile> read_trust_file(std::string_view text) {
  using Read = evidence::Result<TrustFile>;
  const auto document = evidence::parse_json(text);
  if (!document) {
    return Read::failure(document.error());
  }
  const auto& value = document.value();
  const bool names_export = value.find("expected_export_manifest_hash") != nullptr;
  const bool is_complete =
      names_export
          ? has_members(value, {"trust_version", "policy_version", "expected_tenant_id", "keys",
                                "pinned_checkpoints", "expected_export_manifest_hash"})
          : has_members(value, {"trust_version", "policy_version", "expected_tenant_id", "keys",
                                "pinned_checkpoints"});
  if (!is_complete) {
    return invalid<TrustFile>("unexpected or missing members");
  }
  if (text_of(value, "trust_version") != "1") {
    return invalid<TrustFile>("trust_version: expected \"1\"");
  }
  if (text_of(value, "policy_version") != evidence::kVerificationPolicyVersion) {
    return invalid<TrustFile>("policy_version: another policy than this program applies");
  }
  TrustFile trust;
  if (!value.find("expected_tenant_id")->is_null()) {
    trust.expected_tenant_id = text_of(value, "expected_tenant_id");
    if (!evidence::parse_id("tnt", *trust.expected_tenant_id)) {
      return invalid<TrustFile>("expected_tenant_id: not a tenant identifier");
    }
  }
  if (names_export) {
    trust.expected_export_manifest_hash = hash_of(value, "expected_export_manifest_hash");
    if (!trust.expected_export_manifest_hash.has_value()) {
      return invalid<TrustFile>("expected_export_manifest_hash: not a hash");
    }
  }
  if (auto keys = read_keys(value, trust); !keys) {
    return Read::failure(std::move(keys).error());
  }
  if (auto pins = read_pins(value, trust); !pins) {
    return Read::failure(std::move(pins).error());
  }
  const auto hash = evidence::tagged_hash(evidence::HashTag::raw_object, text);
  if (!hash) {
    return Read::failure(hash.error());
  }
  trust.file_hash = hash.value();
  return Read::success(std::move(trust));
}

}  // namespace agentforge::forensics::verifier
