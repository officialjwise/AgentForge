#include "agentforge/forensics/verifier/verifier.hpp"

#include <algorithm>
#include <cstdint>
#include <functional>
#include <optional>
#include <set>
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
#include "examine.hpp"
#include "findings.hpp"
#include "json_reading.hpp"
#include "logs.hpp"
#include "provenance_input.hpp"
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
                    std::to_string(trust.keys.size()) + " keys" +
                        (trust.expected_export_manifest_hash.has_value()
                             ? ""
                             : "; it does not say which export the reader expects"));
}

/// The first question about a bundle: is it all of the case, and is it as the vault holds it?
[[nodiscard]] std::string extent_of(const Contents& contents) {
  const bool is_whole =
      contents.stated().selection == evidence::exports::ExportSelection::whole_case;
  return std::string(is_whole ? "the whole case" : "selected records of the case") +
         " by the vault's statement, " +
         (contents.is_redacted() ? "with redacted records" : "with full records");
}

/// Whoever holds the export key can change a bundle and sign it again. Only what the reader learned
/// apart from the bundle can show that.
void check_expected_export(const Examination& examination, const evidence::Sha256Digest& hash) {
  const auto& expected = examination.trust->expected_export_manifest_hash;
  if (!expected.has_value()) {
    return;  // Said with the trust file.
  }
  const auto subject = examination.contents->subject();
  if (*expected == hash) {
    examination.findings->verified(subject, "expected_export", ReasonCode::hash_matches);
  } else {
    examination.findings->failed(subject, "expected_export", ReasonCode::hash_mismatch,
                                 "the trust file expects the export with the manifest hash " +
                                     expected->to_string() + ", and this is another one");
  }
}

void check_manifest(const Examination& examination) {
  const auto& contents = *examination.contents;
  const auto& stated = contents.stated();
  auto& findings = *examination.findings;
  const auto subject = contents.subject();
  if (const auto hash = evidence::exports::export_manifest_hash(stated); hash) {
    findings.verified(
        subject, "export_manifest", ReasonCode::fields_match,
        "export_manifest_hash " + hash.value().to_string() + "; " + extent_of(contents));
    check_expected_export(examination, hash.value());
  } else {
    findings.failed(subject, "export_manifest", ReasonCode::malformed,
                    std::string(to_string(hash.error().code)));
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

/// The scope file and the manifest are signed with the export key alone. The version of the scope
/// that the vault registered stands in the custody ledger, under another key.
void check_registration(const Examination& examination, const CustodyLog& custody) {
  const auto& contents = *examination.contents;
  const auto& stated = contents.stated();
  const auto subject = contents.subject();
  auto& findings = *examination.findings;
  const auto version = evidence::to_decimal(stated.scope_version);
  bool is_shown = false;
  bool is_same = true;
  std::uint64_t newest = 0;
  for (const auto& [custody_id, entry] : custody.entries) {
    const auto* document =
        entry.action == "case_scope_registered" ? entry.details.find("case_scope") : nullptr;
    if (document == nullptr) {
      continue;
    }
    const auto scope = evidence::access::decode_case_scope(*document);
    if (!scope || scope.value().case_id != stated.case_id) {
      continue;  // Its form was checked with its entry. A bundle shows no other case.
    }
    newest = std::max(newest, scope.value().scope_version);
    if (scope.value().scope_version != stated.scope_version) {
      continue;
    }
    const auto digest = evidence::access::case_scope_digest(scope.value());
    is_shown = true;
    is_same = is_same && digest && digest.value() == stated.scope_digest &&
              text_of(entry.details, "scope_digest") == stated.scope_digest.to_string();
  }
  if (!is_same) {
    findings.failed(
        subject, "scope_registration", ReasonCode::hash_mismatch,
        "the custody ledger registers another scope as version " + version + " of this case");
  } else if (!is_shown) {
    findings.unverifiable(subject, "scope_registration", ReasonCode::custody_record_missing,
                          "no custody record shows the registration of version " + version +
                              " of the scope, so only the export key speaks for it");
  } else {
    findings.verified(subject, "scope_registration", ReasonCode::hash_matches);
  }
  if (newest > stated.scope_version) {
    findings.unverifiable(subject, "scope_registration", ReasonCode::field_mismatch,
                          "version " + evidence::to_decimal(newest) +
                              " of the scope was registered, and the export is by version " +
                              version);
  }
}

/// Every key that signed something in the bundle and of which the bundle has no record. The vault
/// exports the records of all of them, and one of them could name an end of the key.
void check_missing_key_records(const Examination& examination, const CustodyLog& custody) {
  const auto& contents = *examination.contents;
  std::set<std::string, std::less<>> used{contents.stated().key_id};
  for (const auto& manifest : contents.batch_manifests) {
    used.insert(manifest.manifest.key_id);
  }
  for (const auto& checkpoint : contents.checkpoints) {
    used.insert(checkpoint.checkpoint.key_id);
  }
  for (const auto& [custody_id, entry] : custody.entries) {
    if (entry.signature.has_value()) {
      used.insert(entry.signature->key_id);
    }
  }
  for (const auto& record : contents.key_records) {
    used.erase(record.key_id);
  }
  for (const auto& key_id : used) {
    examination.findings->warn("key:" + key_id, "key_record", ReasonCode::key_record_differs,
                               "the bundle has no record of this key, so it does not say whether "
                               "the key ended");
  }
}

/// The key records of a bundle never make a key trusted. But when they tell another story about it
/// than the trust file, the reader has to know: one of the two is old.
void compare_key_records(const Examination& examination) {
  std::set<std::string_view> seen;
  for (const auto& record : examination.contents->key_records) {
    if (!seen.insert(record.key_id).second) {
      examination.findings->failed("key:" + record.key_id, "key_record",
                                   ReasonCode::replay_detected, "two records for one key");
    }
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

evidence::Result<Examined> examine_bundle(const bundle::Bundle& bundle, const TrustFile& trust,
                                          const Options& options, Purpose purpose) {
  using Done = evidence::Result<Examined>;
  // Compiled once: the schemas are the same for every bundle.
  static const auto contracts = Contracts::create();
  if (!contracts) {
    return Done::failure(contracts.error());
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
    if (trust.expected_export_manifest_hash.has_value()) {
      findings.unverifiable("file:export-manifest.json", "expected_export",
                            ReasonCode::not_understood,
                            "the manifest was not read, so nobody compared it with the export that "
                            "the trust file expects");
    }
    return Done::success(
        {.report = evidence::make_report(std::move(context), std::move(findings).take()),
         .input = std::nullopt});
  }
  examination.contents = &*contents;
  check_manifest(examination);
  check_scope(examination);
  compare_key_records(examination);
  const auto log = read_evidence_log(examination);
  const auto custody = read_custody_log(examination);
  check_registration(examination, custody);
  check_missing_key_records(examination, custody);
  const auto checkpoints = Checkpoints::check(examination, log, custody);
  check_custody_signatures(examination, custody, checkpoints);
  const auto batches = check_batches(examination, log, custody, checkpoints);
  auto scopes = check_records(examination, log, batches);
  Examined examined{.report = evidence::make_report(std::move(context), std::move(findings).take(),
                                                    std::move(scopes)),
                    .input = std::nullopt};
  if (purpose == Purpose::reconstruction) {
    examined.input = provenance_input({.examination = &examination,
                                       .log = &log,
                                       .custody = &custody,
                                       .checkpoints = &checkpoints,
                                       .batches = &batches},
                                      examined.report);
  }
  return Done::success(std::move(examined));
}

evidence::Result<VerificationReport> verify_bundle(const bundle::Bundle& bundle,
                                                   const TrustFile& trust, const Options& options) {
  auto examined = examine_bundle(bundle, trust, options, Purpose::verdict);
  if (!examined) {
    return evidence::Result<VerificationReport>::failure(std::move(examined).error());
  }
  return evidence::Result<VerificationReport>::success(std::move(examined).value().report);
}

}  // namespace agentforge::forensics::verifier
