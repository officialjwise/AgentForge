#include "agentforge/evidence/envelope.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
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

// ---- Placeholder values (ADR-0026 section 1A) ---------------------------------------------------

constexpr std::string_view kDigestPrefix = "sha256:";
constexpr std::size_t kUuidLength = 36;
constexpr std::size_t kTypeIdSuffixLength = 26;
constexpr std::size_t kShortestZeroId = 16;
constexpr std::int64_t kReservedId = 4'294'967'295;  // (uid_t)-1 and (pid_t)-1

bool only(std::string_view text, char wanted) noexcept {
  return !text.empty() && std::ranges::all_of(text, [wanted](char c) { return c == wanted; });
}

// Case-insensitive for ASCII; `word` is lowercase.
bool is_word(std::string_view text, std::string_view word) noexcept {
  return std::ranges::equal(text, word, [](char a, char b) {
    return (a >= 'A' && a <= 'Z' ? static_cast<char>(a - 'A' + 'a') : a) == b;
  });
}

bool is_placeholder_word(std::string_view text) noexcept {
  constexpr std::array<std::string_view, 7> kWords{"unknown",   "none", "null", "nil",
                                                   "undefined", "n/a",  "-"};
  return std::ranges::any_of(kWords, [text](std::string_view word) { return is_word(text, word); });
}

// 00000000-0000-0000-0000-000000000000, or the same with only f.
bool is_empty_uuid(std::string_view text) noexcept {
  if (text.size() != kUuidLength || (text.front() != '0' && text.front() != 'f')) {
    return false;
  }
  for (std::size_t index = 0; index < text.size(); ++index) {
    const bool dash = index == 8 || index == 13 || index == 18 || index == 23;
    if (text[index] != (dash ? '-' : text.front())) {
      return false;
    }
  }
  return true;
}

bool is_placeholder_id(std::string_view text) {
  if (is_placeholder_word(text) || is_empty_uuid(text)) {
    return true;
  }
  if (text.size() > kTypeIdSuffixLength && text[text.size() - kTypeIdSuffixLength - 1] == '_' &&
      only(text.substr(text.size() - kTypeIdSuffixLength), '0')) {
    return true;
  }
  const std::string_view digits =
      text.starts_with(kDigestPrefix) ? text.substr(kDigestPrefix.size()) : text;
  return digits.size() >= kShortestZeroId && only(digits, '0');
}

// True for a placeholder and for text that is not a time at all.
bool is_placeholder_time(std::string_view text) {
  constexpr std::array<std::string_view, 4> kClockZeros{
      "1970-01-01T00:00:00Z", "1900-01-01T00:00:00Z", "1601-01-01T00:00:00Z",
      "0001-01-01T00:00:00Z"};
  const auto parsed = parse_utc(text);
  if (!parsed) {
    return true;
  }
  const std::string canonical = format_utc(parsed.value());
  return std::ranges::find(kClockZeros, canonical) != kClockZeros.end() ||
         canonical.starts_with("9999-12-31T23:59:59");
}

// Walks the fields the value checks read and keeps the first that holds a placeholder. A field
// that is absent, where the envelope requires it, makes the envelope unreadable for these checks.
class PlaceholderScan {
 public:
  explicit PlaceholderScan(const JsonValue& envelope) : envelope_(&envelope) {}

  void time(std::string_view name) {
    if (const auto* text = text_of(*envelope_, name); text != nullptr) {
      note(is_placeholder_time(*text), name);
    }
  }

  void id(std::string_view name) { id_in(*envelope_, "", name); }

  /// A label for which "none" is a statement of its own and not a stand-in for "unknown".
  void id_or_none(std::string_view name) {
    if (const auto* text = text_of(*envelope_, name); text != nullptr) {
      note(!is_word(*text, "none") && is_placeholder_id(*text), name);
    }
  }

  void ids_in(std::string_view object, std::initializer_list<std::string_view> names) {
    if (const auto* value = object_of(object); value != nullptr) {
      for (const auto name : names) {
        id_in(*value, object, name);
      }
    }
  }

  void numbers_in(std::string_view object, std::initializer_list<std::string_view> names) {
    if (const auto* value = object_of(object); value != nullptr) {
      for (const auto name : names) {
        const auto* member = value->find(name);
        readable_ = readable_ && member != nullptr;
        const auto* number = member == nullptr ? nullptr : member->if_integer();
        note(number != nullptr && *number == kReservedId, object, name);
      }
    }
  }

  void id_list(std::string_view name) {
    const auto* member = envelope_->find(name);
    readable_ = readable_ && member != nullptr;
    const auto* items = member == nullptr ? nullptr : member->if_array();
    if (items != nullptr) {
      note(std::ranges::any_of(*items,
                               [](const JsonValue& item) {
                                 const auto* text = item.if_string();
                                 return text != nullptr && is_placeholder_id(*text);
                               }),
           name);
    }
  }

  [[nodiscard]] bool readable() const noexcept { return readable_; }
  /// The first field with a placeholder, or empty.
  [[nodiscard]] const std::string& first() const noexcept { return first_; }

 private:
  const std::string* text_of(const JsonValue& object, std::string_view name) {
    const auto* member = object.find(name);
    readable_ = readable_ && member != nullptr;
    return member == nullptr ? nullptr : member->if_string();
  }

  const JsonValue* object_of(std::string_view name) {
    const auto* member = envelope_->find(name);
    readable_ = readable_ && member != nullptr;
    return member == nullptr || member->if_object() == nullptr ? nullptr : member;
  }

  void id_in(const JsonValue& object, std::string_view context, std::string_view name) {
    if (const auto* text = text_of(object, name); text != nullptr) {
      note(is_placeholder_id(*text), context, name);
    }
  }

  void note(bool placeholder, std::string_view name) { note(placeholder, "", name); }
  void note(bool placeholder, std::string_view context, std::string_view name) {
    if (placeholder && first_.empty()) {
      first_ = context.empty() ? std::string(name) : std::string(context) + "." + std::string(name);
    }
  }

  const JsonValue* envelope_;
  bool readable_ = true;
  std::string first_;
};

PlaceholderScan scan_placeholders(const JsonValue& envelope) {
  PlaceholderScan scan(envelope);
  for (const std::string_view name :
       {"evidence_id", "tenant_id", "source_id", "source_type", "collector_id", "collector_version",
        "collector_binary_digest", "boot_id"}) {
    scan.id(name);
  }
  for (const std::string_view name : {"event_time_utc", "observed_time_utc", "ingest_time_utc"}) {
    scan.time(name);
  }
  scan.ids_in("actor", {"id", "display_ref"});
  scan.ids_in("workload", {"type", "id", "container_id"});
  scan.numbers_in("workload", {"pid", "uid"});
  for (const std::string_view name : {"session_id", "task_id", "run_id", "step_id", "attempt_id",
                                      "tool_call_id", "policy_decision_id", "approval_id"}) {
    scan.id(name);
  }
  scan.ids_in("resource_refs",
              {"repository", "commit_sha", "build_id", "artifact_digest", "image_digest",
               "deployment_id", "cloud_account_id", "cloud_region", "cloud_request_id"});
  scan.id_or_none("redaction_policy_version");
  scan.id("raw_object_ref");
  scan.id_list("derived_from");
  scan.ids_in("transformation", {"name", "version"});
  scan.id("signed_batch_ref");
  scan.ids_in("coverage", {"scope"});
  return scan;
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

Result<std::vector<VerificationItem>> check_envelope_values(const JsonValue& envelope,
                                                            const EnvelopeValuePolicy& policy) {
  const auto* evidence_id = string_member(envelope, "evidence_id");
  const PlaceholderScan scan = scan_placeholders(envelope);
  if (evidence_id == nullptr || !scan.readable()) {
    return fail<std::vector<VerificationItem>>(ErrorCode::invalid_record,
                                               "envelope: a field the checks read is missing");
  }
  const std::string subject = "envelope:" + *evidence_id;
  std::vector<VerificationItem> items;
  items.push_back(scan.first().empty()
                      ? VerificationItem{subject, "placeholders", Status::verified,
                                         ReasonCode::fields_match, ""}
                      : VerificationItem{subject, "placeholders", Status::failed,
                                         ReasonCode::malformed,
                                         scan.first() + " holds a placeholder; unknown is null"});
  const bool raw_refused =
      !policy.raw_capture_authorized && !envelope.find("raw_object_ref")->is_null();
  items.push_back(raw_refused
                      ? VerificationItem{subject, "raw_reference", Status::failed,
                                         ReasonCode::malformed,
                                         "raw_object_ref is set without authorized raw capture"}
                      : VerificationItem{subject, "raw_reference", Status::verified,
                                         ReasonCode::fields_match, ""});
  return Result<std::vector<VerificationItem>>::success(std::move(items));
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
