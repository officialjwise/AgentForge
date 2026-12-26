#pragma once

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

/// What a collector keeps to sign its evidence (Phase 2C, FR-FOR-002): one private key, and the
/// end of the last chain it signed. Both are in a private directory of their own, apart from the
/// spool's key and from the TLS key.
namespace agentforge::sensor::signing {

inline constexpr std::string_view kKeyFileName = "batch-signing.key";
inline constexpr std::string_view kChainFileName = "batch-signing.chain";
inline constexpr std::string_view kLockFileName = "batch-signing.lock";
inline constexpr std::uint64_t kMaxStateFileBytes = 4'096;

/// The key as an enrollment needs it. Nothing here is secret.
struct PublicSigningKey {
  std::string key_id;
  /// base64url of the 32 raw bytes.
  std::string public_key;
  std::string created_utc;
};

struct SigningKey {
  PublicSigningKey published;
  evidence::Ed25519PrivateKey private_key;
};

/// Where the last chain ended, so that the next epoch can name it.
struct ChainEnd {
  std::string source_id;
  /// 0: the key was made and nothing was signed yet.
  std::uint64_t stream_epoch = 0;
  std::uint64_t last_sequence = 0;
  evidence::Sha256Digest last_record_hash;

  friend bool operator==(const ChainEnd&, const ChainEnd&) = default;
};

/// What is known about the source when its first key in a directory is made.
enum class SourceHistory : std::uint8_t {
  /// It never signed anything, or the directory still has the end of its last chain.
  none_or_recorded,
  /// It has signed before, and the record of that is gone.
  lost,
};

/// The directory of one collector's signing state. The file system must outlive the store.
class SigningStore {
 public:
  SigningStore(std::string directory, spool::SpoolFileSystem& files)
      : directory_(std::move(directory)), files_(&files) {}

  /// Makes the directory and a new key. A directory without any record of a chain gets an empty
  /// one, unless the history is lost: then the next epoch says so. A record that is there stays as
  /// it is, also a damaged one, because the source did not forget its past when its key was lost.
  /// invalid_state when there is a key already, when a signer runs, or when a history that is there
  /// is said to be lost.
  [[nodiscard]] Result<PublicSigningKey> create_key(
      evidence::RandomSource& random, const evidence::UtcTime& now,
      SourceHistory history = SourceHistory::none_or_recorded);
  /// Replaces the key. invalid_state while a signer runs: it has the old key in its memory and
  /// would go on with it. From here on the old key signs nothing; the vault still has to be told to
  /// retire it. The chain goes on: the next epoch names the end of the last one, whoever signed it.
  struct Rotation {
    PublicSigningKey retired;
    PublicSigningKey active;
  };
  [[nodiscard]] Result<Rotation> rotate_key(evidence::RandomSource& random,
                                            const evidence::UtcTime& now);

  /// Taken by a signer for as long as it lives, and by the two functions above. invalid_state when
  /// somebody has it or when there is no private directory.
  [[nodiscard]] Result<std::unique_ptr<spool::FileLock>> lock();

  /// invalid_state when the key is missing, damaged, open to other users or not a file of this
  /// user. A collector that is to sign does not start without it.
  [[nodiscard]] Result<SigningKey> load_key() const;

  /// nullopt: there is no record of an earlier chain, or it cannot be read. The next epoch then
  /// says that the state was lost, which is true, and never that it is the first one.
  [[nodiscard]] Result<std::optional<ChainEnd>> load_chain() const;
  /// Durable when it returns success. A crash leaves the old or the new record.
  [[nodiscard]] Result<void> save_chain(const ChainEnd& end);

 private:
  [[nodiscard]] std::string path_of(std::string_view name) const;
  [[nodiscard]] Result<void> check_private(const std::string& path, bool directory) const;
  [[nodiscard]] Result<PublicSigningKey> write_new_key(evidence::RandomSource& random,
                                                       const evidence::UtcTime& now);
  [[nodiscard]] Result<void> replace_file(std::string_view name, std::string_view text);
  [[nodiscard]] Result<void> write_and_rename(const std::string& temporary, const std::string& path,
                                              std::string_view text);

  std::string directory_;
  spool::SpoolFileSystem* files_;
};

}  // namespace agentforge::sensor::signing
