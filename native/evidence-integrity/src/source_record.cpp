#include "agentforge/evidence/source_record.hpp"

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "decode.hpp"

namespace agentforge::evidence {
namespace {

bool is_lower_hex(std::string_view text) noexcept {
  for (const char c : text) {
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
      return false;
    }
  }
  return true;
}

bool is_boot_id(std::string_view text) noexcept {
  // Canonical lowercase UUID text, as the sensor contracts write boot IDs.
  if (text.size() != 36) {
    return false;
  }
  for (std::size_t index = 0; index < text.size(); ++index) {
    const char c = text[index];
    if (index == 8 || index == 13 || index == 18 || index == 23) {
      if (c != '-') {
        return false;
      }
    } else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
      return false;
    }
  }
  return true;
}

Result<void> check_record(const SourceRecord& record) {
  const auto bad = [](ErrorCode code, const char* detail) {
    return Result<void>::failure(Error{code, detail});
  };
  if (!detail::is_simple_id(record.ordering.source_id)) {
    return bad(ErrorCode::invalid_record,
               "source_record.ordering.source_id: not a simple identifier");
  }
  if (record.ordering.source_sequence == 0) {
    return bad(ErrorCode::invalid_record, "source_record.ordering.source_sequence: starts at 1");
  }
  if (record.ordering.boot_id.has_value() && !is_boot_id(*record.ordering.boot_id)) {
    return bad(ErrorCode::invalid_record, "source_record.ordering.boot_id: not a lowercase UUID");
  }
  if (record.salt.size() != 2 * kSaltBytes || !is_lower_hex(record.salt)) {
    return bad(ErrorCode::invalid_record, "source_record.salt: expected 32 lowercase hex");
  }
  if (!is_valid_event_type(record.event_type)) {
    return bad(ErrorCode::invalid_record, "source_record.event_type: not a valid event type");
  }
  if (record.event.if_object() == nullptr) {
    return bad(ErrorCode::invalid_record, "source_record.event: not an object");
  }
  if (contains_tenant_field(record.event)) {
    return bad(ErrorCode::tenant_field_forbidden,
               "source_record.event: a tenant member is never taken from a payload");
  }
  return Result<void>::success();
}

}  // namespace

StreamKey stream_of(const SourceRecord& record) {
  return StreamKey{record.ordering.source_id, record.ordering.stream_epoch};
}

Result<std::string> generate_salt(RandomSource& random) {
  std::array<std::uint8_t, kSaltBytes> salt{};
  auto filled = random.fill(salt);
  if (!filled) {
    return Result<std::string>::failure(std::move(filled).error());
  }
  return Result<std::string>::success(to_hex(ByteView{salt.data(), salt.size()}));
}

bool is_valid_event_type(std::string_view text) noexcept {
  if (text.empty() || text.size() > 128) {
    return false;
  }
  std::size_t parts = 0;
  std::size_t start = 0;
  while (start <= text.size()) {
    const std::size_t dot = text.find('.', start);
    const std::string_view part =
        text.substr(start, dot == std::string_view::npos ? std::string_view::npos : dot - start);
    if (!detail::is_snake_name(part)) {
      return false;
    }
    ++parts;
    if (dot == std::string_view::npos) {
      break;
    }
    start = dot + 1;
  }
  return parts >= 2;
}

bool contains_tenant_field(const JsonValue& value) noexcept {
  if (const auto* object = value.if_object(); object != nullptr) {
    for (const auto& member : *object) {
      if (member.name == "tenant_id" || member.name == "tenant" ||
          contains_tenant_field(member.value)) {
        return true;
      }
    }
    return false;
  }
  if (const auto* array = value.if_array(); array != nullptr) {
    for (const auto& item : *array) {
      if (contains_tenant_field(item)) {
        return true;
      }
    }
  }
  return false;
}

JsonValue source_record_to_json(const SourceRecord& record) {
  return JsonValue::object({
      {"record_version", "1"},
      {"ordering", JsonValue::object({
                       {"source_id", record.ordering.source_id},
                       {"stream_epoch", to_decimal(record.ordering.stream_epoch)},
                       {"source_sequence", to_decimal(record.ordering.source_sequence)},
                       {"boot_id", detail::nullable(record.ordering.boot_id)},
                   })},
      {"salt", record.salt},
      {"predecessor_hash", detail::nullable_hash_json(record.predecessor_hash)},
      {"event_type", record.event_type},
      {"event", record.event},
  });
}

Result<SourceRecord> decode_source_record(const JsonValue& value) {
  const detail::ObjectReader reader(value, "source_record");
  if (auto ok = reader.expect_members(
          {"record_version", "ordering", "salt", "predecessor_hash", "event_type", "event"});
      !ok) {
    return Result<SourceRecord>::failure(std::move(ok).error());
  }
  auto version = reader.string("record_version");
  if (!version || version.value() != "1") {
    return reader.failure<SourceRecord>("record_version", "\"1\"");
  }
  const detail::ObjectReader ordering(reader.member("ordering"), "source_record.ordering");
  if (auto ok =
          ordering.expect_members({"source_id", "stream_epoch", "source_sequence", "boot_id"});
      !ok) {
    return Result<SourceRecord>::failure(std::move(ok).error());
  }
  auto source_id = ordering.string("source_id");
  auto epoch = ordering.decimal_u64("stream_epoch");
  auto sequence = ordering.decimal_u64("source_sequence");
  auto boot_id = ordering.nullable_string("boot_id");
  auto salt = reader.string("salt");
  auto predecessor = reader.nullable_hash("predecessor_hash");
  auto event_type = reader.string("event_type");
  if (!source_id || !epoch || !sequence || !boot_id || !salt || !predecessor || !event_type) {
    return fail<SourceRecord>(ErrorCode::invalid_record,
                              "source_record: a member has the wrong type");
  }
  SourceRecord record;
  record.ordering = SourceOrdering{std::move(source_id).value(), epoch.value(), sequence.value(),
                                   std::move(boot_id).value()};
  record.salt = std::move(salt).value();
  record.predecessor_hash = predecessor.value();
  record.event_type = std::move(event_type).value();
  record.event = reader.member("event");
  if (auto checked = check_record(record); !checked) {
    return Result<SourceRecord>::failure(std::move(checked).error());
  }
  return Result<SourceRecord>::success(std::move(record));
}

Result<std::string> canonical_source_record(const SourceRecord& record) {
  if (auto checked = check_record(record); !checked) {
    return Result<std::string>::failure(std::move(checked).error());
  }
  return canonicalize(source_record_to_json(record));
}

Result<Sha256Digest> source_record_hash(const SourceRecord& record) {
  auto canonical = canonical_source_record(record);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(HashTag::source_record, std::string_view{canonical.value()});
}

RecordChainBuilder::RecordChainBuilder(std::string source_id, std::uint64_t stream_epoch,
                                       std::optional<std::string> boot_id)
    : source_id_(std::move(source_id)), stream_epoch_(stream_epoch), boot_id_(std::move(boot_id)) {}

Result<SourceRecord> RecordChainBuilder::append(std::uint64_t source_sequence,
                                                std::string event_type, JsonValue event,
                                                RandomSource& random) {
  if (source_sequence == 0 || source_sequence <= last_sequence_) {
    return fail<SourceRecord>(ErrorCode::invalid_argument,
                              "sequence must exceed the previous record's");
  }
  auto salt = generate_salt(random);
  if (!salt) {
    return Result<SourceRecord>::failure(std::move(salt).error());
  }
  SourceRecord record;
  record.ordering = SourceOrdering{source_id_, stream_epoch_, source_sequence, boot_id_};
  record.salt = std::move(salt).value();
  record.predecessor_hash = last_hash_;
  record.event_type = std::move(event_type);
  record.event = std::move(event);
  auto digest = source_record_hash(record);
  if (!digest) {
    return Result<SourceRecord>::failure(std::move(digest).error());
  }
  last_hash_ = digest.value();
  last_sequence_ = source_sequence;
  return Result<SourceRecord>::success(std::move(record));
}

}  // namespace agentforge::evidence
