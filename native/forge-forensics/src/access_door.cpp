#include "agentforge/forensics/access_door.hpp"

#include <algorithm>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/unattributed.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using access::AccessErrorCode;
using access::AccessRefusal;
using evidence::JsonValue;

/// A refusal stands whether or not it could be written down: nothing was released. Says whether it
/// was.
[[nodiscard]] bool record_without_tenant(Vault& vault, const AccessRefusal& refused,
                                         Refusal entry) {
  entry.channel = kAccessChannel;
  entry.reason = to_string(refused.code);
  entry.detail = refused.detail;
  const auto lock = vault.lock_unattributed();
  if (!lock) {
    return false;
  }
  const auto log = open_unattributed(vault);
  if (!log) {
    return false;
  }
  // Without a position it was only counted, in a log object that ends here: the log is full.
  const auto recorded = log.value()->record(entry, vault.sources().clock->now_utc());
  return recorded && recorded.value().has_value();
}

}  // namespace

VaultResult<access::ServiceKeyRegistry> trusted_service_keys(const RegistryState& registry) {
  access::ServiceKeyRegistry trusted;
  for (const auto& [key_id, key] : registry.service_keys()) {
    const auto* service = registry.enrollment(SubmitterType::service, key.service_id);
    if (service == nullptr || service->status != EnrollmentStatus::active ||
        !std::ranges::binary_search(service->signing_key_ids, key_id)) {
      continue;
    }
    std::optional<evidence::UtcTime> revoked_at;
    if (key.revocation.has_value()) {
      revoked_at = key.revocation->revoked_at_utc;
    }
    if (const auto added = trusted.add({.service_id = key.service_id,
                                        .public_key = key.public_key,
                                        .valid_from_utc = key.valid_from_utc,
                                        .valid_until_utc = key.valid_until_utc,
                                        .revoked_at_utc = revoked_at,
                                        .test_only = key.test_only});
        !added) {
      return VaultResult<access::ServiceKeyRegistry>::failure(
          vault_error(VaultErrorCode::registry_invalid, "service key", added.error()));
    }
  }
  return VaultResult<access::ServiceKeyRegistry>::success(std::move(trusted));
}

ReceivedRequest receive_request(Vault& vault, std::string_view document,
                                std::optional<evidence::UtcTime> received_at_utc,
                                access::NonceWindow* used) {
  const auto received_at = received_at_utc.value_or(vault.sources().clock->now_utc());
  const auto keys = trusted_service_keys(vault.registry().state());
  if (!keys) {
    return {.refusal = refusal_of(keys.error())};
  }
  const access::AccessRequestPolicy policy{.vault_id = vault.config().vault_id,
                                           .allow_test_keys = vault.config().allow_test_keys};
  const auto verified = access::verify_access_request(document, keys.value(), policy, received_at);
  if (!verified) {
    Refusal entry;
    if (const auto hash = object_hash(evidence::as_bytes(document)); hash) {
      entry.received_hash = hash.value();
    }
    entry.received_bytes = document.size();
    const bool recorded = record_without_tenant(vault, verified.error(), std::move(entry));
    return {.refusal = verified.error(), .recorded = recorded};
  }
  auto call = attested_call(verified.value(), document);
  if (!call) {
    return {.refusal = refusal_of(call.error())};
  }
  call.value().context.received_at_utc = received_at;
  std::optional<AccessRefusal> used_before;
  if (used != nullptr) {
    used_before = used->admit(verified.value().request, received_at);
  }
  bool recorded = false;
  if (used_before.has_value()) {
    Refusal entry;
    entry.submitter_id = verified.value().request.service_id;
    entry.received_hash = call.value().context.received_hash;
    entry.received_bytes = call.value().context.received_bytes;
    recorded = record_without_tenant(vault, *used_before, std::move(entry));
  }
  return {.refusal = std::move(used_before),
          .recorded = recorded,
          .call = std::move(call).value(),
          .tenant_id = verified.value().request.tenant_id};
}

RefusalWithoutTenant refuse_unknown_tenant(Vault& vault, const AccessContext& context) {
  AccessRefusal refused{.code = AccessErrorCode::case_not_registered,
                        .detail = "the vault has no such tenant",
                        .registered_scope_version = std::nullopt};
  Refusal entry;
  if (const auto& caller = context.caller; caller.has_value()) {
    entry.submitter_id = caller->service_id;
  }
  entry.received_hash = context.received_hash;
  entry.received_bytes = context.received_bytes;
  const bool recorded = record_without_tenant(vault, refused, std::move(entry));
  return {.refusal = std::move(refused), .recorded = recorded};
}

bool record_turned_away(Vault& vault, const AccessRefusal& refusal) {
  return record_without_tenant(vault, refusal, Refusal{});
}

VaultResult<std::string> encode_unauthenticated(const AccessRefusal& refusal) {
  auto response = access_response({}, {.refusal = refusal});
  for (const std::string_view name : {"access_id", "attempt", "operation"}) {
    response.set(name, JsonValue(nullptr));
  }
  auto text = evidence::canonicalize(response);
  if (!text) {
    return VaultResult<std::string>::failure(
        vault_error(VaultErrorCode::internal_error, "response", text.error()));
  }
  text.value() += '\n';
  return VaultResult<std::string>::success(std::move(text).value());
}

}  // namespace agentforge::forensics
