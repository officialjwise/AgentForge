#include "agentforge/sensor/signing/batch_signer.hpp"

#include <algorithm>
#include <cstddef>
#include <string_view>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/manifest.hpp"

namespace agentforge::sensor::signing {
namespace {

using evidence::JsonValue;

template <typename T>
[[nodiscard]] Result<T> broken(std::string_view step, const evidence::Error& error) {
  return fail<T>(ErrorCode::internal_error, "batch signing: " + std::string(step) + ": " +
                                                std::string(evidence::to_string(error.code)));
}

[[nodiscard]] bool is_loss_marker(const evidence::SourceRecord& record) {
  const auto* type = record.event.find("lifecycle_type");
  const auto* text = type == nullptr ? nullptr : type->if_string();
  return record.event_type == "sensor.lifecycle" && text != nullptr && *text == "loss_marker";
}

/// The document format is ForgeForensics' (ADR-0040 section 14 names the file path). A sensor must
/// not depend on the vault, so it writes the format itself; a test lets the vault read it.
[[nodiscard]] Result<std::string> encode(const evidence::SignedManifest& manifest,
                                         const std::vector<evidence::SourceRecord>& records,
                                         const std::string& stream_nonce) {
  std::string text;
  const auto add = [&text](const JsonValue& value) {
    const auto line = evidence::canonicalize(value);
    if (line) {
      text += line.value();
      text += '\n';
    }
    return line.has_value();
  };
  bool complete =
      add(JsonValue::object({{"type", "agentforge.signed_batch"},
                             {"version", "1"},
                             {"stream_nonce", stream_nonce},
                             {"signed_manifest", evidence::signed_manifest_to_json(manifest)}}));
  for (const auto& record : records) {
    complete = complete && add(evidence::source_record_to_json(record));
  }
  return complete ? Result<std::string>::success(std::move(text))
                  : fail<std::string>(ErrorCode::internal_error, "batch signing: a document");
}

}  // namespace

Result<std::unique_ptr<BatchSigner>> BatchSigner::open(SigningStore& store, SignerIdentity identity,
                                                       evidence::RandomSource& random,
                                                       evidence::IdGenerator& ids) {
  using Opened = Result<std::unique_ptr<BatchSigner>>;
  auto lock = store.lock();
  if (!lock) {
    return Opened::failure(std::move(lock).error());
  }
  auto key = store.load_key();
  if (!key) {
    return Opened::failure(std::move(key).error());
  }
  auto end = store.load_chain();
  if (!end) {
    return Opened::failure(std::move(end).error());
  }
  const auto& chain = end.value();
  if (chain.has_value() && chain->stream_epoch > 0 && chain->source_id != identity.source_id) {
    return fail<std::unique_ptr<BatchSigner>>(ErrorCode::invalid_state,
                                              "batch signing: the state belongs to another source");
  }
  return Opened::success(std::unique_ptr<BatchSigner>(
      new BatchSigner(store, std::move(lock).value(), std::move(identity), std::move(key).value(),
                      std::move(end).value(), random, ids)));
}

Result<void> BatchSigner::begin(SignedStream stream) {
  if (stream.stream_epoch == 0 || (end_.has_value() && stream.stream_epoch <= end_->stream_epoch)) {
    return fail<void>(ErrorCode::invalid_argument,
                      "batch signing: a stream epoch is used only once");
  }
  chain_.emplace(identity_.source_id, stream.stream_epoch, stream.boot_id);
  previous_ = end_;
  last_manifest_.reset();
  stream_ = std::move(stream);
  return Result<void>::success();
}

Result<SignedBatch> BatchSigner::sign(const std::vector<EventToSign>& events) {
  if (!stream_.has_value() || !chain_.has_value() || events.empty()) {
    return fail<SignedBatch>(ErrorCode::invalid_argument,
                             "batch signing: no stream, or a batch without events");
  }
  // On a copy, so that a failure leaves the chain as it was.
  auto chain = *chain_;
  std::vector<evidence::SourceRecord> records;
  records.reserve(events.size());
  for (const auto& event : events) {
    auto record = chain.append(event.sequence, event.event_type, event.event, *random_);
    if (!record) {
      return broken<SignedBatch>("a record", record.error());
    }
    records.push_back(std::move(record).value());
  }
  auto batch_id = evidence::new_batch_id(*ids_);
  if (!batch_id) {
    return broken<SignedBatch>("an identifier", batch_id.error());
  }

  evidence::ManifestParameters parameters;
  parameters.batch_id = batch_id.value();
  parameters.source_type = identity_.source_type;
  parameters.collector_id = identity_.collector_id;
  parameters.prev_manifest_hash = last_manifest_;
  if (!last_manifest_.has_value()) {
    if (!previous_.has_value()) {
      parameters.previous_epoch_reason = std::string(evidence::kSourceStateLost);
    } else if (previous_->stream_epoch == 0) {
      parameters.previous_epoch_reason = std::string(evidence::kFirstEpochOfSource);
    } else {
      parameters.previous_epoch =
          evidence::PreviousEpoch{.stream_epoch = previous_->stream_epoch,
                                  .last_sequence = previous_->last_sequence,
                                  .last_record_hash = previous_->last_record_hash};
    }
  }
  parameters.loss_marker_count = std::ranges::count_if(records, is_loss_marker);
  parameters.collector_version = identity_.collector_version;
  parameters.collector_binary_digest = identity_.collector_binary_digest;
  parameters.config_version = identity_.config_version;
  parameters.key_id = key_.published.key_id;

  auto manifest = evidence::build_manifest(records, std::move(parameters));
  if (!manifest) {
    return broken<SignedBatch>("a manifest", manifest.error());
  }
  const auto hash = evidence::manifest_hash(manifest.value());
  if (!hash) {
    return broken<SignedBatch>("a manifest", hash.error());
  }
  const auto signed_manifest =
      evidence::sign_manifest(std::move(manifest).value(), key_.private_key);
  if (!signed_manifest) {
    return broken<SignedBatch>("a signature", signed_manifest.error());
  }
  auto document = encode(signed_manifest.value(), records, stream_->stream_nonce);
  if (!document) {
    return Result<SignedBatch>::failure(std::move(document).error());
  }

  const auto& stated = signed_manifest.value().manifest;
  ChainEnd end{.source_id = identity_.source_id,
               .stream_epoch = stated.stream_epoch,
               .last_sequence = stated.last_sequence,
               .last_record_hash = stated.last_record_hash};
  if (auto saved = store_->save_chain(end); !saved) {
    return Result<SignedBatch>::failure(std::move(saved).error());
  }
  end_ = std::move(end);
  chain_ = std::move(chain);
  last_manifest_ = hash.value();
  return Result<SignedBatch>::success({.batch_id = std::move(batch_id).value(),
                                       .stream_epoch = stated.stream_epoch,
                                       .first_sequence = stated.first_sequence,
                                       .last_sequence = stated.last_sequence,
                                       .document = std::move(document).value()});
}

}  // namespace agentforge::sensor::signing
