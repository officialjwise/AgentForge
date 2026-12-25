#include "agentforge/forensics/retention_policy.hpp"

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/forensics/layout.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

constexpr std::uint32_t kDefaultWarningPercent = 70;
constexpr std::uint32_t kDefaultCriticalPercent = 90;
constexpr std::string_view kKeep = "keep";
constexpr std::string_view kRetainFor = "retain_for";
constexpr std::string_view kIngestTime = "ingest_time";

[[nodiscard]] JsonValue nullable(const std::optional<std::uint64_t>& value) {
  return value.has_value() ? JsonValue(evidence::to_decimal(*value)) : JsonValue(nullptr);
}

// "0.07" and "0.70": always two decimals, so that one value has one spelling.
[[nodiscard]] JsonValue fraction(const std::optional<std::uint32_t>& percent) {
  if (!percent.has_value()) {
    return {nullptr};
  }
  std::string text = *percent < 10 ? "0.0" : "0.";
  text += std::to_string(*percent);
  return {std::move(text)};
}

[[nodiscard]] std::optional<std::uint64_t> read_bytes(detail::StrictObject& object,
                                                      std::string_view name) {
  const auto value = object.nullable_decimal(name);
  if (value.has_value() && *value == 0) {
    object.problem(std::string(name) + " is zero");
  }
  return value;
}

[[nodiscard]] std::optional<std::uint32_t> read_fraction(detail::StrictObject& object,
                                                         std::string_view name) {
  const auto text = object.nullable_string(name);
  if (!text.has_value()) {
    return std::nullopt;
  }
  if (text->size() == 4 && text->starts_with("0.")) {
    const char tens = (*text)[2];
    const char ones = (*text)[3];
    if (tens >= '0' && tens <= '9' && ones >= '0' && ones <= '9' && (tens != '0' || ones != '0')) {
      return static_cast<std::uint32_t>(((tens - '0') * 10) + (ones - '0'));
    }
  }
  object.problem(std::string(name) + " is not a fraction with two decimals");
  return std::nullopt;
}

void read_evidence(detail::StrictObject& object, RetentionPolicy& policy) {
  const auto& member = object.member("evidence");
  if (policy.for_vault()) {
    if (!member.is_null()) {
      object.problem("evidence belongs to a tenant document");
    }
    return;
  }
  detail::StrictObject evidence(member, "evidence", VaultErrorCode::registry_invalid,
                                {"mode", "retain_for_seconds", "basis"});
  const std::string mode = evidence.string("mode");
  policy.retain_for_seconds = evidence.nullable_decimal("retain_for_seconds");
  evidence.constant("basis", kIngestTime);
  if (mode == kRetainFor) {
    if (policy.retain_for_seconds.value_or(0) == 0) {
      evidence.problem("retain_for needs a period");
    }
  } else if (mode != kKeep) {
    evidence.problem("mode is unknown");
  } else if (policy.retain_for_seconds.has_value()) {
    evidence.problem("keep has no period");
  }
  if (!evidence.ok()) {
    object.problem(evidence.error().detail);
  }
}

void read_disposition(detail::StrictObject& object, const RetentionPolicy& policy) {
  const auto& member = object.member("disposition");
  if (!policy.for_vault()) {
    if (!member.is_null()) {
      object.problem("disposition belongs to a vault document");
    }
    return;
  }
  detail::StrictObject disposition(member, "disposition", VaultErrorCode::registry_invalid,
                                   {"approval_required", "data_class"});
  if (!disposition.boolean("approval_required")) {
    disposition.problem("approval_required cannot be switched off");
  }
  disposition.constant("data_class", kDataClass);
  if (!disposition.ok()) {
    object.problem(disposition.error().detail);
  }
}

void read_quota(detail::StrictObject& object, RetentionPolicy& policy) {
  detail::StrictObject quota(
      object.member("quota"), "quota", VaultErrorCode::registry_invalid,
      {"vault_bytes", "tenant_bytes", "quarantine_bytes", "rejection_log_bytes"});
  policy.vault_bytes = read_bytes(quota, "vault_bytes");
  policy.tenant_bytes = read_bytes(quota, "tenant_bytes");
  policy.quarantine_bytes = read_bytes(quota, "quarantine_bytes");
  policy.rejection_log_bytes = read_bytes(quota, "rejection_log_bytes");
  if (policy.for_vault()) {
    if (!policy.vault_bytes.has_value() || policy.tenant_bytes.has_value() ||
        policy.quarantine_bytes.has_value()) {
      quota.problem("a vault document sets vault_bytes and no tenant quota");
    }
  } else if (policy.vault_bytes.has_value() || !policy.quarantine_bytes.has_value()) {
    quota.problem("a tenant document sets quarantine_bytes and not vault_bytes");
  }
  if (!policy.rejection_log_bytes.has_value()) {
    quota.problem("rejection_log_bytes is missing");
  }
  if (!quota.ok()) {
    object.problem(quota.error().detail);
  }
}

void read_capacity(detail::StrictObject& object, RetentionPolicy& policy) {
  detail::StrictObject capacity(object.member("capacity"), "capacity",
                                VaultErrorCode::registry_invalid,
                                {"warning_fraction", "critical_fraction"});
  policy.warning_percent = read_fraction(capacity, "warning_fraction");
  policy.critical_percent = read_fraction(capacity, "critical_fraction");
  if (policy.for_vault() &&
      (!policy.warning_percent.has_value() || !policy.critical_percent.has_value())) {
    capacity.problem("a vault document sets both thresholds");
  }
  if (policy.warning_percent.has_value() && policy.critical_percent.has_value() &&
      *policy.warning_percent >= *policy.critical_percent) {
    capacity.problem("the warning threshold is not below the critical one");
  }
  if (!capacity.ok()) {
    object.problem(capacity.error().detail);
  }
}

}  // namespace

RetentionPolicy default_vault_policy() {
  RetentionPolicy policy;
  policy.scope = kVaultScope;
  policy.vault_bytes = kDefaultVaultBytes;
  policy.rejection_log_bytes = kDefaultRejectionLogBytes;
  policy.warning_percent = kDefaultWarningPercent;
  policy.critical_percent = kDefaultCriticalPercent;
  return policy;
}

RetentionPolicy default_tenant_policy(std::string_view tenant_id) {
  RetentionPolicy policy;
  policy.scope = tenant_id;
  policy.quarantine_bytes = kDefaultQuarantineBytes;
  policy.rejection_log_bytes = kDefaultRejectionLogBytes;
  return policy;
}

JsonValue policy_to_json(const RetentionPolicy& policy) {
  JsonValue evidence(nullptr);
  JsonValue disposition(nullptr);
  if (policy.for_vault()) {
    disposition = JsonValue::object({{"approval_required", true}, {"data_class", kDataClass}});
  } else {
    evidence =
        JsonValue::object({{"mode", policy.retain_for_seconds.has_value() ? kRetainFor : kKeep},
                           {"retain_for_seconds", nullable(policy.retain_for_seconds)},
                           {"basis", kIngestTime}});
  }
  return JsonValue::object({
      {"retention_policy_version", "1"},
      {"scope", policy.scope},
      {"evidence", std::move(evidence)},
      {"disposition", std::move(disposition)},
      {"quota", JsonValue::object({{"vault_bytes", nullable(policy.vault_bytes)},
                                   {"tenant_bytes", nullable(policy.tenant_bytes)},
                                   {"quarantine_bytes", nullable(policy.quarantine_bytes)},
                                   {"rejection_log_bytes", nullable(policy.rejection_log_bytes)}})},
      {"capacity", JsonValue::object({{"warning_fraction", fraction(policy.warning_percent)},
                                      {"critical_fraction", fraction(policy.critical_percent)}})},
  });
}

VaultResult<RetentionPolicy> decode_policy(const JsonValue& value) {
  detail::StrictObject object(
      value, "policy", VaultErrorCode::registry_invalid,
      {"retention_policy_version", "scope", "evidence", "disposition", "quota", "capacity"});
  object.constant("retention_policy_version", "1");
  RetentionPolicy policy;
  policy.scope = object.string("scope");
  if (!policy.for_vault() && !evidence::parse_id("tnt", policy.scope)) {
    object.problem("scope is neither the vault nor a tenant");
  }
  if (object.ok()) {
    read_evidence(object, policy);
    read_disposition(object, policy);
    read_quota(object, policy);
    read_capacity(object, policy);
  }
  if (!object.ok()) {
    return object.failure<RetentionPolicy>();
  }
  return VaultResult<RetentionPolicy>::success(std::move(policy));
}

VaultResult<void> check_policies(const RetentionPolicy& vault, const RetentionPolicy& tenant) {
  if (!vault.for_vault() || tenant.for_vault()) {
    return vault_fail<void>(VaultErrorCode::invalid_argument, "policy scopes");
  }
  if (tenant.tenant_bytes.has_value() && *tenant.tenant_bytes > vault.vault_bytes.value_or(0)) {
    return vault_fail<void>(VaultErrorCode::registry_invalid,
                            "the tenant quota exceeds the vault quota");
  }
  const auto warning = tenant.warning_percent.value_or(vault.warning_percent.value_or(0));
  const auto critical = tenant.critical_percent.value_or(vault.critical_percent.value_or(0));
  if (warning >= critical) {
    return vault_fail<void>(VaultErrorCode::registry_invalid,
                            "the warning threshold is not below the critical one");
  }
  return VaultResult<void>::success();
}

VaultResult<PolicyDocument> encode_policy(const RetentionPolicy& policy) {
  using Encoded = VaultResult<PolicyDocument>;
  const auto json = policy_to_json(policy);
  // The one set of rules is the decoder's: what it would refuse is never written.
  if (auto valid = decode_policy(json); !valid) {
    return Encoded::failure(std::move(valid).error());
  }
  auto canonical = evidence::canonicalize(json);
  if (!canonical) {
    return Encoded::failure(
        vault_error(VaultErrorCode::internal_error, "policy document", canonical.error()));
  }
  const auto hash = evidence::tagged_hash(evidence::HashTag::raw_object, canonical.value());
  if (!hash) {
    return Encoded::failure(
        vault_error(VaultErrorCode::internal_error, "policy hash", hash.error()));
  }
  return Encoded::success(
      PolicyDocument{.canonical = std::move(canonical).value(), .hash = hash.value()});
}

}  // namespace agentforge::forensics
