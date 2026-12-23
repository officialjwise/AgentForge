#include "agentforge/evidence/ledger/log_entry.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <limits>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "decode.hpp"

namespace agentforge::evidence::ledger {
namespace {

constexpr std::string_view kTenantPrefix = "tnt";
constexpr std::string_view kUnattributed = "unattributed";

struct LogTags {
  HashTag body;
  HashTag entry;
};

LogTags tags_of(LogKind kind) noexcept {
  switch (kind) {
    case LogKind::evidence:
      return {HashTag::ledger_entry_body, HashTag::ledger_entry};
    case LogKind::custody:
      return {HashTag::custody_record, HashTag::custody_entry};
    case LogKind::rejections:
      return {HashTag::rejection_record, HashTag::rejection_entry};
    case LogKind::registry:
      break;
  }
  return {HashTag::registry_event, HashTag::registry_entry};
}

SignatureTag signature_tag_of(LogKind kind) noexcept {
  return kind == LogKind::custody ? SignatureTag::custody_record : SignatureTag::registry_event;
}

std::string_view raw_text(const Sha256Digest& digest) noexcept {
  // The signing and hashing interfaces take text; these are the digest's 32 raw bytes.
  return {reinterpret_cast<const char*>(  // NOLINT(cppcoreguidelines-pro-type-reinterpret-cast)
              digest.bytes.data()),
          digest.bytes.size()};
}

}  // namespace

std::string_view to_string(LogKind kind) noexcept {
  switch (kind) {
    case LogKind::evidence:
      return "evidence";
    case LogKind::custody:
      return "custody";
    case LogKind::rejections:
      return "rejections";
    case LogKind::registry:
      return "registry";
  }
  return "unknown";
}

bool is_signed(LogKind kind) noexcept {
  return kind == LogKind::custody || kind == LogKind::registry;
}

Result<std::string> log_id(LogKind kind, std::string_view vault_id,
                           std::optional<std::string_view> tenant_id) {
  if (vault_id.size() > kMaxVaultIdLength || !detail::is_simple_id(vault_id) ||
      vault_id.find(':') != std::string_view::npos) {
    return fail<std::string>(ErrorCode::invalid_argument, "log_id: invalid vault_id");
  }
  const bool tenant_required = kind == LogKind::evidence || kind == LogKind::custody;
  if ((tenant_required && !tenant_id.has_value()) ||
      (kind == LogKind::registry && tenant_id.has_value())) {
    return fail<std::string>(ErrorCode::invalid_argument,
                             "log_id: a tenant is missing or does not belong here");
  }
  if (tenant_id.has_value() && !parse_id(kTenantPrefix, *tenant_id)) {
    return fail<std::string>(ErrorCode::invalid_argument, "log_id: invalid tenant_id");
  }
  std::string id(to_string(kind));
  id.append(":").append(vault_id);
  if (kind != LogKind::registry) {
    id.append(":").append(tenant_id.value_or(kUnattributed));
  }
  return Result<std::string>::success(std::move(id));
}

Result<Sha256Digest> genesis_hash(std::string_view log_id) {
  if (!detail::is_simple_id(log_id)) {
    return fail<Sha256Digest>(ErrorCode::invalid_argument, "genesis_hash: invalid log identity");
  }
  return tagged_hash(HashTag::log_genesis, log_id);
}

Result<Sha256Digest> body_hash(LogKind kind, const JsonValue& body) {
  auto canonical = canonicalize(body);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(tags_of(kind).body, std::string_view{canonical.value()});
}

Result<Sha256Digest> entry_hash(LogKind kind, const Sha256Digest& prev_entry_hash,
                                const Sha256Digest& body_hash) {
  std::array<std::uint8_t, 2 * Sha256Digest::kSize> joined{};
  std::ranges::copy(prev_entry_hash.bytes, joined.begin());
  std::ranges::copy(body_hash.bytes, joined.begin() + Sha256Digest::kSize);
  return tagged_hash(tags_of(kind).entry, ByteView{joined.data(), joined.size()});
}

Result<LogHead> empty_log(std::string_view log_id) {
  auto genesis = genesis_hash(log_id);
  if (!genesis) {
    return Result<LogHead>::failure(std::move(genesis).error());
  }
  return Result<LogHead>::success(LogHead{0, genesis.value()});
}

Result<LogEntry> next_entry(LogKind kind, std::string_view log_id, const LogHead& head,
                            JsonValue body) {
  if (!detail::is_simple_id(log_id) || body.if_object() == nullptr ||
      head.position == std::numeric_limits<std::uint64_t>::max()) {
    return fail<LogEntry>(ErrorCode::invalid_argument, "next_entry: invalid log, body or position");
  }
  const bool excerpts_exist = kind == LogKind::evidence || kind == LogKind::custody;
  if (excerpts_exist && !has_blinding_value(kind, body)) {
    return fail<LogEntry>(ErrorCode::invalid_argument,
                          "next_entry: the body has no value that hides it when it is elided");
  }
  auto hashed_body = body_hash(kind, body);
  if (!hashed_body) {
    return Result<LogEntry>::failure(std::move(hashed_body).error());
  }
  auto hashed_entry = entry_hash(kind, head.entry_hash, hashed_body.value());
  if (!hashed_entry) {
    return Result<LogEntry>::failure(std::move(hashed_entry).error());
  }
  return Result<LogEntry>::success(LogEntry{std::string(log_id), head.position + 1, head.entry_hash,
                                            hashed_body.value(), hashed_entry.value(),
                                            std::move(body), std::nullopt});
}

Result<LogEntry> sign_entry(LogKind kind, LogEntry entry, const Ed25519PrivateKey& key) {
  if (!is_signed(kind)) {
    return fail<LogEntry>(ErrorCode::invalid_argument, "sign_entry: this log has no signatures");
  }
  auto public_key = key.public_key();
  if (!public_key) {
    return Result<LogEntry>::failure(std::move(public_key).error());
  }
  auto key_id = derive_key_id(kAlgEd25519, public_key.value());
  if (!key_id) {
    return Result<LogEntry>::failure(std::move(key_id).error());
  }
  auto signature = sign_in_domain(key, signature_tag_of(kind), raw_text(entry.entry_hash));
  if (!signature) {
    return Result<LogEntry>::failure(std::move(signature).error());
  }
  entry.signature =
      SignatureValue{std::move(key_id).value(), std::string(kAlgEd25519),
                     to_base64url(ByteView{signature.value().data(), signature.value().size()})};
  return Result<LogEntry>::success(std::move(entry));
}

Result<std::string> encode_entry(LogKind kind, const LogEntry& entry) {
  if (entry.signature.has_value() != is_signed(kind)) {
    return fail<std::string>(ErrorCode::invalid_argument,
                             "encode_entry: a signature is missing or not allowed for this log");
  }
  auto line = JsonValue::object({
      {"entry_version", "1"},
      {"ledger_id", entry.log_id},
      {"position", to_decimal(entry.position)},
      {"prev_entry_hash", entry.prev_entry_hash.to_string()},
      {"body_hash", entry.body_hash.to_string()},
      {"entry_hash", entry.entry_hash.to_string()},
      {"body", entry.body},
  });
  if (entry.signature.has_value()) {
    line.set("signature", signature_to_json(*entry.signature));
  }
  return canonicalize(line);
}

Result<LogEntry> decode_entry(LogKind kind, std::string_view line) {
  auto parsed = parse_json(line);
  if (!parsed) {
    return Result<LogEntry>::failure(std::move(parsed).error());
  }
  const detail::ObjectReader r(parsed.value(), "log_entry");
  auto members =
      is_signed(kind)
          ? r.expect_members({"entry_version", "ledger_id", "position", "prev_entry_hash",
                              "body_hash", "entry_hash", "body", "signature"})
          : r.expect_members({"entry_version", "ledger_id", "position", "prev_entry_hash",
                              "body_hash", "entry_hash", "body"});
  if (!members) {
    return Result<LogEntry>::failure(std::move(members).error());
  }
  auto version = r.string("entry_version");
  if (!version || version.value() != "1") {
    return r.failure<LogEntry>("entry_version", "\"1\"");
  }
  auto id = r.string("ledger_id");
  auto position = r.decimal_u64("position");
  auto previous = r.hash("prev_entry_hash");
  auto body = r.hash("body_hash");
  auto hash = r.hash("entry_hash");
  if (!id || !position || !previous || !body || !hash) {
    return fail<LogEntry>(ErrorCode::invalid_record, "log_entry: a member has the wrong type");
  }
  if (!detail::is_simple_id(id.value()) || position.value() == 0 ||
      r.member("body").if_object() == nullptr) {
    return fail<LogEntry>(ErrorCode::invalid_record,
                          "log_entry: invalid ledger_id, position or body");
  }
  LogEntry entry{std::move(id).value(), position.value(), previous.value(), body.value(),
                 hash.value(),          r.member("body"), std::nullopt};
  if (is_signed(kind)) {
    auto signature = decode_signature(r.member("signature"));
    if (!signature) {
      return Result<LogEntry>::failure(std::move(signature).error());
    }
    entry.signature = std::move(signature).value();
  }
  auto canonical = canonicalize(parsed.value());
  if (!canonical) {
    return Result<LogEntry>::failure(std::move(canonical).error());
  }
  if (canonical.value() != line) {
    return fail<LogEntry>(ErrorCode::invalid_record, "log_entry: not in canonical form");
  }
  return Result<LogEntry>::success(std::move(entry));
}

std::string_view to_string(LinkCheck check) noexcept {
  switch (check) {
    case LinkCheck::ok:
      return "ok";
    case LinkCheck::wrong_log:
      return "wrong_log";
    case LinkCheck::wrong_position:
      return "wrong_position";
    case LinkCheck::chain_break:
      return "chain_break";
    case LinkCheck::body_hash_mismatch:
      return "body_hash_mismatch";
    case LinkCheck::entry_hash_mismatch:
      return "entry_hash_mismatch";
  }
  return "unknown";
}

Result<LinkCheck> check_entry(LogKind kind, std::string_view log_id, const LogHead& head,
                              const LogEntry& entry) {
  using Checked = Result<LinkCheck>;
  if (entry.log_id != log_id) {
    return Checked::success(LinkCheck::wrong_log);
  }
  if (head.position == std::numeric_limits<std::uint64_t>::max() ||
      entry.position != head.position + 1) {
    return Checked::success(LinkCheck::wrong_position);
  }
  if (entry.prev_entry_hash != head.entry_hash) {
    return Checked::success(LinkCheck::chain_break);
  }
  auto hashed_body = body_hash(kind, entry.body);
  if (!hashed_body) {
    return Checked::failure(std::move(hashed_body).error());
  }
  if (hashed_body.value() != entry.body_hash) {
    return Checked::success(LinkCheck::body_hash_mismatch);
  }
  auto hashed_entry = entry_hash(kind, entry.prev_entry_hash, entry.body_hash);
  if (!hashed_entry) {
    return Checked::failure(std::move(hashed_entry).error());
  }
  return Checked::success(
      hashed_entry.value() == entry.entry_hash ? LinkCheck::ok : LinkCheck::entry_hash_mismatch);
}

Result<bool> verify_entry_signature(LogKind kind, const LogEntry& entry, std::string_view key_id,
                                    const Ed25519PublicKey& key) {
  if (!is_signed(kind) || !entry.signature.has_value() || entry.signature->key_id != key_id ||
      entry.signature->alg != kAlgEd25519) {
    return Result<bool>::success(false);
  }
  auto raw = from_base64url(entry.signature->value);
  if (!raw) {
    return Result<bool>::success(false);
  }
  return verify_in_domain(key, signature_tag_of(kind), raw_text(entry.entry_hash),
                          ByteView{raw.value().data(), raw.value().size()});
}

}  // namespace agentforge::evidence::ledger
