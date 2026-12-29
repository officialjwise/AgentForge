#include "agentforge/forensics/registry.hpp"

#include <algorithm>
#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/forensics/layout.hpp"
#include "agentforge/forensics/retention_policy.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::KeyOwnerType;
using evidence::KeyPurpose;
using evidence::KeyRecord;
using evidence::KeyStatus;
using evidence::Sha256Digest;
using evidence::UtcTime;

constexpr VaultErrorCode kInvalid = VaultErrorCode::registry_invalid;
constexpr std::string_view kCreated = "vault_created";
constexpr std::string_view kEnrollmentChanged = "enrollment_changed";
constexpr std::string_view kKeyRegistered = "key_registered";
constexpr std::string_view kKeyStatusChanged = "key_status_changed";
constexpr std::string_view kPolicyChanged = "policy_changed";
constexpr std::string_view kUnattributedHead = "unattributed_rejections_head";
constexpr std::string_view kRecovery = "recovery";
constexpr std::string_view kServiceKeyRegistered = "service_key_registered";
constexpr std::string_view kServiceKeyChanged = "service_key_changed";
constexpr std::string_view kRetentionKind = "retention";

[[nodiscard]] VaultResult<void> refuse(std::string detail) {
  return vault_fail<void>(kInvalid, std::move(detail));
}

[[nodiscard]] VaultResult<Sha256Digest> document_hash(const JsonValue& document) {
  using Hashed = VaultResult<Sha256Digest>;
  const auto canonical = evidence::canonicalize(document);
  if (!canonical) {
    return Hashed::failure(vault_error(kInvalid, "document", canonical.error()));
  }
  const auto hash = evidence::tagged_hash(evidence::HashTag::raw_object, canonical.value());
  if (!hash) {
    return Hashed::failure(
        vault_error(VaultErrorCode::internal_error, "document hash", hash.error()));
  }
  return Hashed::success(hash.value());
}

// The members of every body, checked before its details.
struct EventHead {
  std::string type;
  UtcTime recorded_at_utc;
};

void check_actor(detail::StrictObject& object) {
  detail::StrictObject actor(object.member("actor"), "actor", kInvalid,
                             {"type", "id", "authentication"});
  const std::string type = actor.string("type");
  if (type != to_string(ActorType::user) && type != to_string(ActorType::service) &&
      type != to_string(ActorType::vault)) {
    actor.problem("type is unknown");
  }
  if (!is_identifier(actor.string("id"))) {
    actor.problem("id is not an identifier");
  }
  if (!is_identifier(actor.string("authentication"))) {
    actor.problem("authentication is not a name");
  }
  if (!actor.ok()) {
    object.problem(actor.error().detail);
  }
}

[[nodiscard]] VaultResult<EventHead> read_head(const JsonValue& body) {
  detail::StrictObject object(
      body, "event", kInvalid,
      {"event_type", "recorded_at_utc", "actor", "reason", "change_ref", "details"});
  EventHead head;
  head.type = object.string("event_type");
  head.recorded_at_utc = object.time("recorded_at_utc");
  check_actor(object);
  const auto reason = object.nullable_string("reason");
  if (reason.has_value() && !is_valid_reason(*reason)) {
    object.problem("reason is not valid");
  }
  const auto change_ref = object.nullable_string("change_ref");
  if (change_ref.has_value() && !is_identifier(*change_ref)) {
    object.problem("change_ref is not an identifier");
  }
  if (head.type == kPolicyChanged && !change_ref.has_value()) {
    object.problem("a policy change needs a change_ref");
  }
  if (object.member("details").if_object() == nullptr) {
    object.problem("details is not an object");
  }
  if (!object.ok()) {
    return object.failure<EventHead>();
  }
  return VaultResult<EventHead>::success(std::move(head));
}

[[nodiscard]] VaultResult<KeyRecord> read_key(const JsonValue& details) {
  const detail::StrictObject object(details, "key event", kInvalid, {"key_record"});
  if (!object.ok()) {
    return object.failure<KeyRecord>();
  }
  auto record = evidence::decode_key_record(object.member("key_record"));
  if (!record) {
    return VaultResult<KeyRecord>::failure(vault_error(kInvalid, "key_record", record.error()));
  }
  return VaultResult<KeyRecord>::success(std::move(record).value());
}

[[nodiscard]] VaultResult<ServiceKeyRecord> read_service_key(const JsonValue& details) {
  const detail::StrictObject object(details, "service key event", kInvalid, {"service_key_record"});
  if (!object.ok()) {
    return object.failure<ServiceKeyRecord>();
  }
  return decode_service_key(object.member("service_key_record"));
}

[[nodiscard]] bool same_retirement(const KeyRecord& left, const KeyRecord& right) {
  return left.retirement.has_value() == right.retirement.has_value() &&
         (!left.retirement.has_value() ||
          (left.retirement->retired_at_utc == right.retirement->retired_at_utc &&
           left.retirement->accept_until_utc == right.retirement->accept_until_utc));
}

// A change states what happened to a key, never another key: only the status moves, and only
// forward. A revocation keeps an earlier retirement.
[[nodiscard]] bool is_key_successor(const KeyRecord& old_record, const KeyRecord& new_record) {
  const bool same_key = old_record.public_key == new_record.public_key &&
                        old_record.purpose == new_record.purpose &&
                        old_record.owner_type == new_record.owner_type &&
                        old_record.owner_id == new_record.owner_id &&
                        old_record.valid_from_utc == new_record.valid_from_utc &&
                        old_record.valid_until_utc == new_record.valid_until_utc &&
                        old_record.test_only == new_record.test_only;
  if (!same_key) {
    return false;
  }
  if (new_record.status == KeyStatus::retired) {
    return old_record.status == KeyStatus::active;
  }
  return new_record.status == KeyStatus::revoked && old_record.status != KeyStatus::revoked &&
         (old_record.status == KeyStatus::active || same_retirement(old_record, new_record));
}

// The end of a service key's validity can only come nearer, and a revocation is final.
[[nodiscard]] bool is_service_key_successor(const ServiceKeyRecord& old_record,
                                            const ServiceKeyRecord& new_record) {
  if (!(old_record.public_key == new_record.public_key) ||
      old_record.service_id != new_record.service_id ||
      old_record.valid_from_utc != new_record.valid_from_utc ||
      old_record.test_only != new_record.test_only || old_record.revocation.has_value()) {
    return false;
  }
  const bool same_end = old_record.valid_until_utc == new_record.valid_until_utc;
  const bool earlier_end = new_record.valid_until_utc.has_value() &&
                           (!old_record.valid_until_utc.has_value() ||
                            *new_record.valid_until_utc < *old_record.valid_until_utc);
  return new_record.revocation.has_value() ? (same_end || earlier_end) : earlier_end;
}

[[nodiscard]] JsonValue text_or_null(const std::string& text) {
  return text.empty() ? JsonValue(nullptr) : JsonValue(text);
}

}  // namespace

// ---- What the log says ----------------------------------------------------------------------

VaultResult<void> RegistryState::apply(const JsonValue& body) {
  const auto head = read_head(body);
  if (!head) {
    return VaultResult<void>::failure(head.error());
  }
  const auto& type = head.value().type;
  const auto& at = head.value().recorded_at_utc;
  const auto& details = *body.find("details");
  if ((type == kCreated) == configuration_hash_.has_value()) {
    return refuse("vault_created is the first event and only the first");
  }
  if (type == kCreated) {
    return apply_created(details);
  }
  if (type == kEnrollmentChanged) {
    return apply_enrollment(details, at);
  }
  if (type == kKeyRegistered) {
    return apply_new_key(details);
  }
  if (type == kKeyStatusChanged) {
    return apply_key_status(details);
  }
  if (type == kPolicyChanged) {
    return apply_policy(details, at);
  }
  if (type == kUnattributedHead) {
    return apply_unattributed_head(details);
  }
  if (type == kRecovery) {
    return apply_recovery(details);
  }
  if (type == kServiceKeyRegistered) {
    return apply_new_service_key(details);
  }
  if (type == kServiceKeyChanged) {
    return apply_service_key_change(details);
  }
  // The registry decides who may submit and which keys count. A program that does not understand
  // one of its events cannot know what is in force, so it does not guess.
  return refuse("an event type this program does not know");
}

VaultResult<void> RegistryState::apply_created(Details details) {
  detail::StrictObject object(details, "vault_created", kInvalid,
                              {"vault_format", "data_class", "configuration_hash"});
  object.constant("vault_format", kVaultFormat);
  object.constant("data_class", kDataClass);
  const auto hash = object.digest("configuration_hash");
  if (!object.ok()) {
    return object.failure<void>();
  }
  configuration_hash_ = hash;
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::check_signing_keys(const EnrollmentRecord& record) const {
  for (const auto& key_id : record.signing_key_ids) {
    if (record.submitter_type == SubmitterType::service) {
      const auto* found = service_key(key_id);
      if (found == nullptr || found->service_id != record.submitter_id) {
        return refuse("a signing key is not registered for this service");
      }
      continue;
    }
    const auto* found = key(key_id);
    if (found == nullptr || found->purpose != KeyPurpose::batch_signing ||
        found->owner_type != KeyOwnerType::collector || found->owner_id != record.submitter_id) {
      return refuse("a signing key is not registered for this collector");
    }
  }
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_enrollment(Details details, const UtcTime& at) {
  detail::StrictObject object(details, "enrollment_changed", kInvalid,
                              {"enrollment_hash", "enrollment"});
  const auto stated = object.digest("enrollment_hash");
  if (!object.ok()) {
    return object.failure<void>();
  }
  auto decoded = decode_enrollment(object.member("enrollment"));
  if (!decoded) {
    return VaultResult<void>::failure(decoded.error());
  }
  const auto hash = document_hash(object.member("enrollment"));
  if (!hash) {
    return VaultResult<void>::failure(hash.error());
  }
  if (hash.value() != stated) {
    return refuse("enrollment_hash does not belong to the enrollment");
  }
  auto record = std::move(decoded).value();
  const auto* held = enrollment(record.submitter_type, record.submitter_id);
  if (held == nullptr) {
    if (record.version != 1 || record.enrolled_at_utc != at) {
      return refuse("a new enrollment starts at version 1 with its own time");
    }
  } else if (held->status == EnrollmentStatus::revoked) {
    return refuse("a revoked enrollment is final");
  } else if (record.version != held->version + 1 ||
             record.enrolled_at_utc != held->enrolled_at_utc) {
    return refuse("an enrollment changes one version at a time");
  } else if (record.tenant_id != held->tenant_id) {
    return refuse("an enrollment never moves to another tenant");
  }
  if (auto keys = check_signing_keys(record); !keys) {
    return keys;
  }
  // Every check has passed. A service has no tenant and no sources.
  if (record.submitter_type == SubmitterType::collector) {
    ever_enrolled_[record.tenant_id].insert(record.source_ids.begin(), record.source_ids.end());
  }
  const auto id = std::pair(record.submitter_type, record.submitter_id);
  enrollments_.insert_or_assign(id, std::move(record));
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_new_key(Details details) {
  auto record = read_key(details);
  if (!record) {
    return VaultResult<void>::failure(record.error());
  }
  const auto& added = record.value();
  if (keys_.contains(added.key_id) || service_keys_.contains(added.key_id)) {
    return refuse("the key is already registered");
  }
  if (added.status != KeyStatus::active) {
    return refuse("a new key is active");
  }
  const bool own_key = added.owner_type == KeyOwnerType::vault;
  if (own_key != (added.purpose != KeyPurpose::batch_signing) ||
      (own_key && added.owner_id != vault_id_)) {
    return refuse("only the vault owns checkpoint, custody and export keys");
  }
  keys_.emplace(added.key_id, added);
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_key_status(Details details) {
  auto record = read_key(details);
  if (!record) {
    return VaultResult<void>::failure(record.error());
  }
  const auto held = keys_.find(record.value().key_id);
  if (held == keys_.end()) {
    return refuse("the key is not registered");
  }
  if (!is_key_successor(held->second, record.value())) {
    return refuse("only a key's status changes, and only from active to retired to revoked");
  }
  held->second = std::move(record).value();
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_policy(Details details, const UtcTime& at) {
  detail::StrictObject object(details, "policy_changed", kInvalid,
                              {"policy_kind", "scope", "policy_version", "policy_hash",
                               "previous_policy_hash", "effective_from_utc"});
  object.constant("policy_kind", kRetentionKind);
  const std::string scope = object.string("scope");
  PolicyVersion added;
  added.version = object.decimal("policy_version");
  added.hash = object.digest("policy_hash");
  added.effective_from_utc = object.time("effective_from_utc");
  const auto previous = object.nullable_digest("previous_policy_hash");
  if (scope != kVaultScope && !evidence::parse_id("tnt", scope)) {
    object.problem("scope is neither the vault nor a tenant");
  }
  if (!object.ok()) {
    return object.failure<void>();
  }
  const auto& held = policies(scope);
  const auto expected_version = held.empty() ? 1 : held.back().version + 1;
  const auto expected_previous =
      held.empty() ? std::optional<Sha256Digest>() : std::optional(held.back().hash);
  if (added.version != expected_version || previous != expected_previous) {
    return refuse("a policy version does not follow the one before it");
  }
  // Never backdated, neither before the event nor before the version it replaces.
  if (added.effective_from_utc < at ||
      (!held.empty() && added.effective_from_utc < held.back().effective_from_utc)) {
    return refuse("a policy is not effective before it is recorded");
  }
  policies_[scope].push_back(added);
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_recovery(Details details) {
  detail::StrictObject object(details, "recovery", kInvalid,
                              {"kind", "log_id", "moved_bytes_hash", "moved_bytes"});
  static_cast<void>(object.string("kind"));
  auto log_id = object.string("log_id");
  const auto hash = object.digest("moved_bytes_hash");
  if (object.decimal("moved_bytes") == 0) {
    object.problem("nothing was moved");
  }
  if (!object.ok()) {
    return object.failure<void>();
  }
  ++moved_ends_[{std::move(log_id), hash}];
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_unattributed_head(Details details) {
  detail::StrictObject object(details, "unattributed_rejections_head", kInvalid,
                              {"position", "entry_hash"});
  LogHead head;
  head.position = object.decimal("position");
  head.entry_hash = object.digest("entry_hash");
  if (!object.ok()) {
    return object.failure<void>();
  }
  if (unattributed_head_.has_value() && head.position < unattributed_head_->position) {
    return refuse("the log of unattributed rejections became shorter");
  }
  unattributed_head_ = head;
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_new_service_key(Details details) {
  auto record = read_service_key(details);
  if (!record) {
    return VaultResult<void>::failure(record.error());
  }
  const auto& added = record.value();
  if (keys_.contains(added.key_id) || service_keys_.contains(added.key_id)) {
    return refuse("the key is already registered");
  }
  if (added.revocation.has_value()) {
    return refuse("a new service key is not revoked");
  }
  service_keys_.emplace(added.key_id, added);
  return VaultResult<void>::success();
}

VaultResult<void> RegistryState::apply_service_key_change(Details details) {
  auto record = read_service_key(details);
  if (!record) {
    return VaultResult<void>::failure(record.error());
  }
  const auto held = service_keys_.find(record.value().key_id);
  if (held == service_keys_.end()) {
    return refuse("the service key is not registered");
  }
  if (!is_service_key_successor(held->second, record.value())) {
    return refuse("a service key is revoked or ends earlier, and nothing else changes");
  }
  held->second = std::move(record).value();
  return VaultResult<void>::success();
}

const EnrollmentRecord* RegistryState::enrollment(SubmitterType type, std::string_view id) const {
  const auto found = enrollments_.find(std::pair(type, std::string(id)));
  return found == enrollments_.end() ? nullptr : &found->second;
}

std::vector<const EnrollmentRecord*> RegistryState::enrollments() const {
  std::vector<const EnrollmentRecord*> records;
  records.reserve(enrollments_.size());
  for (const auto& [id, record] : enrollments_) {
    records.push_back(&record);
  }
  return records;
}

const KeyRecord* RegistryState::key(std::string_view key_id) const {
  const auto found = keys_.find(key_id);
  return found == keys_.end() ? nullptr : &found->second;
}

const ServiceKeyRecord* RegistryState::service_key(std::string_view key_id) const {
  const auto found = service_keys_.find(key_id);
  return found == service_keys_.end() ? nullptr : &found->second;
}

const std::vector<PolicyVersion>& RegistryState::policies(std::string_view scope) const {
  static const std::vector<PolicyVersion> kNone;
  const auto found = policies_.find(scope);
  return found == policies_.end() ? kNone : found->second;
}

const PolicyVersion* RegistryState::policy_at(std::string_view scope, const UtcTime& time) const {
  const PolicyVersion* in_force = nullptr;
  for (const auto& version : policies(scope)) {
    if (in_force == nullptr || version.effective_from_utc <= time) {
      in_force = &version;
    }
  }
  return in_force;
}

bool RegistryState::ever_enrolled(std::string_view tenant_id, std::string_view source_id) const {
  const auto of_tenant = ever_enrolled_.find(tenant_id);
  return of_tenant != ever_enrolled_.end() && of_tenant->second.contains(source_id);
}

std::vector<std::string> RegistryState::tenants() const {
  std::vector<std::string> result;
  for (const auto& [id, record] : enrollments_) {
    if (!record.tenant_id.empty()) {
      result.push_back(record.tenant_id);
    }
  }
  std::ranges::sort(result);
  const auto repeated = std::ranges::unique(result);
  result.erase(repeated.begin(), repeated.end());
  return result;
}

// ---- Events ---------------------------------------------------------------------------------

RegistryEvent vault_created_event(const Sha256Digest& configuration_hash) {
  return {.type = std::string(kCreated),
          .details = JsonValue::object({{"vault_format", kVaultFormat},
                                        {"data_class", kDataClass},
                                        {"configuration_hash", configuration_hash.to_string()}})};
}

RegistryEvent key_registered_event(const KeyRecord& record) {
  return {.type = std::string(kKeyRegistered),
          .details = JsonValue::object({{"key_record", evidence::key_record_to_json(record)}})};
}

RegistryEvent key_status_changed_event(const KeyRecord& record) {
  return {.type = std::string(kKeyStatusChanged),
          .details = JsonValue::object({{"key_record", evidence::key_record_to_json(record)}})};
}

RegistryEvent service_key_registered_event(const ServiceKeyRecord& record) {
  return {.type = std::string(kServiceKeyRegistered),
          .details = JsonValue::object({{"service_key_record", service_key_to_json(record)}})};
}

RegistryEvent service_key_changed_event(const ServiceKeyRecord& record) {
  return {.type = std::string(kServiceKeyChanged),
          .details = JsonValue::object({{"service_key_record", service_key_to_json(record)}})};
}

VaultResult<RegistryEvent> enrollment_changed_event(const EnrollmentRecord& record) {
  auto document = enrollment_to_json(record);
  const auto hash = document_hash(document);
  if (!hash) {
    return VaultResult<RegistryEvent>::failure(hash.error());
  }
  return VaultResult<RegistryEvent>::success(
      {.type = std::string(kEnrollmentChanged),
       .details = JsonValue::object(
           {{"enrollment_hash", hash.value().to_string()}, {"enrollment", std::move(document)}})});
}

RegistryEvent policy_changed_event(std::string_view scope, const PolicyVersion& version,
                                   const std::optional<Sha256Digest>& previous) {
  return {.type = std::string(kPolicyChanged),
          .details = JsonValue::object(
              {{"policy_kind", kRetentionKind},
               {"scope", scope},
               {"policy_version", evidence::to_decimal(version.version)},
               {"policy_hash", version.hash.to_string()},
               {"previous_policy_hash",
                previous.has_value() ? JsonValue(previous->to_string()) : JsonValue(nullptr)},
               {"effective_from_utc", evidence::format_utc(version.effective_from_utc)}})};
}

RegistryEvent unattributed_head_event(const LogHead& head) {
  return {.type = std::string(kUnattributedHead),
          .details = JsonValue::object({{"position", evidence::to_decimal(head.position)},
                                        {"entry_hash", head.entry_hash.to_string()}})};
}

RegistryEvent recovery_event(std::string_view kind, std::string_view log_id,
                             const Sha256Digest& moved_hash, std::uint64_t moved_bytes) {
  return {.type = std::string(kRecovery),
          .details = JsonValue::object({{"kind", kind},
                                        {"log_id", log_id},
                                        {"moved_bytes_hash", moved_hash.to_string()},
                                        {"moved_bytes", evidence::to_decimal(moved_bytes)}})};
}

// ---- The log on disk ------------------------------------------------------------------------

VaultResult<std::unique_ptr<Registry>> Registry::open(VaultFileSystem& files, Options options) {
  using Opened = VaultResult<std::unique_ptr<Registry>>;
  auto log_options = Registry::log_options(options);
  if (!log_options) {
    return Opened::failure(log_options.error());
  }
  std::unique_ptr<Registry> registry(new Registry(files, std::move(options)));
  const auto lock = registry->lock();
  if (!lock) {
    return Opened::failure(lock.error());
  }
  auto log = SegmentedLog::open(files, std::move(log_options).value(),
                                [&](const StoredEntry& stored) { return registry->apply(stored); });
  if (!log) {
    return Opened::failure(std::move(log).error());
  }
  registry->log_ = std::move(log).value();
  return Opened::success(std::move(registry));
}

VaultResult<LogOptions> Registry::log_options(const Options& options) {
  const auto id = evidence::ledger::log_id(LogKind::registry, options.vault_id, std::nullopt);
  if (!id) {
    return VaultResult<LogOptions>::failure(
        vault_error(VaultErrorCode::invalid_argument, "vault_id", id.error()));
  }
  LogOptions log_options;
  log_options.kind = LogKind::registry;
  log_options.log_id = id.value();
  log_options.directory = options.directory;
  log_options.file_prefix = "registry-";
  log_options.segment_bytes = options.segment_bytes;
  log_options.key = options.key;
  return VaultResult<LogOptions>::success(std::move(log_options));
}

VaultResult<void> Registry::apply(const StoredEntry& stored) {
  auto applied = state_.apply(stored.entry.body);
  if (!applied) {
    return refuse("event " + std::to_string(stored.entry.position) + ": " + applied.error().detail);
  }
  note_collector(stored);
  return applied;
}

void Registry::note_collector(const StoredEntry& stored) {
  const auto member = [](const JsonValue* object, std::string_view name) {
    return object == nullptr ? nullptr : object->find(name);
  };
  const auto* details = stored.entry.body.find("details");
  const auto* enrollment = member(details, "enrollment");
  const auto* owner = member(member(details, "key_record"), "owner");
  const auto* type =
      enrollment != nullptr ? member(enrollment, "submitter_type") : member(owner, "type");
  const auto* id = enrollment != nullptr ? member(enrollment, "submitter_id") : member(owner, "id");
  if (type != nullptr && *type == JsonValue("collector") && id != nullptr &&
      id->if_string() != nullptr) {
    collector_events_.push_back({.position = stored.entry.position,
                                 .collector_id = *id->if_string(),
                                 .location = stored.location});
  }
}

VaultResult<std::unique_ptr<FileLock>> Registry::lock() const {
  return files_->lock(options_.lock_file, options_.lock_timeout, "registry");
}

VaultResult<void> Registry::refresh() {
  // Without the lock, half of another process's event could look like a damaged end.
  const auto held = lock();
  return held ? read_new_events() : VaultResult<void>::failure(held.error());
}

VaultResult<void> Registry::read_new_events() {
  if (auto read = log_->refresh([this](const StoredEntry& stored) { return apply(stored); });
      !read) {
    return read;
  }
  if (log_->tail_damage().has_value()) {
    return vault_fail<void>(VaultErrorCode::log_tail_damaged, log_->options().log_id);
  }
  // What follows rests on these events, and their writer may have died before its flush.
  return log_->sync();
}

VaultResult<StoredEntry> Registry::append(const EventBuilder& build, const Actor& actor,
                                          const Justification& justification, const UtcTime& now) {
  using Appended = VaultResult<StoredEntry>;
  const auto held = lock();
  if (!held) {
    return Appended::failure(held.error());
  }
  if (auto current = read_new_events(); !current) {
    return Appended::failure(current.error());
  }
  auto event = build(state_);
  if (!event) {
    return Appended::failure(event.error());
  }
  auto body = JsonValue::object({{"event_type", event.value().type},
                                 {"recorded_at_utc", evidence::format_utc(now)},
                                 {"actor", actor_to_json(actor)},
                                 {"reason", text_or_null(justification.reason)},
                                 {"change_ref", text_or_null(justification.change_ref)},
                                 {"details", std::move(event).value().details}});
  // The rules are applied to a copy first: what they refuse is never written, and the state in use
  // follows only what is durable.
  RegistryState next = state_;
  if (auto applied = next.apply(body); !applied) {
    return Appended::failure(applied.error());
  }
  std::vector<JsonValue> bodies;
  bodies.push_back(std::move(body));
  auto stored = log_->append(std::move(bodies));
  if (!stored) {
    return Appended::failure(stored.error());
  }
  if (auto synced = log_->sync(); !synced) {
    return Appended::failure(synced.error());
  }
  state_ = std::move(next);
  note_collector(stored.value().front());
  return Appended::success(std::move(stored).value().front());
}

}  // namespace agentforge::forensics
