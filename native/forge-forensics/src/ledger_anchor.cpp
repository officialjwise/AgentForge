#include "agentforge/forensics/ledger_anchor.hpp"

#include <algorithm>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"

namespace agentforge::forensics {
namespace {

using evidence::AnchorReceipt;
using evidence::SignedCheckpoint;

constexpr std::string_view kAnchorType = "local_file";
constexpr std::string_view kCheckpointSuffix = ".checkpoint.json";
constexpr std::string_view kReceiptSuffix = ".receipt.json";

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

[[nodiscard]] VaultResult<std::string> canonical_text(const evidence::JsonValue& document) {
  auto text = evidence::canonicalize(document);
  return text ? VaultResult<std::string>::success(std::move(text).value())
              : VaultResult<std::string>::failure(
                    vault_error(VaultErrorCode::internal_error, "anchor file", text.error()));
}

// The document of an anchor file, which is exactly its canonical form.
[[nodiscard]] std::optional<evidence::JsonValue> parse_exact(const std::string& text) {
  auto json = evidence::parse_json(text);
  if (!json) {
    return std::nullopt;
  }
  const auto canonical = evidence::canonicalize(json.value());
  return canonical && canonical.value() == text ? std::optional(std::move(json).value())
                                                : std::nullopt;
}

}  // namespace

VaultResult<std::unique_ptr<LedgerAnchor>> LedgerAnchor::open(VaultFileSystem& files,
                                                              Options options) {
  using Opened = std::unique_ptr<LedgerAnchor>;
  if (options.key == nullptr || options.clock == nullptr) {
    return vault_fail<Opened>(VaultErrorCode::invalid_argument, "anchor options");
  }
  Opened anchor(new LedgerAnchor(files, std::move(options)));
  const auto status = files.status(anchor->directory_);
  if (!status) {
    return pass_on<Opened>(status.error());
  }
  if (!status.value().exists) {
    if (auto created = files.create_directory(anchor->directory_); !created) {
      return pass_on<Opened>(created.error());
    }
    if (auto synced = files.sync_directory(anchor->options_.directory); !synced) {
      return pass_on<Opened>(synced.error());
    }
  } else if (auto safe = check_private_directory(files, anchor->directory_); !safe) {
    return pass_on<Opened>(safe.error());
  }
  return VaultResult<Opened>::success(std::move(anchor));
}

VaultResult<std::optional<std::string>> LedgerAnchor::read_text(const std::string& name) const {
  using Text = std::optional<std::string>;
  const std::string path = directory_ + "/" + name;
  const auto status = files_->status(path);
  if (!status) {
    return pass_on<Text>(status.error());
  }
  if (!status.value().exists) {
    return VaultResult<Text>::success(std::nullopt);
  }
  const auto content = read_file(*files_, path, evidence::kMaxDocumentBytes);
  if (!content) {
    return pass_on<Text>(content.error());
  }
  return VaultResult<Text>::success(std::string(content.value().begin(), content.value().end()));
}

VaultResult<AnchorReceipt> LedgerAnchor::store(const SignedCheckpoint& checkpoint) {
  using Stored = VaultResult<AnchorReceipt>;
  const auto hash = evidence::checkpoint_hash(checkpoint.checkpoint);
  if (!hash) {
    return Stored::failure(
        vault_error(VaultErrorCode::invalid_argument, "checkpoint", hash.error()));
  }
  const auto text = canonical_text(evidence::signed_checkpoint_to_json(checkpoint));
  if (!text) {
    return pass_on<AnchorReceipt>(text.error());
  }
  const auto position = std::to_string(checkpoint.checkpoint.position);
  const std::string checkpoint_name = position + std::string(kCheckpointSuffix);
  const std::string receipt_name = position + std::string(kReceiptSuffix);
  const auto held = read_text(checkpoint_name);
  if (!held) {
    return pass_on<AnchorReceipt>(held.error());
  }
  if (const auto& held_text = held.value(); !held_text.has_value()) {
    if (auto written =
            write_new_file(*files_, directory_, checkpoint_name, evidence::as_bytes(text.value()));
        !written) {
      return pass_on<AnchorReceipt>(written.error());
    }
  } else if (*held_text != text.value()) {
    return vault_fail<AnchorReceipt>(VaultErrorCode::anchor_invalid,
                                     "another checkpoint is anchored at " + position);
  }

  const auto held_receipt = read_text(receipt_name);
  if (!held_receipt) {
    return pass_on<AnchorReceipt>(held_receipt.error());
  }
  if (const auto& receipt_text = held_receipt.value(); receipt_text.has_value()) {
    const auto json = parse_exact(*receipt_text);
    auto receipt = json.has_value() ? evidence::decode_anchor_receipt(*json)
                                    : evidence::Result<AnchorReceipt>::failure(evidence::Error{});
    if (!receipt || receipt.value().checkpoint_hash != hash.value() ||
        receipt.value().anchor_type != kAnchorType || receipt.value().independent) {
      return vault_fail<AnchorReceipt>(VaultErrorCode::anchor_invalid,
                                       "the receipt at " + position + " is altered");
    }
    return Stored::success(std::move(receipt).value());
  }
  AnchorReceipt receipt{.checkpoint_hash = hash.value(),
                        .anchor_type = std::string(kAnchorType),
                        .location = options_.tenant_id + "/" + checkpoint_name,
                        .anchored_utc = options_.clock->now_utc(),
                        .independent = false};
  const auto receipt_text = canonical_text(evidence::anchor_receipt_to_json(receipt));
  if (!receipt_text) {
    return pass_on<AnchorReceipt>(receipt_text.error());
  }
  if (auto written = write_new_file(*files_, directory_, receipt_name,
                                    evidence::as_bytes(receipt_text.value()));
      !written) {
    return pass_on<AnchorReceipt>(written.error());
  }
  return Stored::success(std::move(receipt));
}

evidence::Result<AnchorReceipt> LedgerAnchor::anchor(const SignedCheckpoint& checkpoint) {
  auto stored = store(checkpoint);
  if (stored) {
    return evidence::Result<AnchorReceipt>::success(std::move(stored).value());
  }
  return evidence::Result<AnchorReceipt>::failure(error_of_anchor(stored.error()));
}

evidence::Error LedgerAnchor::error_of_anchor(const VaultError& error) {
  return {error.code == VaultErrorCode::anchor_invalid ? evidence::ErrorCode::anchor_rejected
                                                       : evidence::ErrorCode::io_error,
          error.detail};
}

VaultResult<std::optional<AnchoredCheckpoint>> LedgerAnchor::newest() {
  using Newest = std::optional<AnchoredCheckpoint>;
  const auto names = files_->list(directory_);
  if (!names) {
    return pass_on<Newest>(names.error());
  }
  std::uint64_t highest = 0;
  for (const std::string_view name : names.value()) {
    if (name.ends_with(kCheckpointSuffix)) {
      const auto position =
          evidence::parse_decimal_u64(name.substr(0, name.size() - kCheckpointSuffix.size()));
      highest = position ? std::max(highest, position.value()) : highest;
    }
  }
  if (highest == 0) {
    return VaultResult<Newest>::success(std::nullopt);
  }
  const auto invalid = [highest](std::string_view what) {
    return vault_fail<Newest>(
        VaultErrorCode::anchor_invalid,
        "the checkpoint anchored at " + std::to_string(highest) + ": " + std::string(what));
  };
  const auto read = read_text(std::to_string(highest) + std::string(kCheckpointSuffix));
  if (!read) {
    return pass_on<Newest>(read.error());
  }
  const auto& text = read.value();
  const auto json = text.has_value() ? parse_exact(*text) : std::nullopt;
  if (!json.has_value()) {
    return invalid("not a canonical document");
  }
  auto decoded = evidence::decode_signed_checkpoint(*json);
  if (!decoded) {
    return invalid("not a checkpoint");
  }
  const auto& checkpoint = decoded.value().checkpoint;
  const auto& signature = decoded.value().signature;
  if (checkpoint.ledger_id != options_.ledger_id || checkpoint.position != highest ||
      checkpoint.key_id != options_.key->key_id || signature.key_id != checkpoint.key_id) {
    return invalid("not one of this ledger");
  }
  const auto canonical = evidence::canonical_checkpoint(checkpoint);
  const auto hash = evidence::checkpoint_hash(checkpoint);
  const auto value = evidence::from_base64url(signature.value);
  if (!canonical || !hash || !value) {
    return invalid("not a checkpoint");
  }
  const auto valid = evidence::verify_in_domain(
      options_.key->public_key, evidence::SignatureTag::checkpoint, canonical.value(),
      evidence::ByteView{value.value().data(), value.value().size()});
  if (!valid || !valid.value()) {
    return invalid("its signature is not valid");
  }
  return VaultResult<Newest>::success(
      AnchoredCheckpoint{.checkpoint = std::move(decoded).value(), .hash = hash.value()});
}

}  // namespace agentforge::forensics
