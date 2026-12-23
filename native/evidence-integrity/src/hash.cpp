#include "agentforge/evidence/hash.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <utility>

#include <openssl/evp.h>

namespace agentforge::evidence {
namespace {

constexpr std::string_view kHashPrefix = "sha256:";

struct DigestContextDeleter {
  void operator()(EVP_MD_CTX* context) const noexcept { EVP_MD_CTX_free(context); }
};
using DigestContext = std::unique_ptr<EVP_MD_CTX, DigestContextDeleter>;

void append_u32be(Bytes& out, std::uint32_t value) {
  for (int shift = 24; shift >= 0; shift -= 8) {
    out.push_back(static_cast<std::uint8_t>((value >> static_cast<unsigned>(shift)) & 0xFFU));
  }
}

void append_u64be(Bytes& out, std::uint64_t value) {
  for (int shift = 56; shift >= 0; shift -= 8) {
    out.push_back(static_cast<std::uint8_t>((value >> static_cast<unsigned>(shift)) & 0xFFU));
  }
}

Bytes frame_prefix(std::string_view tag, std::uint64_t message_length) {
  Bytes prefix;
  prefix.reserve(4 + tag.size() + 8);
  append_u32be(prefix, static_cast<std::uint32_t>(tag.size()));
  const ByteView tag_bytes = as_bytes(tag);
  prefix.insert(prefix.end(), tag_bytes.begin(), tag_bytes.end());
  append_u64be(prefix, message_length);
  return prefix;
}

DigestContext new_sha256_context() {
  DigestContext context(EVP_MD_CTX_new());
  if (context == nullptr || EVP_DigestInit_ex(context.get(), EVP_sha256(), nullptr) != 1) {
    return nullptr;
  }
  return context;
}

}  // namespace

std::string Sha256Digest::to_string() const { return std::string(kHashPrefix) + to_hex(view()); }

Result<Sha256Digest> parse_hash_string(std::string_view text) {
  if (text.size() != kHashPrefix.size() + 2 * Sha256Digest::kSize ||
      text.substr(0, kHashPrefix.size()) != kHashPrefix) {
    return fail<Sha256Digest>(ErrorCode::invalid_hash_string, "expected sha256:<64 hex>");
  }
  auto bytes = from_hex(text.substr(kHashPrefix.size()));
  if (!bytes) {
    return fail<Sha256Digest>(ErrorCode::invalid_hash_string, "expected lowercase hex");
  }
  Sha256Digest digest;
  std::copy(bytes.value().begin(), bytes.value().end(), digest.bytes.begin());
  return Result<Sha256Digest>::success(digest);
}

std::string_view tag_string(HashTag tag) noexcept {
  switch (tag) {
    case HashTag::source_record:
      return "agentforge/evidence/v1/source-record";
    case HashTag::envelope:
      return "agentforge/evidence/v1/envelope";
    case HashTag::merkle_leaf:
      return "agentforge/evidence/v1/merkle-leaf";
    case HashTag::merkle_node:
      return "agentforge/evidence/v1/merkle-node";
    case HashTag::batch_manifest:
      return "agentforge/evidence/v1/batch-manifest";
    case HashTag::checkpoint:
      return "agentforge/evidence/v1/checkpoint";
    case HashTag::raw_object:
      return "agentforge/evidence/v1/raw-object";
    case HashTag::ledger_entry:
      return "agentforge/evidence/v1/ledger-entry";
    case HashTag::custody_record:
      return "agentforge/evidence/v1/custody-record";
    case HashTag::export_manifest:
      return "agentforge/evidence/v1/export-manifest";
    case HashTag::key_id:
      return "agentforge/evidence/v1/key-id";
    case HashTag::case_scope:
      return "agentforge/evidence/v1/case-scope";
    case HashTag::access_query:
      return "agentforge/evidence/v1/access-query";
    case HashTag::log_genesis:
      return "agentforge/evidence/v1/log-genesis";
    case HashTag::ledger_entry_body:
      return "agentforge/evidence/v1/ledger-entry-body";
    case HashTag::custody_entry:
      return "agentforge/evidence/v1/custody-entry";
    case HashTag::rejection_record:
      return "agentforge/evidence/v1/rejection-record";
    case HashTag::rejection_entry:
      return "agentforge/evidence/v1/rejection-entry";
    case HashTag::registry_event:
      return "agentforge/evidence/v1/registry-event";
    case HashTag::registry_entry:
      return "agentforge/evidence/v1/registry-entry";
  }
  return "agentforge/evidence/v1/unknown";
}

std::string_view tag_string(SignatureTag tag) noexcept {
  switch (tag) {
    case SignatureTag::batch_manifest:
      return "agentforge/evidence/v1/sig/batch-manifest";
    case SignatureTag::checkpoint:
      return "agentforge/evidence/v1/sig/checkpoint";
    case SignatureTag::custody_record:
      return "agentforge/evidence/v1/sig/custody-record";
    case SignatureTag::export_manifest:
      return "agentforge/evidence/v1/sig/export-manifest";
    case SignatureTag::access_request:
      return "agentforge/evidence/v1/sig/access-request";
    case SignatureTag::registry_event:
      return "agentforge/evidence/v1/sig/registry-event";
  }
  return "agentforge/evidence/v1/sig/unknown";
}

Bytes framed_message(std::string_view tag, ByteView message) {
  Bytes framed = frame_prefix(tag, message.size());
  framed.insert(framed.end(), message.begin(), message.end());
  return framed;
}

Result<Sha256Digest> tagged_hash(HashTag tag, ByteView message) {
  auto hasher = TaggedHasher::start(tag, message.size());
  if (!hasher) {
    return Result<Sha256Digest>::failure(std::move(hasher).error());
  }
  auto updated = hasher.value().update(message);
  if (!updated) {
    return Result<Sha256Digest>::failure(std::move(updated).error());
  }
  return hasher.value().finish();
}

Result<Sha256Digest> tagged_hash(HashTag tag, std::string_view message) {
  return tagged_hash(tag, as_bytes(message));
}

struct TaggedHasher::State {
  DigestContext context;
  std::uint64_t expected = 0;
  std::uint64_t supplied = 0;
  bool finished = false;
};

TaggedHasher::TaggedHasher(std::unique_ptr<State> state) : state_(std::move(state)) {}
TaggedHasher::TaggedHasher(TaggedHasher&&) noexcept = default;
TaggedHasher& TaggedHasher::operator=(TaggedHasher&&) noexcept = default;
TaggedHasher::~TaggedHasher() = default;

Result<TaggedHasher> TaggedHasher::start(HashTag tag, std::uint64_t message_length) {
  auto state = std::make_unique<State>();
  state->context = new_sha256_context();
  state->expected = message_length;
  if (state->context == nullptr) {
    return fail<TaggedHasher>(ErrorCode::crypto_error, "SHA-256 context initialization failed");
  }
  const Bytes prefix = frame_prefix(tag_string(tag), message_length);
  if (EVP_DigestUpdate(state->context.get(), prefix.data(), prefix.size()) != 1) {
    return fail<TaggedHasher>(ErrorCode::crypto_error, "SHA-256 update failed");
  }
  return Result<TaggedHasher>::success(TaggedHasher(std::move(state)));
}

Result<void> TaggedHasher::update(ByteView bytes) {
  if (state_ == nullptr || state_->finished) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, "hasher already finished"});
  }
  if (bytes.size() > state_->expected - state_->supplied) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_argument, "more bytes than the declared length"});
  }
  if (!bytes.empty() && EVP_DigestUpdate(state_->context.get(), bytes.data(), bytes.size()) != 1) {
    return Result<void>::failure(Error{ErrorCode::crypto_error, "SHA-256 update failed"});
  }
  state_->supplied += bytes.size();
  return Result<void>::success();
}

Result<Sha256Digest> TaggedHasher::finish() {
  if (state_ == nullptr || state_->finished) {
    return fail<Sha256Digest>(ErrorCode::invalid_argument, "hasher already finished");
  }
  state_->finished = true;
  if (state_->supplied != state_->expected) {
    return fail<Sha256Digest>(ErrorCode::invalid_argument, "fewer bytes than the declared length");
  }
  Sha256Digest digest;
  unsigned int length = 0;
  if (EVP_DigestFinal_ex(state_->context.get(), digest.bytes.data(), &length) != 1 ||
      length != Sha256Digest::kSize) {
    return fail<Sha256Digest>(ErrorCode::crypto_error, "SHA-256 finalization failed");
  }
  return Result<Sha256Digest>::success(digest);
}

}  // namespace agentforge::evidence
