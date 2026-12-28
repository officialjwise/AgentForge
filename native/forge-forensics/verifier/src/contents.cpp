#include "contents.hpp"

#include <algorithm>
#include <cstddef>
#include <functional>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

namespace exports = evidence::exports;
using evidence::JsonValue;

constexpr std::string_view kContract = "contract";

[[nodiscard]] std::string file_subject(std::string_view path) {
  return "file:" + std::string(path);
}

/// A value whose text is its own canonical form: every document of a bundle is written so.
[[nodiscard]] evidence::Result<JsonValue> parse_canonical(std::string_view text) {
  auto value = evidence::parse_json(text);
  if (!value) {
    return value;
  }
  const auto canonical = evidence::canonicalize(value.value());
  return canonical && canonical.value() == text
             ? std::move(value)
             : evidence::fail<JsonValue>(evidence::ErrorCode::invalid_record, "not canonical");
}

[[nodiscard]] evidence::Result<ProofLine> decode_proof(const JsonValue& value) {
  using Decoded = evidence::Result<ProofLine>;
  if (!has_members(value, {"proof_line_version", "evidence_id", "batch_id", "proof"}) ||
      text_of(value, "proof_line_version") != "1") {
    return evidence::fail<ProofLine>(evidence::ErrorCode::invalid_record, "not a proof line");
  }
  auto proof = evidence::decode_inclusion_proof(*value.find("proof"));
  if (!proof) {
    return Decoded::failure(std::move(proof).error());
  }
  return Decoded::success({.evidence_id = text_of(value, "evidence_id"),
                           .batch_id = text_of(value, "batch_id"),
                           .proof = std::move(proof).value()});
}

[[nodiscard]] bool names_later_minor(const JsonValue& signed_manifest) {
  const auto* manifest = signed_manifest.find("manifest");
  const auto minor = manifest == nullptr ? std::nullopt : count_of(*manifest, "schema_minor");
  return minor.value_or(0) > exports::kExportManifestMinor;
}

/// Reads one bundle, file by file.
class Loader {
 public:
  Loader(const bundle::Bundle& bundle, const Contracts& contracts, Findings& findings)
      : bundle_(&bundle), contracts_(&contracts), findings_(&findings) {}

  [[nodiscard]] std::optional<Contents> load() {
    report_strangers();
    auto manifest = read_manifest();
    if (!manifest.has_value()) {
      return std::nullopt;
    }
    Contents contents;
    contents.manifest = std::move(*manifest);
    compare_files(contents);
    for (const auto& file : contents.stated().files) {
      if (const auto* text = bundle_->find(file.path); text != nullptr) {
        read_file(file, *text, contents);
      }
    }
    return contents;
  }

 private:
  void report_strangers() {
    for (const auto& stranger : bundle_->strangers) {
      findings_->failed(stranger.path.empty() ? "bundle" : file_subject(stranger.path), "file_list",
                        ReasonCode::field_mismatch, stranger.what + "; it was not read");
    }
  }

  [[nodiscard]] std::optional<exports::SignedExportManifest> read_manifest() {
    const auto subject = file_subject(bundle::kManifestFile);
    const auto* text = bundle_->find(bundle::kManifestFile);
    if (text == nullptr) {
      findings_->failed(subject, "file_list", ReasonCode::malformed,
                        "the bundle has no manifest, so nothing in it can be verified");
      return std::nullopt;
    }
    const auto lines = bundle::lines_of(*text);
    if (!lines.has_value() || lines->size() != 1) {
      findings_->failed(subject, std::string(kContract), ReasonCode::malformed, "not one line");
      return std::nullopt;
    }
    const auto value = parse_canonical(lines->front());
    if (!value) {
      findings_->failed(subject, std::string(kContract), ReasonCode::malformed,
                        describe(value.error()));
      return std::nullopt;
    }
    if (names_later_minor(value.value())) {
      // A newer vault wrote it. That is no alteration, and nothing here can say what it means.
      findings_->unverifiable(
          subject, std::string(kContract), ReasonCode::not_understood,
          "a later version of the export manifest than this program knows; nothing "
          "in the bundle was checked, its signature neither");
      return std::nullopt;
    }
    auto manifest = exports::decode_signed_export_manifest(value.value());
    if (!manifest) {
      findings_->failed(subject, std::string(kContract), ReasonCode::malformed,
                        describe(manifest.error()));
      return std::nullopt;
    }
    return std::move(manifest).value();
  }

  void compare_files(const Contents& contents) {
    const auto& files = contents.stated().files;
    std::size_t good = 0;
    for (const auto& file : files) {
      const auto* content = bundle_->find(file.path);
      if (content == nullptr) {
        findings_->failed(file_subject(file.path), "file_list", ReasonCode::field_mismatch,
                          "the manifest lists it, and it is not in the bundle");
        continue;
      }
      const auto hash = evidence::tagged_hash(evidence::HashTag::raw_object, *content);
      if (content->size() != file.bytes || !hash || hash.value() != file.file_hash) {
        findings_->failed(file_subject(file.path), "file_hash", ReasonCode::hash_mismatch,
                          "its bytes are not the ones the manifest names");
        continue;
      }
      ++good;
    }
    for (const auto& [path, content] : bundle_->files) {
      if (path != bundle::kManifestFile &&
          !std::ranges::binary_search(files, path, {}, &exports::ExportFile::path)) {
        findings_->failed(file_subject(path), "file_list", ReasonCode::field_mismatch,
                          "the manifest does not list it; its content was not used");
      }
    }
    findings_->tally(contents.subject(), "file_hash", ReasonCode::hash_matches, good, "files");
  }

  void read_file(const exports::ExportFile& file, std::string_view text, Contents& contents) {
    const auto& role = file.role;
    if (role == "evidence_ledger") {
      contents.evidence_log = log_lines(file, text);
    } else if (role == "custody_ledger") {
      contents.custody_log = log_lines(file, text);
    } else if (role == "acquired_object") {
      contents.originals.push_back({.hash = file.file_hash, .bytes = text});
    } else if (role == "case_scope") {
      std::vector<evidence::access::CaseScope> scopes;
      read_lines(file, text, evidence::access::decode_case_scope, scopes);
      if (scopes.size() == 1) {
        contents.scope = std::move(scopes.front());
      } else {
        findings_->failed(file_subject(file.path), std::string(kContract), ReasonCode::malformed,
                          "not one case scope");
      }
    } else if (role == "checkpoints") {
      read_lines(file, text, evidence::decode_signed_checkpoint, contents.checkpoints);
    } else if (role == "anchor_receipts") {
      read_lines(file, text, evidence::decode_anchor_receipt, contents.receipts);
    } else if (role == "key_records") {
      read_lines(file, text, evidence::decode_key_record, contents.key_records);
    } else if (role == "batch_manifests") {
      read_lines(file, text, evidence::decode_signed_manifest, contents.batch_manifests);
    } else if (role == "inclusion_proofs") {
      read_lines(file, text, decode_proof, contents.proofs);
    } else if (role == "source_records") {
      read_lines(file, text, evidence::decode_source_record, contents.source_records);
    } else if (role == "envelopes" || role == "redacted_envelopes") {
      const auto decode = [this](const JsonValue& value) {
        const auto fit = contracts_->check_envelope(value);
        return fit.problem.empty()
                   ? evidence::Result<JsonValue>::success(value)
                   : evidence::fail<JsonValue>(evidence::ErrorCode::invalid_record, fit.problem);
      };
      read_lines(file, text, decode, contents.envelopes);
    } else {
      findings_->unverifiable(file_subject(file.path), std::string(kContract),
                              ReasonCode::not_understood,
                              "this program does not know the role of the file");
    }
  }

  [[nodiscard]] std::vector<std::string_view> log_lines(const exports::ExportFile& file,
                                                        std::string_view text) {
    auto lines = bundle::lines_of(text);
    if (!lines.has_value() || lines->empty()) {
      findings_->failed(file_subject(file.path), std::string(kContract), ReasonCode::malformed,
                        "no line, an empty one or an unfinished one");
      return {};
    }
    return std::move(*lines);
  }

  template <typename T, typename Decode>
  void read_lines(const exports::ExportFile& file, std::string_view text, const Decode& decode,
                  std::vector<T>& decoded) {
    std::size_t number = 0;
    for (const auto line : log_lines(file, text)) {
      ++number;
      const auto value = parse_canonical(line);
      auto result = value ? decode(value.value()) : evidence::Result<T>::failure(value.error());
      if (!result) {
        findings_->failed(file_subject(file.path), std::string(kContract), ReasonCode::malformed,
                          "line " + std::to_string(number) + ": " + describe(result.error()));
        continue;
      }
      decoded.push_back(std::move(result).value());
    }
    findings_->tally(file_subject(file.path), std::string(kContract), ReasonCode::fields_match,
                     decoded.size(), "lines");
  }

  /// Codes, contract names and offsets. The library never puts input into them.
  [[nodiscard]] static std::string describe(const evidence::Error& error) {
    return std::string(to_string(error.code)) + (error.detail.empty() ? "" : ": " + error.detail);
  }

  const bundle::Bundle* bundle_;
  const Contracts* contracts_;
  Findings* findings_;
};

}  // namespace

std::optional<Contents> read_contents(const bundle::Bundle& bundle, const Contracts& contracts,
                                      Findings& findings) {
  return Loader(bundle, contracts, findings).load();
}

std::optional<SignedOriginal> read_signed_original(std::string_view bytes) {
  const auto lines = bundle::lines_of(bytes);
  if (!lines.has_value() || lines->size() < 2) {
    return std::nullopt;
  }
  const auto head = parse_canonical(lines->front());
  if (!head || !has_members(head.value(), {"type", "version", "stream_nonce", "signed_manifest"}) ||
      text_of(head.value(), "type") != "agentforge.signed_batch" ||
      text_of(head.value(), "version") != "1") {
    return std::nullopt;
  }
  auto manifest = evidence::decode_signed_manifest(*head.value().find("signed_manifest"));
  if (!manifest) {
    return std::nullopt;
  }
  SignedOriginal original{.manifest = std::move(manifest).value(), .records = {}};
  for (std::size_t index = 1; index < lines->size(); ++index) {
    const auto value = parse_canonical((*lines)[index]);
    auto record = value ? evidence::decode_source_record(value.value())
                        : evidence::Result<evidence::SourceRecord>::failure(value.error());
    if (!record) {
      return std::nullopt;
    }
    original.records.push_back(std::move(record).value());
  }
  return original;
}

}  // namespace agentforge::forensics::verifier
