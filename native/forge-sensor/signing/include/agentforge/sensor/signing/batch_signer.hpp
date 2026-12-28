#pragma once

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/signing/signing_store.hpp"

namespace agentforge::sensor::signing {

/// What a manifest says about the collector itself.
struct SignerIdentity {
  std::string collector_id;
  /// The enrolled source. ForgeSensor is its own source.
  std::string source_id;
  /// forge_sensor, or synthetic_fixture for a test source.
  std::string source_type;
  std::optional<std::string> collector_version;
  std::optional<evidence::Sha256Digest> collector_binary_digest;
  std::optional<std::string> config_version;
};

/// One stream: a run of the collector, or a part of it after the boot ID changed.
struct SignedStream {
  std::string boot_id;
  std::uint64_t stream_epoch = 0;
  /// 32 hexadecimal digits, drawn for each run.
  std::string stream_nonce;
};

/// An event with the number the pipeline gave it.
struct EventToSign {
  std::uint64_t sequence = 0;
  std::string event_type;
  evidence::JsonValue event;
};

struct SignedBatch {
  std::string batch_id;
  std::uint64_t stream_epoch = 0;
  std::uint64_t first_sequence = 0;
  std::uint64_t last_sequence = 0;
  /// agentforge.signed_batch 1 as JSON Lines: what a vault ingests. Never changed afterwards, so a
  /// second try sends the same bytes.
  std::string document;
};

/// Turns events into signed batches: a salted source record for each, chained to the one before,
/// and a signed manifest chained to the last one (ADR-0026).
///
/// The end of the chain is made durable before a batch is returned. If the collector dies between
/// the two, the next epoch names records that nobody received: a reader sees that they are missing.
/// The other order would let the next epoch deny records that did arrive, and that looks like
/// tampering.
///
/// Not thread-safe.
class BatchSigner {
 public:
  /// Takes the lock of the store and keeps it, then loads the key and the end of the last chain. So
  /// two signers never continue one chain, and no key is replaced under a signer. The store, the
  /// random source and the identifiers must outlive the signer.
  [[nodiscard]] static Result<std::unique_ptr<BatchSigner>> open(SigningStore& store,
                                                                 SignerIdentity identity,
                                                                 evidence::RandomSource& random,
                                                                 evidence::IdGenerator& ids);

  /// Begins a stream. invalid_argument unless its epoch is above every one signed before: two
  /// chains under one epoch would contradict each other.
  [[nodiscard]] Result<void> begin(SignedStream stream);

  /// Signs these events as one batch: at least one, in order, above every number signed before in
  /// the stream. After a failure nothing was signed, and the chain is where it was.
  [[nodiscard]] Result<SignedBatch> sign(const std::vector<EventToSign>& events);

  [[nodiscard]] const PublicSigningKey& key() const noexcept { return key_.published; }

 private:
  BatchSigner(SigningStore& store, std::unique_ptr<spool::FileLock> lock, SignerIdentity identity,
              SigningKey key, std::optional<ChainEnd> end, evidence::RandomSource& random,
              evidence::IdGenerator& ids)
      : store_(&store),
        lock_(std::move(lock)),
        identity_(std::move(identity)),
        key_(std::move(key)),
        end_(std::move(end)),
        random_(&random),
        ids_(&ids) {}

  SigningStore* store_;
  std::unique_ptr<spool::FileLock> lock_;
  SignerIdentity identity_;
  SigningKey key_;
  /// Of the last chain. nullopt: its record was lost.
  std::optional<ChainEnd> end_;
  evidence::RandomSource* random_;
  evidence::IdGenerator* ids_;

  std::optional<SignedStream> stream_;
  std::optional<evidence::RecordChainBuilder> chain_;
  /// What the first manifest of the stream says about the epoch before.
  std::optional<ChainEnd> previous_;
  /// Of the stream. nullopt before its first batch.
  std::optional<evidence::Sha256Digest> last_manifest_;
};

}  // namespace agentforge::sensor::signing
