#include <algorithm>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/ids.hpp"
#include "agentforge/forensics/vault.hpp"

namespace agentforge::forensics {
namespace {

using evidence::KeyRecord;

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

[[nodiscard]] VaultResult<void> require_reason(const Justification& justification) {
  return is_valid_reason(justification.reason)
             ? VaultResult<void>::success()
             : vault_fail<void>(VaultErrorCode::invalid_argument, "a reason is required");
}

// Creates what is missing of a tenant's directories. Every parent is flushed even when nothing was
// missing: an earlier call may have been interrupted before its flush.
[[nodiscard]] VaultResult<void> create_tenant_area(VaultFileSystem& files,
                                                   const VaultLayout& layout,
                                                   const TenantLayout& tenant) {
  const std::string objects = tenant.directory + "/objects";
  const std::vector<std::pair<std::string, std::string>> directories{
      {layout.tenants(), tenant.directory},
      {tenant.directory, tenant.ledger},
      {tenant.directory, tenant.custody},
      {tenant.directory, tenant.rejections},
      {tenant.directory, objects},
      {objects, tenant.acquired},
      {tenant.acquired, tenant.acquired + "/tmp"},
      {objects, tenant.derived},
      {tenant.derived, tenant.derived + "/tmp"},
      {tenant.directory, tenant.quarantine},
      {tenant.quarantine, tenant.quarantine + "/tmp"},
      {tenant.directory, tenant.recovery}};
  for (const auto& [parent, directory] : directories) {
    const auto status = files.status(directory);
    if (!status) {
      return pass_on<void>(status.error());
    }
    if (!status.value().exists) {
      if (auto created = files.create_directory(directory); !created) {
        return created;
      }
    } else if (auto safe = check_private_directory(files, directory); !safe) {
      return safe;
    }
    if (auto synced = files.sync_directory(parent); !synced) {
      return synced;
    }
  }
  return VaultResult<void>::success();
}

/// The custody record of one registry event.
struct RegistryChange {
  std::uint64_t position = 0;
  CustodyEntry entry;
};

// Recovery in another process may have written a record in the meantime. One is enough.
[[nodiscard]] VaultResult<void> record_custody(Vault& vault, std::string_view tenant_id,
                                               std::vector<RegistryChange> changes) {
  const auto lock = vault.lock_tenant(tenant_id);
  if (!lock) {
    return pass_on<void>(lock.error());
  }
  auto custody = vault.open_custody(tenant_id);
  if (!custody) {
    return pass_on<void>(custody.error());
  }
  std::vector<CustodyEntry> entries;
  for (auto& change : changes) {
    if (!custody.value()->state().registry_positions().contains(change.position)) {
      entries.push_back(std::move(change.entry));
    }
  }
  const auto appended = custody.value()->append(entries);
  return appended ? VaultResult<void>::success() : pass_on<void>(appended.error());
}

// Registers the keys the vault does not know yet. A key it knows must belong to this collector.
[[nodiscard]] VaultResult<std::vector<std::string>> register_keys(
    Vault& vault, const CollectorEnrollment& request, const Actor& actor,
    const Justification& justification, std::vector<RegistryChange>& custody) {
  using Registered = std::vector<std::string>;
  const auto now = vault.sources().clock->now_utc();
  Registered key_ids;
  for (const auto& key : request.signing_keys) {
    const auto record = evidence::make_key_record(
        key, evidence::KeyPurpose::batch_signing, evidence::KeyOwnerType::collector,
        request.collector_id, now, std::nullopt, request.test_keys);
    if (!record) {
      return VaultResult<Registered>::failure(
          vault_error(VaultErrorCode::invalid_argument, "signing key", record.error()));
    }
    key_ids.push_back(record.value().key_id);
    if (vault.registry().state().key(record.value().key_id) != nullptr) {
      continue;  // Whose it is, the enrollment event checks.
    }
    const auto stored = vault.registry().append(
        [&record](const RegistryState&) {
          return VaultResult<RegistryEvent>::success(key_registered_event(record.value()));
        },
        actor, justification, now);
    if (!stored) {
      return pass_on<Registered>(stored.error());
    }
    const auto position = stored.value().entry.position;
    custody.push_back(
        {.position = position,
         .entry = key_change_entry(actor, justification.reason, position, record.value().key_id)});
  }
  std::ranges::sort(key_ids);
  if (std::ranges::adjacent_find(key_ids) != key_ids.end()) {
    return vault_fail<Registered>(VaultErrorCode::invalid_argument, "a signing key is repeated");
  }
  return VaultResult<Registered>::success(std::move(key_ids));
}

// The first retention policy of a tenant: keep everything. It is recorded with the enrollment, so
// a batch can never arrive before a policy names what happens to it.
[[nodiscard]] VaultResult<void> ensure_tenant_policy(Vault& vault, const std::string& tenant_id,
                                                     const Actor& actor) {
  if (!vault.registry().state().policies(tenant_id).empty()) {
    return VaultResult<void>::success();
  }
  const auto set = vault.set_policy(
      default_tenant_policy(tenant_id), actor,
      Justification{.reason = "first policy of the tenant: keep", .change_ref = "ADR-0040"});
  return set ? VaultResult<void>::success() : pass_on<void>(set.error());
}

[[nodiscard]] VaultResult<EnrollmentRecord> append_enrollment(
    Vault& vault, const Actor& actor, const Justification& justification,
    const std::function<VaultResult<EnrollmentRecord>(const RegistryState&,
                                                      const evidence::UtcTime&)>& next,
    std::vector<RegistryChange> custody) {
  using Changed = VaultResult<EnrollmentRecord>;
  const auto now = vault.sources().clock->now_utc();
  EnrollmentRecord record;
  const auto stored = vault.registry().append(
      [&](const RegistryState& state) -> VaultResult<RegistryEvent> {
        auto built = next(state, now);
        if (!built) {
          return pass_on<RegistryEvent>(built.error());
        }
        record = std::move(built).value();
        return enrollment_changed_event(record);
      },
      actor, justification, now);
  if (!stored) {
    return pass_on<EnrollmentRecord>(stored.error());
  }
  if (record.tenant_id.empty()) {
    return Changed::success(std::move(record));  // A service has no tenant and no custody ledger.
  }
  const auto position = stored.value().entry.position;
  custody.push_back({.position = position,
                     .entry = enrollment_change_entry(actor, justification.reason, position)});
  if (auto recorded = record_custody(vault, record.tenant_id, std::move(custody)); !recorded) {
    return pass_on<EnrollmentRecord>(recorded.error());
  }
  return Changed::success(std::move(record));
}

}  // namespace

VaultResult<EnrollmentRecord> enroll_collector(Vault& vault, const CollectorEnrollment& request,
                                               const Actor& actor,
                                               const Justification& justification) {
  if (auto stated = require_reason(justification); !stated) {
    return pass_on<EnrollmentRecord>(stated.error());
  }
  if (request.test_keys && !vault.config().allow_test_keys) {
    return vault_fail<EnrollmentRecord>(VaultErrorCode::invalid_argument,
                                        "this vault does not accept test keys");
  }
  const auto tenant = vault.layout().tenant(request.tenant_id);
  if (!tenant) {
    return pass_on<EnrollmentRecord>(tenant.error());
  }
  if (!is_identifier(request.collector_id)) {
    return vault_fail<EnrollmentRecord>(VaultErrorCode::invalid_argument, "collector_id");
  }
  if (auto current = vault.registry().refresh(); !current) {
    return pass_on<EnrollmentRecord>(current.error());
  }
  // Refused before anything is written: a collector never moves to another tenant.
  const auto* held =
      vault.registry().state().enrollment(SubmitterType::collector, request.collector_id);
  if (held != nullptr &&
      (held->tenant_id != request.tenant_id || held->status == EnrollmentStatus::revoked)) {
    return vault_fail<EnrollmentRecord>(VaultErrorCode::already_registered,
                                        "the collector is revoked or belongs to another tenant");
  }
  if (auto created = create_tenant_area(vault.files(), vault.layout(), tenant.value()); !created) {
    return pass_on<EnrollmentRecord>(created.error());
  }
  if (auto policy = ensure_tenant_policy(vault, request.tenant_id, actor); !policy) {
    return pass_on<EnrollmentRecord>(policy.error());
  }
  std::vector<RegistryChange> custody;
  const auto key_ids = register_keys(vault, request, actor, justification, custody);
  if (!key_ids) {
    return pass_on<EnrollmentRecord>(key_ids.error());
  }
  return append_enrollment(
      vault, actor, justification,
      [&](const RegistryState& state, const evidence::UtcTime& now) {
        const auto* previous = state.enrollment(SubmitterType::collector, request.collector_id);
        EnrollmentRecord record;
        record.submitter_type = SubmitterType::collector;
        record.submitter_id = request.collector_id;
        record.version = previous == nullptr ? 1 : previous->version + 1;
        record.tenant_id = request.tenant_id;
        record.status = previous == nullptr ? EnrollmentStatus::active : previous->status;
        record.certificate_spki_sha256 = request.certificate_spki_sha256;
        record.signing_key_ids = key_ids.value();
        record.source_ids = request.source_ids;
        std::ranges::sort(record.source_ids);
        record.enrolled_at_utc = previous == nullptr ? now : previous->enrolled_at_utc;
        return VaultResult<EnrollmentRecord>::success(std::move(record));
      },
      std::move(custody));
}

VaultResult<EnrollmentRecord> enroll_service(Vault& vault, const ServiceEnrollment& request,
                                             const Actor& actor,
                                             const Justification& justification) {
  using Changed = VaultResult<EnrollmentRecord>;
  if (auto stated = require_reason(justification); !stated) {
    return pass_on<EnrollmentRecord>(stated.error());
  }
  if (request.test_keys && !vault.config().allow_test_keys) {
    return vault_fail<EnrollmentRecord>(VaultErrorCode::invalid_argument,
                                        "this vault does not accept test keys");
  }
  if (request.signing_keys.empty()) {
    return vault_fail<EnrollmentRecord>(VaultErrorCode::invalid_argument,
                                        "a service needs a signing key");
  }
  if (auto current = vault.registry().refresh(); !current) {
    return pass_on<EnrollmentRecord>(current.error());
  }
  const auto* held =
      vault.registry().state().enrollment(SubmitterType::service, request.service_id);
  if (held != nullptr && held->status == EnrollmentStatus::revoked) {
    return vault_fail<EnrollmentRecord>(VaultErrorCode::already_registered,
                                        "the service is revoked");
  }
  const auto now = vault.sources().clock->now_utc();
  std::vector<ServiceKeyRecord> keys;
  std::vector<std::string> key_ids;
  for (const auto& key : request.signing_keys) {
    auto record =
        make_service_key(key, request.service_id, now, request.valid_until_utc, request.test_keys);
    if (!record) {
      return pass_on<EnrollmentRecord>(record.error());
    }
    key_ids.push_back(record.value().key_id);
    keys.push_back(std::move(record).value());
  }
  std::ranges::sort(key_ids);
  if (std::ranges::adjacent_find(key_ids) != key_ids.end()) {
    return vault_fail<EnrollmentRecord>(VaultErrorCode::invalid_argument,
                                        "a signing key is repeated");
  }
  // Every argument is checked. What is written from here on stays.
  for (const auto& key : keys) {
    if (vault.registry().state().service_key(key.key_id) != nullptr) {
      continue;  // Whose it is, the enrollment event checks.
    }
    const auto stored = vault.registry().append(
        [&key](const RegistryState&) {
          return VaultResult<RegistryEvent>::success(service_key_registered_event(key));
        },
        actor, justification, now);
    if (!stored) {
      return pass_on<EnrollmentRecord>(stored.error());
    }
  }
  return append_enrollment(
      vault, actor, justification,
      [&](const RegistryState& state, const evidence::UtcTime& at) {
        const auto* previous = state.enrollment(SubmitterType::service, request.service_id);
        EnrollmentRecord record;
        record.submitter_type = SubmitterType::service;
        record.submitter_id = request.service_id;
        record.version = previous == nullptr ? 1 : previous->version + 1;
        record.status = previous == nullptr ? EnrollmentStatus::active : previous->status;
        record.signing_key_ids = key_ids;
        record.enrolled_at_utc = previous == nullptr ? at : previous->enrolled_at_utc;
        return Changed::success(std::move(record));
      },
      {});
}

VaultResult<ServiceKeyRecord> revoke_service_key(Vault& vault, const std::string& key_id,
                                                 const std::string& reason_code, const Actor& actor,
                                                 const Justification& justification) {
  if (auto stated = require_reason(justification); !stated) {
    return pass_on<ServiceKeyRecord>(stated.error());
  }
  const auto now = vault.sources().clock->now_utc();
  ServiceKeyRecord revoked;
  const auto stored = vault.registry().append(
      [&](const RegistryState& state) -> VaultResult<RegistryEvent> {
        const auto* held = state.service_key(key_id);
        if (held == nullptr) {
          return vault_fail<RegistryEvent>(VaultErrorCode::not_registered, "no such service key");
        }
        if (held->revocation.has_value()) {
          return vault_fail<RegistryEvent>(VaultErrorCode::already_registered,
                                           "the service key is revoked");
        }
        revoked = *held;
        revoked.revocation = ServiceKeyRevocation{.revoked_at_utc = now, .reason = reason_code};
        // The contract decides whether this is a code, before anything is written.
        if (auto valid = decode_service_key(service_key_to_json(revoked)); !valid) {
          return vault_fail<RegistryEvent>(VaultErrorCode::invalid_argument, "reason code");
        }
        return VaultResult<RegistryEvent>::success(service_key_changed_event(revoked));
      },
      actor, justification, now);
  return stored ? VaultResult<ServiceKeyRecord>::success(std::move(revoked))
                : pass_on<ServiceKeyRecord>(stored.error());
}

VaultResult<EnrollmentRecord> set_enrollment_status(Vault& vault, SubmitterType type,
                                                    std::string_view submitter_id,
                                                    EnrollmentStatus status, const Actor& actor,
                                                    const Justification& justification) {
  if (auto stated = require_reason(justification); !stated) {
    return pass_on<EnrollmentRecord>(stated.error());
  }
  return append_enrollment(
      vault, actor, justification,
      [&](const RegistryState& state, const evidence::UtcTime&) {
        const auto* held = state.enrollment(type, submitter_id);
        if (held == nullptr) {
          return vault_fail<EnrollmentRecord>(VaultErrorCode::not_registered, "no such enrollment");
        }
        if (held->status == status) {
          return vault_fail<EnrollmentRecord>(VaultErrorCode::invalid_argument,
                                              "the enrollment already has this status");
        }
        EnrollmentRecord record = *held;
        ++record.version;
        record.status = status;
        return VaultResult<EnrollmentRecord>::success(std::move(record));
      },
      {});
}

VaultResult<KeyRecord> change_key(Vault& vault, const KeyChange& change, const Actor& actor,
                                  const Justification& justification) {
  if (auto stated = require_reason(justification); !stated) {
    return pass_on<KeyRecord>(stated.error());
  }
  if (change.retire_with_grace_seconds.has_value() != change.revoke_reason.empty()) {
    return vault_fail<KeyRecord>(VaultErrorCode::invalid_argument, "either retire or revoke");
  }
  const auto now = vault.sources().clock->now_utc();
  std::optional<KeyRecord> changed;
  std::string tenant_id;
  const auto stored = vault.registry().append(
      [&](const RegistryState& state) -> VaultResult<RegistryEvent> {
        const auto* held = state.key(change.key_id);
        if (held == nullptr || held->owner_type != evidence::KeyOwnerType::collector) {
          return vault_fail<RegistryEvent>(VaultErrorCode::not_registered, "no such collector key");
        }
        auto next =
            change.retire_with_grace_seconds.has_value()
                ? evidence::retire_key(*held, now, *change.retire_with_grace_seconds)
                : evidence::revoke_key(*held, now, change.revoke_effective_from.value_or(now),
                                       change.revoke_reason);
        if (!next) {
          return VaultResult<RegistryEvent>::failure(
              vault_error(VaultErrorCode::invalid_argument, "key change", next.error()));
        }
        changed = std::move(next).value();
        const auto* owner = state.enrollment(SubmitterType::collector, held->owner_id);
        tenant_id = owner == nullptr ? "" : owner->tenant_id;
        return VaultResult<RegistryEvent>::success(key_status_changed_event(*changed));
      },
      actor, justification, now);
  if (!stored) {
    return pass_on<KeyRecord>(stored.error());
  }
  if (!changed.has_value()) {
    return vault_fail<KeyRecord>(VaultErrorCode::internal_error, "key change");
  }
  if (!tenant_id.empty()) {
    const auto position = stored.value().entry.position;
    std::vector<RegistryChange> custody{
        {.position = position,
         .entry = key_change_entry(actor, justification.reason, position, change.key_id)}};
    if (auto recorded = record_custody(vault, tenant_id, std::move(custody)); !recorded) {
      return pass_on<KeyRecord>(recorded.error());
    }
  }
  return VaultResult<KeyRecord>::success(std::move(*changed));
}

}  // namespace agentforge::forensics
