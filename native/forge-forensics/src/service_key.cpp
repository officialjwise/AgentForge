#include "agentforge/forensics/service_key.hpp"

#include <algorithm>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/keys.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

constexpr std::string_view kPurpose = "access_request_signing";
constexpr std::size_t kMaxReasonLength = 64;

[[nodiscard]] bool is_reason_code(std::string_view text) {
  return !text.empty() && text.size() <= kMaxReasonLength && text.front() >= 'a' &&
         text.front() <= 'z' && std::ranges::all_of(text, [](char character) {
           return (character >= 'a' && character <= 'z') ||
                  (character >= '0' && character <= '9') || character == '_';
         });
}

[[nodiscard]] std::optional<ServiceKeyRevocation> read_revocation(detail::StrictObject& object) {
  const auto& member = object.member("revocation");
  if (member.is_null()) {
    return std::nullopt;
  }
  detail::StrictObject revocation(member, "revocation", VaultErrorCode::registry_invalid,
                                  {"revoked_at_utc", "reason"});
  ServiceKeyRevocation result;
  result.revoked_at_utc = revocation.time("revoked_at_utc");
  result.reason = revocation.string("reason");
  if (!is_reason_code(result.reason)) {
    revocation.problem("reason is not a code");
  }
  if (!revocation.ok()) {
    object.problem(revocation.error().detail);
  }
  return result;
}

void read_key(detail::StrictObject& object, ServiceKeyRecord& record) {
  const auto raw = evidence::from_base64url(object.string("public_key"));
  if (!raw) {
    object.problem("public_key is not base64url");
    return;
  }
  const auto key = evidence::Ed25519PublicKey::from_raw(raw.value());
  if (!key) {
    object.problem("public_key is not a key");
    return;
  }
  record.public_key = key.value();
  const auto derived = evidence::derive_key_id(evidence::kAlgEd25519, record.public_key);
  if (!derived || derived.value() != record.key_id) {
    object.problem("key_id does not belong to the key");
  }
}

}  // namespace

VaultResult<ServiceKeyRecord> make_service_key(const evidence::Ed25519PublicKey& key,
                                               std::string service_id, evidence::UtcTime valid_from,
                                               std::optional<evidence::UtcTime> valid_until,
                                               bool test_only) {
  using Made = VaultResult<ServiceKeyRecord>;
  if (!evidence::parse_id("svc", service_id)) {
    return vault_fail<ServiceKeyRecord>(VaultErrorCode::invalid_argument, "service_id");
  }
  if (valid_until.has_value() && *valid_until <= valid_from) {
    return vault_fail<ServiceKeyRecord>(VaultErrorCode::invalid_argument, "validity");
  }
  auto key_id = evidence::derive_key_id(evidence::kAlgEd25519, key);
  if (!key_id) {
    return Made::failure(vault_error(VaultErrorCode::internal_error, "key_id", key_id.error()));
  }
  ServiceKeyRecord record;
  record.key_id = std::move(key_id).value();
  record.public_key = key;
  record.service_id = std::move(service_id);
  record.valid_from_utc = valid_from;
  record.valid_until_utc = valid_until;
  record.test_only = test_only;
  return Made::success(std::move(record));
}

JsonValue service_key_to_json(const ServiceKeyRecord& record) {
  JsonValue revocation(nullptr);
  if (record.revocation.has_value()) {
    revocation = JsonValue::object(
        {{"revoked_at_utc", evidence::format_utc(record.revocation->revoked_at_utc)},
         {"reason", record.revocation->reason}});
  }
  return JsonValue::object({
      {"service_key_record_version", "1"},
      {"key_id", record.key_id},
      {"alg", evidence::kAlgEd25519},
      {"public_key", evidence::to_base64url(record.public_key.raw())},
      {"purpose", kPurpose},
      {"service_id", record.service_id},
      {"valid_from_utc", evidence::format_utc(record.valid_from_utc)},
      {"valid_until_utc", record.valid_until_utc.has_value()
                              ? JsonValue(evidence::format_utc(*record.valid_until_utc))
                              : JsonValue(nullptr)},
      {"revocation", std::move(revocation)},
      {"test_only", record.test_only},
  });
}

VaultResult<ServiceKeyRecord> decode_service_key(const JsonValue& value) {
  detail::StrictObject object(
      value, "service key", VaultErrorCode::registry_invalid,
      {"service_key_record_version", "key_id", "alg", "public_key", "purpose", "service_id",
       "valid_from_utc", "valid_until_utc", "revocation", "test_only"});
  object.constant("service_key_record_version", "1");
  object.constant("alg", evidence::kAlgEd25519);
  object.constant("purpose", kPurpose);
  ServiceKeyRecord record;
  record.key_id = object.string("key_id");
  record.service_id = object.string("service_id");
  record.valid_from_utc = object.time("valid_from_utc");
  record.valid_until_utc = object.nullable_time("valid_until_utc");
  record.revocation = read_revocation(object);
  record.test_only = object.boolean("test_only");
  read_key(object, record);
  if (!evidence::parse_id("svc", record.service_id)) {
    object.problem("service_id is not a service identifier");
  }
  if (record.valid_until_utc.has_value() && *record.valid_until_utc <= record.valid_from_utc) {
    object.problem("the validity ends before it starts");
  }
  if (!object.ok()) {
    return object.failure<ServiceKeyRecord>();
  }
  return VaultResult<ServiceKeyRecord>::success(std::move(record));
}

}  // namespace agentforge::forensics
