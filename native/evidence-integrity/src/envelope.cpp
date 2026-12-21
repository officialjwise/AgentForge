#include "agentforge/evidence/envelope.hpp"

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"

namespace agentforge::evidence {
namespace {

using Status = VerificationStatus;

const std::string* string_member(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  return member == nullptr ? nullptr : member->if_string();
}

// The member as an optional string: nullopt for null, a sentinel failure when it is neither.
std::optional<std::optional<std::string>> nullable_string_member(const JsonValue& object,
                                                                 std::string_view name) {
  const auto* member = object.find(name);
  if (member == nullptr) {
    return std::nullopt;
  }
  if (member->is_null()) {
    return std::optional<std::string>{};
  }
  if (const auto* text = member->if_string(); text != nullptr) {
    return std::optional<std::string>{*text};
  }
  return std::nullopt;
}

}  // namespace

Result<Sha256Digest> envelope_hash(const JsonValue& envelope) {
  auto canonical = canonicalize(envelope);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(HashTag::envelope, std::string_view{canonical.value()});
}

Result<std::vector<VerificationItem>> check_envelope_against_record(const JsonValue& envelope,
                                                                    const SourceRecord& record) {
  using Out = Result<std::vector<VerificationItem>>;
  const auto* evidence_id = string_member(envelope, "evidence_id");
  const auto* content_hash_text = string_member(envelope, "content_hash");
  const auto* source_id = string_member(envelope, "source_id");
  const auto* epoch = string_member(envelope, "stream_epoch");
  const auto* sequence = string_member(envelope, "source_sequence");
  const auto* event_type = string_member(envelope, "event_type");
  const auto boot_id = nullable_string_member(envelope, "boot_id");
  const auto predecessor = nullable_string_member(envelope, "predecessor_hash");
  const auto* metadata = envelope.find("metadata");
  if (evidence_id == nullptr || content_hash_text == nullptr || source_id == nullptr ||
      epoch == nullptr || sequence == nullptr || event_type == nullptr || !boot_id.has_value() ||
      !predecessor.has_value() || metadata == nullptr || metadata->if_object() == nullptr) {
    return fail<std::vector<VerificationItem>>(ErrorCode::invalid_record,
                                               "envelope: a field the checks read is missing");
  }
  const std::string subject = "envelope:" + *evidence_id;
  std::vector<VerificationItem> items;

  auto recomputed = source_record_hash(record);
  if (!recomputed) {
    return Out::failure(std::move(recomputed).error());
  }
  items.push_back(*content_hash_text == recomputed.value().to_string()
                      ? VerificationItem{subject, "content_hash", Status::verified,
                                         ReasonCode::hash_matches, ""}
                      : VerificationItem{subject, "content_hash", Status::failed,
                                         ReasonCode::hash_mismatch,
                                         "content_hash differs from the source record's hash"});

  const std::optional<std::string> record_predecessor =
      record.predecessor_hash.has_value()
          ? std::optional<std::string>(record.predecessor_hash->to_string())
          : std::nullopt;
  std::string differs;
  if (*source_id != record.ordering.source_id) {
    differs = "source_id";
  } else if (*epoch != to_decimal(record.ordering.stream_epoch)) {
    differs = "stream_epoch";
  } else if (*sequence != to_decimal(record.ordering.source_sequence)) {
    differs = "source_sequence";
  } else if (*boot_id != record.ordering.boot_id) {
    differs = "boot_id";
  } else if (*predecessor != record_predecessor) {
    differs = "predecessor_hash";
  } else if (*event_type != record.event_type) {
    differs = "event_type";
  } else {
    // metadata is the signed event: compared in canonical form, so member order does not matter.
    const auto envelope_event = canonicalize(*metadata);
    const auto record_event = canonicalize(record.event);
    if (!envelope_event || !record_event || envelope_event.value() != record_event.value()) {
      differs = "metadata";
    }
  }
  items.push_back(differs.empty()
                      ? VerificationItem{subject, "source_fields", Status::verified,
                                         ReasonCode::fields_match, ""}
                      : VerificationItem{subject, "source_fields", Status::failed,
                                         ReasonCode::field_mismatch, differs + " differs"});
  items.push_back(
      contains_tenant_field(*metadata)
          ? VerificationItem{subject, "tenant", Status::failed, ReasonCode::malformed,
                             "metadata carries a tenant member"}
          : VerificationItem{subject, "tenant", Status::verified, ReasonCode::fields_match, ""});
  return Out::success(std::move(items));
}

}  // namespace agentforge::evidence
