#include "agentforge/forensics/verifier/verifier.hpp"

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "batches.hpp"
#include "checkpoints.hpp"
#include "contents.hpp"
#include "contracts.hpp"
#include "examination.hpp"
#include "findings.hpp"
#include "logs.hpp"
#include "records.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::VerificationReport;

constexpr std::string_view kProgramName = "forge-evidence-verify";
constexpr std::string_view kProgramVersion = AGENTFORGE_VERSION;

/// Does the bundle know of an end of this key that the trust file does not? Such a statement can be
/// believed, whoever makes it: it can only take trust away and never make a false bundle pass.
[[nodiscard]] bool ends_earlier(const evidence::KeyRecord& told, const evidence::KeyRecord& known) {
  const auto is_before = [](const std::optional<evidence::UtcTime>& left,
                            const std::optional<evidence::UtcTime>& right) {
    return left.has_value() && (!right.has_value() || *left < *right);
  };
  const auto revoked = [](const evidence::KeyRecord& key) {
    return key.revocation.has_value() ? std::optional(key.revocation->effective_from_utc)
                                      : std::nullopt;
  };
  const auto retired = [](const evidence::KeyRecord& key) {
    return key.retirement.has_value() ? std::optional(key.retirement->accept_until_utc)
                                      : std::nullopt;
  };
  return is_before(revoked(told), revoked(known)) || is_before(retired(told), retired(known)) ||
         is_before(told.valid_until_utc, known.valid_until_utc);
}

/// What the report rests on, so that a reader can tell which program and trust file it was.
void state_inputs(const TrustFile& trust, Findings& findings) {
  findings.verified("program:" + std::string(kProgramName), "program", ReasonCode::fields_match,
                    "version " + std::string(kProgramVersion));
  findings.verified("trust:" + trust.file_hash.to_string(), "trust_file", ReasonCode::fields_match,
                    std::to_string(trust.keys.size()) + " keys");
}

void check_manifest(const Examination& examination) {
  const auto& contents = *examination.contents;
  const auto& stated = contents.stated();
  auto& findings = *examination.findings;
  const auto subject = contents.subject();
  if (const auto hash = evidence::exports::export_manifest_hash(stated); hash) {
    findings.verified(subject, "export_manifest", ReasonCode::fields_match,
                      "export_manifest_hash " + hash.value().to_string());
  }
  auto signature = evidence::exports::verify_export_signature(
      contents.manifest, examination.options->policy, examination.trust->keys,
      examination.context(std::nullopt));
  if (signature) {
    findings.add(std::move(signature).value());
  } else {
    findings.failed(subject, "signature", ReasonCode::malformed,
                    std::string(to_string(signature.error().code)));
  }
  examination.check_owner(subject, stated.key_id, evidence::KeyOwnerType::vault, stated.vault_id);

  // Manifests before version 1.2 do not say it, and one of version 1.2 can leave it out
  // (DC-EVD-030, DC-EVD-034). The names are there all the same.
  if (stated.not_redacted.empty()) {
    findings.warn(subject, "not_redacted", ReasonCode::not_understood,
                  "the manifest does not say which parts no redaction touched; take the custody "
                  "records and the manifest itself for parts that name people and reasons");
  }

  const auto& expected = examination.trust->expected_tenant_id;
  if (!expected.has_value()) {
    findings.unverifiable(
        subject, "tenant", ReasonCode::tenant_unchecked,
        "the trust file names no tenant, so nobody checked whose evidence this is");
  } else if (*expected != stated.tenant_id) {
    findings.failed(subject, "tenant", ReasonCode::tenant_mismatch,
                    "the trust file expects another tenant");
  } else {
    findings.verified(subject, "tenant", ReasonCode::fields_match);
  }
}

void check_scope(const Examination& examination) {
  const auto& contents = *examination.contents;
  if (!contents.scope.has_value()) {
    return;  // Said when it was read.
  }
  const auto& scope = *contents.scope;
  const auto& stated = contents.stated();
  const auto digest = evidence::access::case_scope_digest(scope);
  auto& findings = *examination.findings;
  if (scope.tenant_id != stated.tenant_id) {
    findings.failed(contents.subject(), "scope_digest", ReasonCode::tenant_mismatch,
                    "the scope is one of another tenant");
  } else if (!digest || digest.value() != stated.scope_digest) {
    findings.failed(contents.subject(), "scope_digest", ReasonCode::hash_mismatch,
                    "not the scope the manifest names");
  } else if (scope.case_id != stated.case_id || scope.scope_version != stated.scope_version ||
             scope.purpose != stated.purpose) {
    findings.failed(contents.subject(), "scope_digest", ReasonCode::field_mismatch,
                    "the scope and the manifest disagree about the case");
  } else {
    findings.verified(contents.subject(), "scope_digest", ReasonCode::hash_matches);
  }
}

/// The key records of a bundle never make a key trusted. But when they tell another story about it
/// than the trust file, the reader has to know: one of the two is old.
void compare_key_records(const Examination& examination) {
  for (const auto& record : examination.contents->key_records) {
    const auto* trusted = examination.trust->keys.find(record.key_id);
    if (trusted == nullptr) {
      continue;
    }
    const auto told = evidence::canonicalize(evidence::key_record_to_json(record));
    const auto known = evidence::canonicalize(evidence::key_record_to_json(*trusted));
    if (told && known && told.value() == known.value()) {
      continue;
    }
    const auto detail = "the bundle says " + std::string(to_string(record.status)) +
                        ", the trust file says " + std::string(to_string(trusted->status));
    if (ends_earlier(record, *trusted)) {
      examination.findings->unverifiable(
          "key:" + record.key_id, "key_record", ReasonCode::key_record_differs,
          detail + "; the trust file does not know when this key ended");
    } else {
      examination.findings->warn("key:" + record.key_id, "key_record",
                                 ReasonCode::key_record_differs,
                                 detail + "; the trust file was used");
    }
  }
}

}  // namespace

evidence::Result<VerificationReport> verify_bundle(const bundle::Bundle& bundle,
                                                   const TrustFile& trust, const Options& options) {
  using Verified = evidence::Result<VerificationReport>;
  // Compiled once: the schemas are the same for every bundle.
  static const auto contracts = Contracts::create();
  if (!contracts) {
    return Verified::failure(contracts.error());
  }
  Findings findings;
  state_inputs(trust, findings);
  Examination examination{.contents = nullptr,
                          .trust = &trust,
                          .contracts = &contracts.value(),
                          .options = &options,
                          .findings = &findings};
  auto context = evidence::report_context(options.policy, examination.context(std::nullopt));
  const auto contents = read_contents(bundle, contracts.value(), findings);
  if (!contents.has_value()) {
    return Verified::success(evidence::make_report(std::move(context), std::move(findings).take()));
  }
  examination.contents = &*contents;
  check_manifest(examination);
  check_scope(examination);
  compare_key_records(examination);
  const auto log = read_evidence_log(examination);
  const auto custody = read_custody_log(examination);
  const auto checkpoints = Checkpoints::check(examination, log, custody);
  check_custody_signatures(examination, custody, checkpoints);
  const auto batches = check_batches(examination, log, custody, checkpoints);
  auto scopes = check_records(examination, log, batches);
  return Verified::success(
      evidence::make_report(std::move(context), std::move(findings).take(), std::move(scopes)));
}

}  // namespace agentforge::forensics::verifier
