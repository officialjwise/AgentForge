#pragma once

#include <cstdint>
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

/// The directory of one collector's signing state. The file system must outlive the store.
class SigningStore {
 public:
  SigningStore(std::string directory, spool::SpoolFileSystem& files)
      : directory_(std::move(directory)), files_(&files) {}

  /// Makes the directory, a new key and an empty chain. invalid_state when there is a key already:
  /// a key is replaced only by rotate_key().
  [[nodiscard]] Result<PublicSigningKey> create_key(evidence::RandomSource& random,
                                                    const evidence::UtcTime& now);
  /// Replaces the key. From here on the old one signs nothing; the vault still has to be told to
  /// retire it. The chain goes on: the next manifest names the last one, whoever signed it.
  struct Rotation {
    PublicSigningKey retired;
    PublicSigningKey active;
  };
  [[nodiscard]] Result<Rotation> rotate_key(evidence::RandomSource& random,
                                            const evidence::UtcTime& now);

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

  std::string directory_;
  spool::SpoolFileSystem* files_;
};

}  // namespace agentforge::sensor::signing
