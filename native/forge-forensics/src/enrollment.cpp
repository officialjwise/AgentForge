#include "agentforge/forensics/enrollment.hpp"

#include <algorithm>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/forensics/actor.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

constexpr std::size_t kMaxKeys = 64;
constexpr std::size_t kMaxSources = 256;
constexpr std::size_t kHexDigestLength = 64;
constexpr std::string_view kKeyIdPrefix = "kid_";

[[nodiscard]] bool is_lower_hex(std::string_view text) {
  return text.size() == kHexDigestLength && std::ranges::all_of(text, [](char character) {
           return (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f');
         });
}

[[nodiscard]] bool is_key_id(std::string_view text) {
  return text.starts_with(kKeyIdPrefix) && is_lower_hex(text.substr(kKeyIdPrefix.size()));
}

[[nodiscard]] JsonValue strings_to_json(const std::vector<std::string>& values) {
  evidence::JsonArray items;
  items.reserve(values.size());
  for (const auto& value : values) {
    items.emplace_back(value);
  }
  return {std::move(items)};
}

// A sorted array without duplicates, each item accepted by `valid`.
[[nodiscard]] std::vector<std::string> read_sorted(detail::StrictObject& object,
                                                   std::string_view name, std::size_t maximum,
                                                   bool (*valid)(std::string_view)) {
  std::vector<std::string> values;
  const auto* items = object.member(name).if_array();
  if (items == nullptr || items->size() > maximum) {
    object.problem(std::string(name) + " is not an array within its limit");
    return values;
  }
  values.reserve(items->size());
  for (const auto& item : *items) {
    const auto* text = item.if_string();
    if (text == nullptr || !valid(*text) || (!values.empty() && values.back() >= *text)) {
      object.problem(std::string(name) + " has an invalid, repeated or unsorted item");
      return values;
    }
    values.push_back(*text);
  }
  return values;
}

[[nodiscard]] bool identifier(std::string_view text) { return is_identifier(text); }

void read_kind(detail::StrictObject& object, EnrollmentRecord& record) {
  const std::string type = object.string("submitter_type");
  if (type == to_string(SubmitterType::service)) {
    record.submitter_type = SubmitterType::service;
  } else if (type != to_string(SubmitterType::collector)) {
    object.problem("submitter_type is unknown");
  }
  const std::string status = object.string("status");
  if (status == to_string(EnrollmentStatus::suspended)) {
    record.status = EnrollmentStatus::suspended;
  } else if (status == to_string(EnrollmentStatus::revoked)) {
    record.status = EnrollmentStatus::revoked;
  } else if (status != to_string(EnrollmentStatus::active)) {
    object.problem("status is unknown");
  }
}

// What the schema says in words: a collector belongs to one tenant and names its sources; a
// service has neither.
void check_kind(detail::StrictObject& object, const EnrollmentRecord& record) {
  if (record.submitter_type == SubmitterType::collector) {
    if (!evidence::parse_id("tnt", record.tenant_id)) {
      object.problem("a collector needs a tenant");
    }
    if (record.source_ids.empty()) {
      object.problem("a collector needs a source");
    }
    if (!is_identifier(record.submitter_id)) {
      object.problem("submitter_id is not an identifier");
    }
    if (!record.certificate_spki_sha256.has_value()) {
      object.problem("a collector needs a certificate");
    }
    return;
  }
  if (!record.tenant_id.empty() || !record.source_ids.empty()) {
    object.problem("a service has no tenant and no sources");
  }
  if (!evidence::parse_id("svc", record.submitter_id)) {
    object.problem("submitter_id is not a service identifier");
  }
}

}  // namespace

std::string_view to_string(SubmitterType type) noexcept {
  return type == SubmitterType::collector ? "collector" : "service";
}

std::string_view to_string(EnrollmentStatus status) noexcept {
  switch (status) {
    case EnrollmentStatus::active:
      return "active";
    case EnrollmentStatus::suspended:
      return "suspended";
    case EnrollmentStatus::revoked:
      return "revoked";
  }
  return "unknown";
}

JsonValue enrollment_to_json(const EnrollmentRecord& record) {
  return JsonValue::object({
      {"enrollment_record_version", "1"},
      {"submitter_type", to_string(record.submitter_type)},
      {"submitter_id", record.submitter_id},
      {"enrollment_version", evidence::to_decimal(record.version)},
      {"tenant_id", record.tenant_id.empty() ? JsonValue(nullptr) : JsonValue(record.tenant_id)},
      {"status", to_string(record.status)},
      {"certificate_spki_sha256", record.certificate_spki_sha256.has_value()
                                      ? JsonValue(*record.certificate_spki_sha256)
                                      : JsonValue(nullptr)},
      {"signing_key_ids", strings_to_json(record.signing_key_ids)},
      {"source_ids", strings_to_json(record.source_ids)},
      {"enrolled_at_utc", evidence::format_utc(record.enrolled_at_utc)},
  });
}

VaultResult<EnrollmentRecord> decode_enrollment(const JsonValue& value) {
  detail::StrictObject object(
      value, "enrollment", VaultErrorCode::registry_invalid,
      {"enrollment_record_version", "submitter_type", "submitter_id", "enrollment_version",
       "tenant_id", "status", "certificate_spki_sha256", "signing_key_ids", "source_ids",
       "enrolled_at_utc"});
  object.constant("enrollment_record_version", "1");
  EnrollmentRecord record;
  read_kind(object, record);
  record.submitter_id = object.string("submitter_id");
  record.version = object.decimal("enrollment_version");
  if (record.version == 0) {
    object.problem("enrollment_version starts at 1");
  }
  record.tenant_id = object.nullable_string("tenant_id").value_or("");
  record.certificate_spki_sha256 = object.nullable_string("certificate_spki_sha256");
  if (record.certificate_spki_sha256.has_value() &&
      !is_lower_hex(*record.certificate_spki_sha256)) {
    object.problem("certificate_spki_sha256 is not a digest");
  }
  record.signing_key_ids = read_sorted(object, "signing_key_ids", kMaxKeys, is_key_id);
  record.source_ids = read_sorted(object, "source_ids", kMaxSources, identifier);
  record.enrolled_at_utc = object.time("enrolled_at_utc");
  if (object.ok()) {
    check_kind(object, record);
  }
  if (!object.ok()) {
    return object.failure<EnrollmentRecord>();
  }
  return VaultResult<EnrollmentRecord>::success(std::move(record));
}

}  // namespace agentforge::forensics
