#include "agentforge/evidence/envelope.hpp"

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/time.hpp"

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

// A member that is null or a non-negative integer: nullopt when absent or of another kind.
std::optional<std::optional<std::uint64_t>> nullable_count_member(const JsonValue& object,
                                                                  std::string_view name) {
  const auto* member = object.find(name);
  if (member == nullptr) {
    return std::nullopt;
  }
  if (member->is_null()) {
    return std::optional<std::uint64_t>{};
  }
  if (const auto* number = member->if_integer(); number != nullptr && *number >= 0) {
    return std::optional<std::uint64_t>{static_cast<std::uint64_t>(*number)};
  }
  return std::nullopt;
}

// What a sensor event states about time: the envelope may repeat this and nothing more.
struct EventTimes {
  std::optional<std::string> observed;      // canonical form
  std::optional<std::string> monotonic_ns;  // as the event writes it
  std::optional<std::uint64_t> bound_ms;    // through uncertainty_ms_from_ns
};

// nullopt when a time member of the event has a kind or a value that cannot be read.
std::optional<EventTimes> event_times(const JsonValue& event) {
  EventTimes times;
  if (const auto* observed = event.find("observed_time_utc");
      observed != nullptr && !observed->is_null()) {
    if (observed->if_string() == nullptr) {
      return std::nullopt;
    }
    auto parsed = parse_utc(*observed->if_string());
    if (!parsed) {
      return std::nullopt;
    }
    times.observed = format_utc(parsed.value());
  }
  if (const auto* monotonic = event.find("monotonic_ns");
      monotonic != nullptr && !monotonic->is_null()) {
    if (monotonic->if_string() == nullptr || !parse_decimal_u64(*monotonic->if_string())) {
      return std::nullopt;
    }
    times.monotonic_ns = *monotonic->if_string();
  }
  if (const auto* bound = event.find("time_uncertainty_ns");
      bound != nullptr && !bound->is_null()) {
    if (bound->if_string() == nullptr) {
      return std::nullopt;
    }
    auto nanoseconds = parse_decimal_u64(*bound->if_string());
    if (!nanoseconds) {
      return std::nullopt;
    }
    // A bound describes the observed time: without one there is nothing for it to bound.
    if (times.observed.has_value()) {
      times.bound_ms = uncertainty_ms_from_ns(nanoseconds.value());
    }
  }
  return times;
}

// The time fields of an envelope that the checks read.
struct EnvelopeTimes {
  std::optional<std::string> event;
  std::optional<std::string> observed;
  std::optional<std::string> monotonic_ns;
  std::optional<std::uint64_t> event_bound_ms;
  std::optional<std::uint64_t> observed_bound_ms;
};

// The first rule the envelope breaks, or an empty string.
std::string first_time_difference(const EnvelopeTimes& envelope, const EventTimes& event) {
  if (envelope.observed != event.observed) {
    return "observed_time_utc";
  }
  if (envelope.monotonic_ns != event.monotonic_ns) {
    return "monotonic_time_ns";
  }
  if (envelope.observed_bound_ms.has_value() && envelope.observed_bound_ms != event.bound_ms) {
    return "observed_time_uncertainty_ms";
  }
  if (envelope.event.has_value() && envelope.event != envelope.observed) {
    return "event_time_utc";
  }
  const bool event_bound_allowed =
      envelope.event.has_value() && envelope.event_bound_ms == envelope.observed_bound_ms;
  if (envelope.event_bound_ms.has_value() && !event_bound_allowed) {
    return "time_uncertainty_ms";
  }
  return "";
}

}  // namespace

std::optional<std::uint64_t> uncertainty_ms_from_ns(std::uint64_t nanoseconds) noexcept {
  constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;
  if (nanoseconds == 0) {
    return std::nullopt;
  }
  return nanoseconds / kNanosecondsPerMillisecond +
         (nanoseconds % kNanosecondsPerMillisecond == 0 ? 0U : 1U);
}

Result<std::vector<VerificationItem>> check_envelope_times(const JsonValue& envelope,
                                                           const SourceRecord& record) {
  using Out = Result<std::vector<VerificationItem>>;
  const auto* evidence_id = string_member(envelope, "evidence_id");
  const auto event_time = nullable_string_member(envelope, "event_time_utc");
  const auto observed = nullable_string_member(envelope, "observed_time_utc");
  const auto monotonic = nullable_string_member(envelope, "monotonic_time_ns");
  const auto event_bound = nullable_count_member(envelope, "time_uncertainty_ms");
  const auto observed_bound = nullable_count_member(envelope, "observed_time_uncertainty_ms");
  if (evidence_id == nullptr || !event_time.has_value() || !observed.has_value() ||
      !monotonic.has_value() || !event_bound.has_value() || !observed_bound.has_value()) {
    return fail<std::vector<VerificationItem>>(ErrorCode::invalid_record,
                                               "envelope: a time field the checks read is missing");
  }
  std::vector<VerificationItem> items;
  if (!record.event_type.starts_with("sensor.")) {
    return Out::success(std::move(items));
  }
  const std::string subject = "envelope:" + *evidence_id;
  const auto stated = event_times(record.event);
  if (!stated.has_value()) {
    items.push_back(VerificationItem{subject, "source_times", Status::failed, ReasonCode::malformed,
                                     "a time member of the event cannot be read"});
    return Out::success(std::move(items));
  }
  const EnvelopeTimes times{*event_time, *observed, *monotonic, *event_bound, *observed_bound};
  const std::string differs = first_time_difference(times, *stated);
  items.push_back(differs.empty()
                      ? VerificationItem{subject, "source_times", Status::verified,
                                         ReasonCode::fields_match, ""}
                      : VerificationItem{subject, "source_times", Status::failed,
                                         ReasonCode::field_mismatch,
                                         differs + " states more than, or differs from, the "
                                                   "signed event"});
  return Out::success(std::move(items));
}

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
