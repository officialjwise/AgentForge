#include "agentforge/evidence/manifest.hpp"

#include <algorithm>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "decode.hpp"

namespace agentforge::evidence {
namespace {

// Free-text version strings (collector_version, config_version): 1 to 128 printable characters
// from a restricted set, so they can never carry payload text.
bool is_version_text(std::string_view text) noexcept {
  if (text.empty() || text.size() > 128) {
    return false;
  }
  return std::ranges::all_of(text, [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' ||
           c == '_' || c == ':' || c == '-' || c == '+';
  });
}

// The previous_epoch rules: nullptr when they hold, otherwise the error detail.
const char* epoch_link_problem(const BatchManifest& m) {
  if (m.prev_manifest_hash.has_value()) {
    return m.previous_epoch.has_value() || m.previous_epoch_reason.has_value()
               ? "batch_manifest: only the first manifest of an epoch carries previous_epoch"
               : nullptr;
  }
  const bool linked = m.previous_epoch.has_value() && !m.previous_epoch_reason.has_value();
  const bool unlinked = !m.previous_epoch.has_value() && m.previous_epoch_reason.has_value() &&
                        (*m.previous_epoch_reason == kFirstEpochOfSource ||
                         *m.previous_epoch_reason == kSourceStateLost);
  if (!linked && !unlinked) {
    return "batch_manifest: the first manifest of an epoch needs previous_epoch or a reason";
  }
  if (linked && m.previous_epoch->stream_epoch >= m.stream_epoch) {
    return "batch_manifest.previous_epoch: not an earlier epoch";
  }
  return nullptr;
}

Result<void> check_manifest(const BatchManifest& m) {
  const auto bad = [](const char* detail) {
    return Result<void>::failure(Error{ErrorCode::invalid_record, detail});
  };
  if (!parse_id(kBatchIdPrefix, m.batch_id)) {
    return bad("batch_manifest.batch_id: not a bat_ ID");
  }
  if (!detail::is_simple_id(m.source_id) || !detail::is_snake_name(m.source_type)) {
    return bad("batch_manifest: invalid source_id or source_type");
  }
  if (m.collector_id.has_value() && !detail::is_simple_id(*m.collector_id)) {
    return bad("batch_manifest.collector_id: not a simple identifier");
  }
  if (m.first_sequence == 0 || m.last_sequence < m.first_sequence) {
    return bad("batch_manifest: invalid sequence range");
  }
  if (m.record_count < 1 || static_cast<std::uint64_t>(m.record_count) > kMaxBatchRecords ||
      static_cast<std::uint64_t>(m.record_count) - 1 > m.last_sequence - m.first_sequence) {
    return bad("batch_manifest.record_count: outside 1 and the sequence span");
  }
  if (m.loss_marker_count < 0 || m.loss_marker_count > m.record_count) {
    return bad("batch_manifest.loss_marker_count: outside 0 and record_count");
  }
  if (const char* problem = epoch_link_problem(m); problem != nullptr) {
    return bad(problem);
  }
  if (m.created_utc_claimed.has_value() && !parse_utc(*m.created_utc_claimed)) {
    return bad("batch_manifest.created_utc_claimed: not RFC 3339 UTC");
  }
  if ((m.collector_version.has_value() && !is_version_text(*m.collector_version)) ||
      (m.config_version.has_value() && !is_version_text(*m.config_version))) {
    return bad("batch_manifest: invalid collector_version or config_version");
  }
  if (m.alg != kAlgEd25519 || m.key_id.substr(0, 4) != "kid_" || m.key_id.size() != 68) {
    return bad("batch_manifest: invalid key_id or alg");
  }
  return Result<void>::success();
}

VerificationItem batch_item(const std::string& subject, std::string check,
                            VerificationStatus status, ReasonCode reason, std::string detail) {
  return VerificationItem{subject, std::move(check), status, reason, std::move(detail)};
}

// The manifest fields that follow from the records: the detail of the mismatch found, or nullopt.
// Within the records the last mismatch is reported; the manifest-wide fields are checked only when
// the records agree with each other.
std::optional<std::string> batch_field_mismatch(const BatchManifest& m,
                                                std::span<const SourceRecord> records,
                                                const std::vector<Sha256Digest>& hashes) {
  std::optional<std::string> mismatch;
  for (std::size_t index = 0; index < records.size(); ++index) {
    const SourceOrdering& ordering = records[index].ordering;
    if (ordering.source_id != m.source_id || ordering.stream_epoch != m.stream_epoch ||
        ordering.boot_id != m.boot_id) {
      mismatch = "record " + std::to_string(index) + " belongs to another stream or boot";
    }
    if (index > 0 && ordering.source_sequence <= records[index - 1].ordering.source_sequence) {
      mismatch = "record sequences do not increase";
    }
  }
  if (mismatch.has_value()) {
    return mismatch;
  }
  if (static_cast<std::int64_t>(records.size()) != m.record_count) {
    return "record_count differs from the records supplied";
  }
  if (records.front().ordering.source_sequence != m.first_sequence ||
      records.back().ordering.source_sequence != m.last_sequence) {
    return "first_sequence or last_sequence differs";
  }
  if (records.front().predecessor_hash != m.first_predecessor_hash ||
      hashes.back() != m.last_record_hash) {
    return "first_predecessor_hash or last_record_hash differs";
  }
  return std::nullopt;
}

}  // namespace

Result<BatchManifest> build_manifest(std::span<const SourceRecord> records,
                                     ManifestParameters parameters) {
  if (records.empty()) {
    return fail<BatchManifest>(ErrorCode::empty_batch, "a batch has at least one record");
  }
  const SourceRecord& first = records.front();
  std::vector<Sha256Digest> hashes;
  hashes.reserve(records.size());
  for (std::size_t index = 0; index < records.size(); ++index) {
    const SourceRecord& record = records[index];
    if (stream_of(record) != stream_of(first) ||
        record.ordering.boot_id != first.ordering.boot_id) {
      return fail<BatchManifest>(ErrorCode::invalid_argument, "records from more than one stream");
    }
    if (index > 0 &&
        record.ordering.source_sequence <= records[index - 1].ordering.source_sequence) {
      return fail<BatchManifest>(ErrorCode::invalid_argument, "sequences must increase");
    }
    auto digest = source_record_hash(record);
    if (!digest) {
      return Result<BatchManifest>::failure(std::move(digest).error());
    }
    hashes.push_back(digest.value());
  }
  auto root = merkle_root(hashes);
  if (!root) {
    return Result<BatchManifest>::failure(std::move(root).error());
  }
  BatchManifest m;
  m.batch_id = std::move(parameters.batch_id);
  m.source_id = first.ordering.source_id;
  m.source_type = std::move(parameters.source_type);
  m.collector_id = std::move(parameters.collector_id);
  m.boot_id = first.ordering.boot_id;
  m.stream_epoch = first.ordering.stream_epoch;
  m.first_sequence = first.ordering.source_sequence;
  m.last_sequence = records.back().ordering.source_sequence;
  m.record_count = static_cast<std::int64_t>(records.size());
  m.merkle_root = root.value();
  m.first_predecessor_hash = first.predecessor_hash;
  m.last_record_hash = hashes.back();
  m.prev_manifest_hash = parameters.prev_manifest_hash;
  m.previous_epoch = parameters.previous_epoch;
  m.previous_epoch_reason = std::move(parameters.previous_epoch_reason);
  m.loss_marker_count = parameters.loss_marker_count;
  m.created_monotonic_ns = parameters.created_monotonic_ns;
  m.created_utc_claimed = std::move(parameters.created_utc_claimed);
  m.collector_version = std::move(parameters.collector_version);
  m.collector_binary_digest = parameters.collector_binary_digest;
  m.config_version = std::move(parameters.config_version);
  m.key_id = std::move(parameters.key_id);
  m.alg = std::string(kAlgEd25519);
  if (auto checked = check_manifest(m); !checked) {
    return Result<BatchManifest>::failure(
        Error{ErrorCode::invalid_argument, checked.error().detail});
  }
  return Result<BatchManifest>::success(std::move(m));
}

JsonValue manifest_to_json(const BatchManifest& m) {
  JsonValue previous(nullptr);
  if (m.previous_epoch.has_value()) {
    previous = JsonValue::object({
        {"stream_epoch", to_decimal(m.previous_epoch->stream_epoch)},
        {"last_sequence", to_decimal(m.previous_epoch->last_sequence)},
        {"last_record_hash", m.previous_epoch->last_record_hash.to_string()},
    });
  }
  return JsonValue::object({
      {"manifest_version", "1"},
      {"batch_id", m.batch_id},
      {"source_id", m.source_id},
      {"source_type", m.source_type},
      {"collector_id", detail::nullable(m.collector_id)},
      {"boot_id", detail::nullable(m.boot_id)},
      {"stream_epoch", to_decimal(m.stream_epoch)},
      {"first_sequence", to_decimal(m.first_sequence)},
      {"last_sequence", to_decimal(m.last_sequence)},
      {"record_count", m.record_count},
      {"merkle_root", m.merkle_root.to_string()},
      {"first_predecessor_hash", detail::nullable_hash_json(m.first_predecessor_hash)},
      {"last_record_hash", m.last_record_hash.to_string()},
      {"prev_manifest_hash", detail::nullable_hash_json(m.prev_manifest_hash)},
      {"previous_epoch", std::move(previous)},
      {"previous_epoch_reason", detail::nullable(m.previous_epoch_reason)},
      {"loss_marker_count", m.loss_marker_count},
      {"created_monotonic_ns", detail::nullable_decimal(m.created_monotonic_ns)},
      {"created_utc_claimed", detail::nullable(m.created_utc_claimed)},
      {"collector_version", detail::nullable(m.collector_version)},
      {"collector_binary_digest", detail::nullable_hash_json(m.collector_binary_digest)},
      {"config_version", detail::nullable(m.config_version)},
      {"key_id", m.key_id},
      {"alg", m.alg},
  });
}

Result<BatchManifest> decode_manifest(const JsonValue& value) {
  const detail::ObjectReader r(value, "batch_manifest");
  if (auto ok = r.expect_members({"manifest_version",
                                  "batch_id",
                                  "source_id",
                                  "source_type",
                                  "collector_id",
                                  "boot_id",
                                  "stream_epoch",
                                  "first_sequence",
                                  "last_sequence",
                                  "record_count",
                                  "merkle_root",
                                  "first_predecessor_hash",
                                  "last_record_hash",
                                  "prev_manifest_hash",
                                  "previous_epoch",
                                  "previous_epoch_reason",
                                  "loss_marker_count",
                                  "created_monotonic_ns",
                                  "created_utc_claimed",
                                  "collector_version",
                                  "collector_binary_digest",
                                  "config_version",
                                  "key_id",
                                  "alg"});
      !ok) {
    return Result<BatchManifest>::failure(std::move(ok).error());
  }
  auto version = r.string("manifest_version");
  if (!version || version.value() != "1") {
    return r.failure<BatchManifest>("manifest_version", "\"1\"");
  }
  BatchManifest m;
  auto batch_id = r.string("batch_id");
  auto source_id = r.string("source_id");
  auto source_type = r.string("source_type");
  auto collector_id = r.nullable_string("collector_id");
  auto boot_id = r.nullable_string("boot_id");
  auto epoch = r.decimal_u64("stream_epoch");
  auto first = r.decimal_u64("first_sequence");
  auto last = r.decimal_u64("last_sequence");
  auto count = r.integer("record_count", 1, static_cast<std::int64_t>(kMaxBatchRecords));
  auto root = r.hash("merkle_root");
  auto first_predecessor = r.nullable_hash("first_predecessor_hash");
  auto last_hash = r.hash("last_record_hash");
  auto prev_manifest = r.nullable_hash("prev_manifest_hash");
  auto reason = r.nullable_string("previous_epoch_reason");
  auto losses = r.integer("loss_marker_count", 0, static_cast<std::int64_t>(kMaxBatchRecords));
  auto monotonic = r.nullable_decimal_u64("created_monotonic_ns");
  auto created = r.nullable_string("created_utc_claimed");
  auto collector_version = r.nullable_string("collector_version");
  auto binary_digest = r.nullable_hash("collector_binary_digest");
  auto config_version = r.nullable_string("config_version");
  auto key_id = r.string("key_id");
  auto alg = r.string("alg");
  if (!batch_id || !source_id || !source_type || !collector_id || !boot_id || !epoch || !first ||
      !last || !count || !root || !first_predecessor || !last_hash || !prev_manifest || !reason ||
      !losses || !monotonic || !created || !collector_version || !binary_digest ||
      !config_version || !key_id || !alg) {
    return fail<BatchManifest>(ErrorCode::invalid_record,
                               "batch_manifest: a member has the wrong type");
  }
  if (!r.member("previous_epoch").is_null()) {
    const detail::ObjectReader p(r.member("previous_epoch"), "batch_manifest.previous_epoch");
    if (auto ok = p.expect_members({"stream_epoch", "last_sequence", "last_record_hash"}); !ok) {
      return Result<BatchManifest>::failure(std::move(ok).error());
    }
    auto p_epoch = p.decimal_u64("stream_epoch");
    auto p_last = p.decimal_u64("last_sequence");
    auto p_hash = p.hash("last_record_hash");
    if (!p_epoch || !p_last || !p_hash) {
      return fail<BatchManifest>(ErrorCode::invalid_record,
                                 "batch_manifest.previous_epoch: wrong type");
    }
    m.previous_epoch = PreviousEpoch{p_epoch.value(), p_last.value(), p_hash.value()};
  }
  m.batch_id = std::move(batch_id).value();
  m.source_id = std::move(source_id).value();
  m.source_type = std::move(source_type).value();
  m.collector_id = std::move(collector_id).value();
  m.boot_id = std::move(boot_id).value();
  m.stream_epoch = epoch.value();
  m.first_sequence = first.value();
  m.last_sequence = last.value();
  m.record_count = count.value();
  m.merkle_root = root.value();
  m.first_predecessor_hash = first_predecessor.value();
  m.last_record_hash = last_hash.value();
  m.prev_manifest_hash = prev_manifest.value();
  m.previous_epoch_reason = std::move(reason).value();
  m.loss_marker_count = losses.value();
  m.created_monotonic_ns = monotonic.value();
  m.created_utc_claimed = std::move(created).value();
  m.collector_version = std::move(collector_version).value();
  m.collector_binary_digest = binary_digest.value();
  m.config_version = std::move(config_version).value();
  m.key_id = std::move(key_id).value();
  m.alg = std::move(alg).value();
  if (auto checked = check_manifest(m); !checked) {
    return Result<BatchManifest>::failure(std::move(checked).error());
  }
  return Result<BatchManifest>::success(std::move(m));
}

Result<std::string> canonical_manifest(const BatchManifest& manifest) {
  if (auto checked = check_manifest(manifest); !checked) {
    return Result<std::string>::failure(std::move(checked).error());
  }
  return canonicalize(manifest_to_json(manifest));
}

Result<Sha256Digest> manifest_hash(const BatchManifest& manifest) {
  auto canonical = canonical_manifest(manifest);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(HashTag::batch_manifest, std::string_view{canonical.value()});
}

Result<SignedManifest> sign_manifest(BatchManifest manifest, const Ed25519PrivateKey& key) {
  auto public_key = key.public_key();
  if (!public_key) {
    return Result<SignedManifest>::failure(std::move(public_key).error());
  }
  auto key_id = derive_key_id(kAlgEd25519, public_key.value());
  if (!key_id) {
    return Result<SignedManifest>::failure(std::move(key_id).error());
  }
  if (key_id.value() != manifest.key_id) {
    return fail<SignedManifest>(ErrorCode::invalid_argument,
                                "the manifest names a different key_id than the signing key");
  }
  auto canonical = canonical_manifest(manifest);
  if (!canonical) {
    return Result<SignedManifest>::failure(std::move(canonical).error());
  }
  auto signature = sign_in_domain(key, SignatureTag::batch_manifest, canonical.value());
  if (!signature) {
    return Result<SignedManifest>::failure(std::move(signature).error());
  }
  SignatureValue value{manifest.key_id, manifest.alg,
                       to_base64url(ByteView{signature.value().data(), signature.value().size()})};
  return Result<SignedManifest>::success(SignedManifest{std::move(manifest), std::move(value)});
}

JsonValue signed_manifest_to_json(const SignedManifest& signed_manifest) {
  return JsonValue::object({
      {"manifest", manifest_to_json(signed_manifest.manifest)},
      {"signature", signature_to_json(signed_manifest.signature)},
  });
}

Result<SignedManifest> decode_signed_manifest(const JsonValue& value) {
  const detail::ObjectReader r(value, "signed_manifest");
  if (auto ok = r.expect_members({"manifest", "signature"}); !ok) {
    return Result<SignedManifest>::failure(std::move(ok).error());
  }
  auto manifest = decode_manifest(r.member("manifest"));
  if (!manifest) {
    return Result<SignedManifest>::failure(std::move(manifest).error());
  }
  auto signature = decode_signature(r.member("signature"));
  if (!signature) {
    return Result<SignedManifest>::failure(std::move(signature).error());
  }
  return Result<SignedManifest>::success(
      SignedManifest{std::move(manifest).value(), std::move(signature).value()});
}

Result<std::vector<VerificationItem>> verify_batch(const SignedManifest& signed_manifest,
                                                   std::span<const SourceRecord> records,
                                                   const VerificationPolicy& policy,
                                                   const KeyRegistry& trust,
                                                   const SignatureContext& context) {
  using Status = VerificationStatus;
  const BatchManifest& m = signed_manifest.manifest;
  auto canonical = canonical_manifest(m);
  if (!canonical) {
    return Result<std::vector<VerificationItem>>::failure(std::move(canonical).error());
  }
  auto digest = tagged_hash(HashTag::batch_manifest, std::string_view{canonical.value()});
  if (!digest) {
    return Result<std::vector<VerificationItem>>::failure(std::move(digest).error());
  }
  const std::string subject = "manifest:" + digest.value().to_string();
  std::vector<VerificationItem> items;

  // The signature must name the key and algorithm the manifest itself names, so the signed bytes
  // cover the signer's choice of key.
  if (signed_manifest.signature.key_id != m.key_id || signed_manifest.signature.alg != m.alg) {
    items.push_back(batch_item(subject, "signature", Status::failed, ReasonCode::field_mismatch,
                               "signature key_id or alg differs from the manifest's"));
  } else {
    auto signature =
        verify_signature(policy, trust, signed_manifest.signature, KeyPurpose::batch_signing,
                         SignatureTag::batch_manifest, canonical.value(), context, subject);
    if (!signature) {
      return Result<std::vector<VerificationItem>>::failure(std::move(signature).error());
    }
    items.push_back(std::move(signature).value());
  }

  // Fields that follow from the records.
  if (records.empty()) {
    items.push_back(batch_item(subject, "batch_records", Status::unverifiable,
                               ReasonCode::field_mismatch, "no records supplied for the batch"));
    return Result<std::vector<VerificationItem>>::success(std::move(items));
  }
  std::vector<Sha256Digest> hashes;
  hashes.reserve(records.size());
  for (std::size_t index = 0; index < records.size(); ++index) {
    auto record_digest = source_record_hash(records[index]);
    if (!record_digest) {
      items.push_back(
          batch_item(subject, "batch_records", Status::failed, ReasonCode::malformed,
                     "record " + std::to_string(index) + " is not a valid source record"));
      return Result<std::vector<VerificationItem>>::success(std::move(items));
    }
    hashes.push_back(record_digest.value());
  }
  const auto mismatch = batch_field_mismatch(m, records, hashes);
  items.push_back(mismatch.has_value() ? batch_item(subject, "batch_fields", Status::failed,
                                                    ReasonCode::field_mismatch, *mismatch)
                                       : batch_item(subject, "batch_fields", Status::verified,
                                                    ReasonCode::fields_match, ""));
  auto root = merkle_root(hashes);
  if (!root) {
    return Result<std::vector<VerificationItem>>::failure(std::move(root).error());
  }
  items.push_back(
      root.value() == m.merkle_root
          ? batch_item(subject, "merkle_root", Status::verified, ReasonCode::root_matches, "")
          : batch_item(subject, "merkle_root", Status::failed, ReasonCode::root_mismatch,
                       "the records do not give the signed root"));
  return Result<std::vector<VerificationItem>>::success(std::move(items));
}

Result<VerificationItem> verify_record_in_batch(const BatchManifest& manifest,
                                                const Sha256Digest& content_hash,
                                                const InclusionProof& proof, std::string subject) {
  using Status = VerificationStatus;
  if (manifest.record_count < 1 ||
      proof.tree_size != static_cast<std::uint64_t>(manifest.record_count)) {
    return Result<VerificationItem>::success(
        VerificationItem{std::move(subject), "batch_inclusion", Status::failed,
                         ReasonCode::inclusion_invalid, "tree_size differs from record_count"});
  }
  auto included = verify_inclusion(content_hash, proof, manifest.merkle_root);
  if (!included) {
    return Result<VerificationItem>::failure(std::move(included).error());
  }
  return Result<VerificationItem>::success(
      included.value() ? VerificationItem{std::move(subject), "batch_inclusion", Status::verified,
                                          ReasonCode::inclusion_valid, ""}
                       : VerificationItem{std::move(subject), "batch_inclusion", Status::failed,
                                          ReasonCode::inclusion_invalid,
                                          "the path does not lead to the signed merkle_root"});
}

}  // namespace agentforge::evidence
