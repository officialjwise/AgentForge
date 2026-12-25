#include "agentforge/forensics/submission.hpp"

#include <algorithm>
#include <array>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/errors.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/envelope_builder.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::ReasonCode;
using evidence::SourceRecord;
using evidence::VerificationItem;
using evidence::VerificationStatus;

constexpr std::string_view kSignedBatchType = "agentforge.signed_batch";
constexpr std::string_view kSignedBatchVersion = "1";
constexpr std::size_t kNonceHexLength = 32;
constexpr std::string_view kSensorPrefix = "sensor.";
constexpr std::string_view kLifecycleType = "sensor.lifecycle";
// Any valid identifier: the envelope checks look at the form, and the commit sets the real one.
constexpr std::string_view kNoEvidenceYet = "evd_01j0000000e008000000000000";

// The event contracts name themselves in the member "schema".
constexpr std::array<std::pair<std::string_view, std::string_view>, 4> kSensorEventTypes{{
    {"agentforge.sensor.process_event", "sensor.process"},
    {"agentforge.sensor.file_event", "sensor.file"},
    {"agentforge.sensor.network_event", "sensor.network"},
    {"agentforge.sensor.lifecycle_event", kLifecycleType},
}};

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

[[nodiscard]] Refused refuse(std::string_view reason, std::string_view detail = "") {
  return Refused{.reason = std::string(reason), .detail = std::string(detail), .tenant_id = ""};
}

// "record 12: metadata: ..." so that a refusal says where to look without repeating the content.
[[nodiscard]] Refused refuse_record(std::string_view reason, std::size_t index,
                                    std::string_view what) {
  return refuse(reason, "record " + std::to_string(index) + ": " + std::string(what));
}

[[nodiscard]] std::optional<std::string> text_member(const JsonValue& object,
                                                     std::string_view name) {
  const auto* member = object.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::nullopt : std::optional(*text);
}

[[nodiscard]] std::optional<std::uint64_t> decimal_member(const JsonValue& object,
                                                          std::string_view name) {
  const auto text = text_member(object, name);
  if (!text.has_value()) {
    return std::nullopt;
  }
  const auto number = evidence::parse_decimal_u64(*text);
  return number ? std::optional(number.value()) : std::nullopt;
}

[[nodiscard]] Checked<SourceRecord> record_of_event(const transport::BatchV1& batch,
                                                    std::size_t index, std::string salt) {
  auto event = evidence::parse_json(batch.events[index].json);
  if (!event) {
    return refuse_record("schema_invalid", index, evidence::to_string(event.error().code));
  }
  if (evidence::contains_tenant_field(event.value())) {
    return refuse_record("tenant_field_in_payload", index, "tenant member");
  }
  const auto schema = text_member(event.value(), "schema");
  const auto* type = std::ranges::find(kSensorEventTypes, schema.value_or(""),
                                       &std::pair<std::string_view, std::string_view>::first);
  if (type == kSensorEventTypes.end()) {
    return refuse_record("schema_invalid", index, "schema: not a known event contract");
  }
  return SourceRecord{.ordering = {.source_id = batch.stream.collector_id,
                                   .stream_epoch = batch.stream.stream_epoch,
                                   .source_sequence = batch.events[index].sequence,
                                   .boot_id = batch.stream.boot_id.to_string()},
                      .salt = std::move(salt),
                      .predecessor_hash = std::nullopt,
                      .event_type = std::string(type->second),
                      .event = std::move(event).value()};
}

[[nodiscard]] bool is_nonce(std::string_view text) {
  return text.size() == kNonceHexLength && std::ranges::all_of(text, [](char c) {
           return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
         });
}

}  // namespace

VaultResult<Checked<Submission>> read_transport_batch(std::string& received,
                                                      const transport::BatchV1& batch,
                                                      evidence::RandomSource& random) {
  using Outcome = VaultResult<Checked<Submission>>;
  Submission submission{
      .received = {},
      .batch_id = evidence::format_id(evidence::kBatchIdPrefix, batch.batch_id.bytes),
      .collector_id = batch.stream.collector_id,
      .stream = {.source_id = batch.stream.collector_id, .stream_epoch = batch.stream.stream_epoch},
      .boot_id = batch.stream.boot_id.to_string(),
      .stream_nonce = batch.stream.stream_nonce.to_hex(),
      .covered = {.first = batch.first_sequence, .last = batch.last_sequence},
      .manifest = std::nullopt,
      .records = {}};
  submission.records.reserve(batch.events.size());
  for (std::size_t index = 0; index < batch.events.size(); ++index) {
    auto salt = evidence::generate_salt(random);
    if (!salt) {
      return Outcome::failure(
          vault_error(VaultErrorCode::internal_error, "randomness", salt.error()));
    }
    auto record = record_of_event(batch, index, std::move(salt).value());
    if (auto* refused = std::get_if<Refused>(&record); refused != nullptr) {
      return Outcome::success(std::move(*refused));
    }
    submission.records.push_back(std::get<SourceRecord>(std::move(record)));
  }
  submission.received = std::move(received);
  return Outcome::success(std::move(submission));
}

VaultResult<std::string> encode_signed_batch(const evidence::SignedManifest& manifest,
                                             const std::vector<SourceRecord>& records,
                                             std::string_view stream_nonce) {
  std::string text;
  const auto add_line = [&text](const JsonValue& value) {
    const auto line = evidence::canonicalize(value);
    if (!line) {
      return VaultResult<void>::failure(
          vault_error(VaultErrorCode::invalid_argument, "signed batch", line.error()));
    }
    text.append(line.value()).push_back('\n');
    return VaultResult<void>::success();
  };
  auto added = add_line(
      JsonValue::object({{"type", kSignedBatchType},
                         {"version", kSignedBatchVersion},
                         {"stream_nonce", stream_nonce},
                         {"signed_manifest", evidence::signed_manifest_to_json(manifest)}}));
  for (const auto& record : records) {
    if (!added) {
      break;
    }
    added = add_line(evidence::source_record_to_json(record));
  }
  if (!added) {
    return pass_on<std::string>(added.error());
  }
  if (text.size() > kMaxSignedBatchBytes) {
    return VaultResult<std::string>::failure(
        VaultError{VaultErrorCode::invalid_argument, "signed batch: too large"});
  }
  return VaultResult<std::string>::success(std::move(text));
}

namespace {

// Takes the next line off `rest`. Unset when the text does not end with a line feed.
[[nodiscard]] std::optional<std::string_view> take_line(std::string_view& rest) {
  const auto end = rest.find('\n');
  if (end == std::string_view::npos) {
    return std::nullopt;
  }
  const auto line = rest.substr(0, end);
  rest.remove_prefix(end + 1);
  return line;
}

[[nodiscard]] Checked<SourceRecord> record_of_line(std::string_view line, std::size_t index) {
  const auto value = evidence::parse_json(line);
  if (!value) {
    return refuse_record("schema_invalid", index, evidence::to_string(value.error().code));
  }
  auto record = evidence::decode_source_record(value.value());
  if (!record) {
    const auto code = record.error().code;
    return refuse_record(code == evidence::ErrorCode::tenant_field_forbidden
                             ? "tenant_field_in_payload"
                             : "schema_invalid",
                         index, evidence::to_string(code));
  }
  return std::move(record).value();
}

}  // namespace

Checked<Submission> read_signed_batch(std::string& received) {
  if (received.size() > kMaxSignedBatchBytes) {
    return refuse("schema_invalid", "too large");
  }
  std::string_view rest = received;
  const auto first_line = take_line(rest);
  if (!first_line.has_value()) {
    return refuse("schema_invalid", "no complete first line");
  }
  const auto head = evidence::parse_json(*first_line);
  if (!head) {
    return refuse("schema_invalid", evidence::to_string(head.error().code));
  }
  detail::StrictObject object(head.value(), "signed batch", VaultErrorCode::invalid_argument,
                              {"type", "version", "stream_nonce", "signed_manifest"});
  object.constant("type", kSignedBatchType);
  object.constant("version", kSignedBatchVersion);
  Submission submission;
  submission.stream_nonce = object.string("stream_nonce");
  if (!object.ok() || !is_nonce(submission.stream_nonce)) {
    return refuse("schema_invalid", object.ok() ? "stream_nonce" : object.error().detail);
  }
  auto manifest = evidence::decode_signed_manifest(object.member("signed_manifest"));
  if (!manifest) {
    return refuse("schema_invalid",
                  "signed_manifest: " + std::string(evidence::to_string(manifest.error().code)));
  }
  while (!rest.empty()) {
    const auto index = submission.records.size();
    const auto line = take_line(rest);
    if (!line.has_value()) {
      return refuse_record("schema_invalid", index, "no complete line");
    }
    auto record = record_of_line(*line, index);
    if (auto* refused = std::get_if<Refused>(&record); refused != nullptr) {
      return std::move(*refused);
    }
    submission.records.push_back(std::get<SourceRecord>(std::move(record)));
  }
  if (submission.records.empty()) {
    return refuse("schema_invalid", "no records");
  }
  const auto& stated = manifest.value().manifest;
  if (!stated.collector_id.has_value()) {
    return refuse("schema_invalid", "signed_manifest: no collector_id");
  }
  submission.batch_id = stated.batch_id;
  submission.collector_id = *stated.collector_id;
  submission.stream = {.source_id = stated.source_id, .stream_epoch = stated.stream_epoch};
  submission.boot_id = stated.boot_id;
  submission.covered = {.first = stated.first_sequence, .last = stated.last_sequence};
  submission.manifest = std::move(manifest).value();
  submission.received = std::move(received);
  return submission;
}

std::optional<SequenceRange> CheckedBatch::range() const {
  const auto& records = submission.records;
  return records.empty()
             ? std::nullopt
             : std::optional(SequenceRange{.first = records.front().ordering.source_sequence,
                                           .last = records.back().ordering.source_sequence});
}

std::optional<LossStatement> loss_statement(const SourceRecord& record, std::size_t leaf_index) {
  if (record.event_type != kLifecycleType ||
      text_member(record.event, "lifecycle_type") != "loss_marker") {
    return std::nullopt;
  }
  const auto* marker = record.event.find("loss_marker");
  if (marker == nullptr || marker->if_object() == nullptr) {
    return std::nullopt;
  }
  LossStatement statement{.leaf_index = leaf_index,
                          .stage = text_member(*marker, "stage").value_or(""),
                          .reason = text_member(*marker, "reason").value_or(""),
                          .range = std::nullopt,
                          .count = decimal_member(*marker, "count")};
  const auto from = decimal_member(*marker, "from_sequence");
  const auto to = decimal_member(*marker, "to_sequence");
  // Numbering starts at 1. A range that starts at 0 or ends before it starts names no number, and
  // a count of 0 no loss; the record itself keeps what the source wrote.
  if (from.has_value() && to.has_value() && *from > 0 && *from <= *to) {
    statement.range = SequenceRange{.first = *from, .last = *to};
  }
  if (statement.count == 0) {
    statement.count.reset();
  }
  return statement;
}

Checked<EnrollmentRecord> check_submitter(const RegistryState& registry,
                                          const Submitter& submitter) {
  const auto* enrolled = registry.enrollment(SubmitterType::collector, submitter.collector_id);
  if (enrolled == nullptr) {
    return refuse("unknown_collector");
  }
  // An identity is worth what its certificate is: a second one for the same name is another peer.
  if (submitter.authentication == kAuthenticatedByMtls &&
      (submitter.certificate_spki_sha256.empty() ||
       enrolled->certificate_spki_sha256 != submitter.certificate_spki_sha256)) {
    return refuse("unknown_collector", "another certificate");
  }
  if (enrolled->status != EnrollmentStatus::active) {
    auto refused = refuse(enrolled->status == EnrollmentStatus::suspended ? "collector_suspended"
                                                                          : "collector_revoked");
    refused.tenant_id = enrolled->tenant_id;
    return refused;
  }
  return *enrolled;
}

namespace {

[[nodiscard]] std::string_view reason_for_signature(ReasonCode code) {
  switch (code) {
    case ReasonCode::key_untrusted:
    case ReasonCode::key_not_yet_valid:
      return "key_unknown";
    case ReasonCode::key_purpose_mismatch:
      return "key_wrong_purpose";
    case ReasonCode::test_key_rejected:
      return "test_key_rejected";
    case ReasonCode::key_expired:
    case ReasonCode::key_retired:
      return "key_retired_after_grace";
    case ReasonCode::key_revoked:
    case ReasonCode::key_revoked_later:
      return "key_revoked";
    default:
      return "signature_invalid";
  }
}

// One submission on its way through the checks. Each step returns the first refusal.
class Check {
 public:
  Check(const RegistryState& registry, const EventValidator& validator, const CheckRules& rules,
        const EnrollmentRecord& enrolled, CheckedBatch& batch, const evidence::UtcTime& now)
      : registry_(&registry),
        validator_(&validator),
        rules_(rules),
        enrolled_(&enrolled),
        batch_(&batch),
        now_(now) {}

  using Outcome = VaultResult<std::optional<Refused>>;

  [[nodiscard]] Outcome run() {
    if (auto refused = check_identity(); refused.has_value()) {
      return Outcome::success(std::move(refused));
    }
    if (const auto& manifest = batch_->submission.manifest; manifest.has_value()) {
      if (auto outcome = check_signature(*manifest); !outcome || outcome.value().has_value()) {
        return outcome;
      }
    }
    for (std::size_t index = 0; index < batch_->submission.records.size(); ++index) {
      if (auto outcome = check_record(index); !outcome || outcome.value().has_value()) {
        return outcome;
      }
    }
    return Outcome::success(std::nullopt);
  }

 private:
  [[nodiscard]] std::optional<Refused> check_identity() const {
    const auto& submission = batch_->submission;
    if (submission.collector_id != batch_->submitter.collector_id) {
      return refuse("collector_id_mismatch");
    }
    if (!std::ranges::binary_search(enrolled_->source_ids, submission.stream.source_id)) {
      return refuse("source_not_owned");
    }
    const auto* stated = submission.stated();
    if (stated == nullptr) {
      return rules_.accept_unsigned ? std::nullopt
                                    : std::optional(refuse("unsigned_batch_rejected"));
    }
    const auto& key_id = stated->key_id;
    const auto* key = registry_->key(key_id);
    if (key == nullptr) {
      return refuse("key_unknown");
    }
    if (key->purpose != evidence::KeyPurpose::batch_signing) {
      return refuse("key_wrong_purpose");
    }
    if (!std::ranges::binary_search(enrolled_->signing_key_ids, key_id)) {
      return refuse("key_not_owned");
    }
    return std::nullopt;
  }

  [[nodiscard]] Outcome check_signature(const evidence::SignedManifest& manifest) {
    evidence::KeyRegistry trust;
    if (auto added = trust.add(*registry_->key(manifest.manifest.key_id)); !added) {
      return Outcome::failure(vault_error(VaultErrorCode::internal_error, "key", added.error()));
    }
    const auto items = evidence::verify_batch(manifest, batch_->submission.records,
                                              {.allow_test_keys = rules_.allow_test_keys}, trust,
                                              {.mode = evidence::VerificationMode::submission,
                                               .verification_time_utc = now_,
                                               .existence = std::nullopt});
    const auto hash = evidence::manifest_hash(manifest.manifest);
    if (!items || !hash) {
      return Outcome::success(refuse("schema_invalid", "signed_manifest"));
    }
    batch_->manifest_hash = hash.value();
    const auto failed = [&items](std::string_view check) -> const VerificationItem* {
      const auto item = std::ranges::find(items.value(), check, &VerificationItem::check);
      return item == items.value().end() || item->status == VerificationStatus::verified ||
                     item->status == VerificationStatus::warning
                 ? nullptr
                 : &*item;
    };
    if (const auto* item = failed("signature"); item != nullptr) {
      return Outcome::success(
          refuse(reason_for_signature(item->reason), evidence::to_string(item->reason)));
    }
    if (failed("batch_records") != nullptr) {
      return Outcome::success(refuse("schema_invalid", "records"));
    }
    if (failed("merkle_root") != nullptr) {
      return Outcome::success(refuse("merkle_mismatch"));
    }
    if (failed("batch_fields") != nullptr) {
      return refuse_fields(manifest.manifest);
    }
    return Outcome::success(std::nullopt);
  }

  // The records give the signed root, so the manifest disagrees with itself: with the hash of its
  // last record, or with the numbers.
  [[nodiscard]] Outcome refuse_fields(const evidence::BatchManifest& manifest) const {
    const auto last = evidence::source_record_hash(batch_->submission.records.back());
    const bool hash_differs = !last || last.value() != manifest.last_record_hash;
    return Outcome::success(
        refuse(hash_differs ? "content_hash_mismatch" : "sequence_range_mismatch"));
  }

  [[nodiscard]] Outcome check_record(std::size_t index) {
    const auto& submission = batch_->submission;
    const auto& record = submission.records[index];
    const auto hash = evidence::source_record_hash(record);
    if (!hash) {
      return Outcome::success(
          refuse_record("schema_invalid", index, evidence::to_string(hash.error().code)));
    }
    // A manifest with a true root can still hold records that do not follow one another.
    if (batch_->is_signed() && index > 0 &&
        record.predecessor_hash != batch_->record_hashes.back()) {
      return Outcome::success(
          refuse_record("chain_break_in_batch", index, "not chained to the record before it"));
    }
    batch_->record_hashes.push_back(hash.value());
    if (auto refused = check_event(index); refused.has_value()) {
      return Outcome::success(std::move(refused));
    }
    if (auto loss = loss_statement(record, index); loss.has_value()) {
      batch_->losses.push_back(std::move(*loss));
    }
    return build(index);
  }

  [[nodiscard]] std::optional<Refused> check_event(std::size_t index) const {
    const auto& submission = batch_->submission;
    const auto& record = submission.records[index];
    if (const auto problem = validator_->check_event(record.event_type, record.event);
        !problem.empty()) {
      return refuse_record("schema_invalid", index, problem);
    }
    if (!record.event_type.starts_with(kSensorPrefix)) {
      return std::nullopt;
    }
    // The event names its place in the stream itself (DC-EVD-017). Two different statements about
    // one record cannot both be stored as what the source said.
    const auto differs = [&]() -> std::string_view {
      if (text_member(record.event, "collector_id") != submission.collector_id) {
        return "collector_id";
      }
      if (text_member(record.event, "boot_id") != record.ordering.boot_id) {
        return "boot_id";
      }
      if (decimal_member(record.event, "stream_epoch") != record.ordering.stream_epoch) {
        return "stream_epoch";
      }
      return decimal_member(record.event, "sequence") != record.ordering.source_sequence
                 ? "sequence"
                 : "";
    }();
    return differs.empty() ? std::nullopt
                           : std::optional(refuse_record(
                                 "schema_invalid", index,
                                 std::string(differs) + ": differs from the record's ordering"));
  }

  // Builds the envelope now, so that a record the vault could not describe is refused before
  // anything is stored.
  [[nodiscard]] Outcome build(std::size_t index) {
    const auto& submission = batch_->submission;
    const auto& record = submission.records[index];
    const BatchFacts facts{.tenant_id = batch_->tenant_id,
                           .collector_id = submission.collector_id,
                           .manifest = submission.manifest,
                           .batch_id = submission.batch_id,
                           .ingest_authentication = batch_->submitter.authentication,
                           .ingest_time = now_};
    auto envelope =
        build_envelope(facts, record, batch_->record_hashes.back(), kNoEvidenceYet, index);
    if (!envelope) {
      return envelope.error().code == VaultErrorCode::invalid_argument
                 ? Outcome::success(refuse_record("schema_invalid", index, envelope.error().detail))
                 : pass_on<std::optional<Refused>>(envelope.error());
    }
    // The sensor's own events were checked member by member and are mapped by this program. For any
    // other type the envelope repeats members nothing has checked yet.
    if (!validator_->knows(record.event_type)) {
      if (const auto problem = validator_->check_envelope(envelope.value()); !problem.empty()) {
        return Outcome::success(refuse_record("schema_invalid", index, problem));
      }
    }
    const auto values = evidence::check_envelope_values(envelope.value());
    if (!values) {
      return Outcome::success(
          refuse_record("schema_invalid", index, evidence::to_string(values.error().code)));
    }
    for (const auto& item : values.value()) {
      if (item.status != VerificationStatus::verified) {
        return Outcome::success(
            refuse_record("schema_invalid", index, item.check + ": " + item.detail));
      }
    }
    batch_->envelopes.push_back(std::move(envelope).value());
    return Outcome::success(std::nullopt);
  }

  const RegistryState* registry_;
  const EventValidator* validator_;
  CheckRules rules_;
  const EnrollmentRecord* enrolled_;
  CheckedBatch* batch_;
  evidence::UtcTime now_;
};

}  // namespace

VaultResult<Checked<CheckedBatch>> check_submission(
    const RegistryState& registry, const EventValidator& validator, const CheckRules& rules,
    const Submitter& submitter, Submission& submission, const evidence::UtcTime& now) {
  using Outcome = VaultResult<Checked<CheckedBatch>>;
  auto enrolled = check_submitter(registry, submitter);
  if (auto* refused = std::get_if<Refused>(&enrolled); refused != nullptr) {
    return Outcome::success(std::move(*refused));
  }
  const auto& enrollment = std::get<EnrollmentRecord>(enrolled);
  CheckedBatch batch{.tenant_id = enrollment.tenant_id,
                     .submitter = submitter,
                     .submission = std::move(submission),
                     .manifest_hash = std::nullopt,
                     .record_hashes = {},
                     .envelopes = {},
                     .losses = {}};
  auto outcome = Check(registry, validator, rules, enrollment, batch, now).run();
  if (!outcome || outcome.value().has_value()) {
    submission = std::move(batch.submission);
  }
  if (!outcome) {
    return Outcome::failure(std::move(outcome).error());
  }
  if (auto& refused = outcome.value(); refused.has_value()) {
    refused->tenant_id = enrollment.tenant_id;
    return Outcome::success(std::move(*refused));
  }
  return Outcome::success(std::move(batch));
}

}  // namespace agentforge::forensics
