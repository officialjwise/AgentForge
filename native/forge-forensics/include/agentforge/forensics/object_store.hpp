#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"

/// Files addressed by the hash of their bytes: batches as received, derived records, quarantined
/// copies (FR-FOR-005, ADR-0040 sections 2 and 5). A stored object is never changed.
namespace agentforge::forensics {

/// H(raw-object, bytes): the address of an object.
[[nodiscard]] VaultResult<evidence::Sha256Digest> object_hash(ByteView bytes);

struct StoredObject {
  evidence::Sha256Digest hash;
  std::uint64_t bytes = 0;

  friend bool operator==(const StoredObject&, const StoredObject&) = default;
};

/// One directory of objects. Not thread-safe: the caller holds the tenant's lock.
class ObjectStore {
 public:
  /// `directory` exists and has a directory named tmp in it.
  ObjectStore(VaultFileSystem& files, std::string directory)
      : files_(&files), directory_(std::move(directory)) {}

  /// Stores the bytes durably: a temporary file, its flush, its move to the address, and the flush
  /// of every directory the move or a creation changed. When the object is already there, its bytes
  /// are compared and flushed again, because an interrupted run may have left it before its flush
  /// (ADR-0040 section 6, point 6). log_corrupt when the bytes there are different.
  [[nodiscard]] VaultResult<StoredObject> put(ByteView bytes, const std::string& temporary_name);

  /// Reads an object and checks it against its address. not_found when it is not there;
  /// log_corrupt when its bytes do not have this hash.
  [[nodiscard]] VaultResult<Bytes> get(const evidence::Sha256Digest& hash,
                                       std::size_t max_bytes) const;
  [[nodiscard]] VaultResult<bool> contains(const evidence::Sha256Digest& hash) const;

  /// Removes one object. Only the explicit, custody-recorded commands of ADR-0040 section 10 call
  /// this; the removal is durable when it returns.
  [[nodiscard]] VaultResult<void> remove(const evidence::Sha256Digest& hash);

  struct Listing {
    std::vector<StoredObject> objects;
    /// Names in tmp/ and anything that is not named like an object, as paths below the store.
    std::vector<std::string> strays;
  };
  /// Every object by name and size, without reading it. For recovery and for the use of storage.
  [[nodiscard]] VaultResult<Listing> list() const;

  [[nodiscard]] std::string path_of(const evidence::Sha256Digest& hash) const;

 private:
  /// The objects of one two-level directory such as "0f/a3".
  [[nodiscard]] VaultResult<void> list_level(const std::string& level, Listing& listing) const;
  [[nodiscard]] VaultResult<void> ensure_directory(const std::string& parent,
                                                   const std::string& directory);
  [[nodiscard]] VaultResult<StoredObject> confirm_existing(ByteView bytes,
                                                           const evidence::Sha256Digest& hash);

  VaultFileSystem* files_;
  std::string directory_;
};

}  // namespace agentforge::forensics
