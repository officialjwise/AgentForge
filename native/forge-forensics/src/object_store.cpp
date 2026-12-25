#include "agentforge/forensics/object_store.hpp"

#include <algorithm>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/layout.hpp"

namespace agentforge::forensics {
namespace {

using evidence::Sha256Digest;

constexpr std::size_t kLevelLength = 2;
constexpr std::string_view kTemporary = "tmp";

[[nodiscard]] bool is_level_name(std::string_view name) {
  return name.size() == kLevelLength && std::ranges::all_of(name, [](char character) {
           return (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f');
         });
}

[[nodiscard]] std::optional<Sha256Digest> digest_of_name(std::string_view name) {
  const auto digest = evidence::parse_hash_string("sha256:" + std::string(name));
  return digest ? std::optional(digest.value()) : std::nullopt;
}

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

}  // namespace

VaultResult<Sha256Digest> object_hash(ByteView bytes) {
  const auto hash = evidence::tagged_hash(evidence::HashTag::raw_object, bytes);
  return hash ? VaultResult<Sha256Digest>::success(hash.value())
              : VaultResult<Sha256Digest>::failure(
                    vault_error(VaultErrorCode::internal_error, "object hash", hash.error()));
}

std::string ObjectStore::path_of(const Sha256Digest& hash) const {
  return directory_ + "/" + object_name(hash).file;
}

VaultResult<void> ObjectStore::ensure_directory(const std::string& parent,
                                                const std::string& directory) {
  const auto status = files_->status(directory);
  if (!status) {
    return pass_on<void>(status.error());
  }
  if (status.value().exists) {
    // An entry seen here may not be durable yet when an earlier run stopped before its flush. The
    // flush below is cheap against losing the object with its directory.
    return status.value().is_directory
               ? files_->sync_directory(parent)
               : vault_fail<void>(VaultErrorCode::unsafe_path, "not a directory: " + directory);
  }
  if (auto created = files_->create_directory(directory); !created) {
    return created;
  }
  return files_->sync_directory(parent);
}

VaultResult<StoredObject> ObjectStore::confirm_existing(ByteView bytes, const Sha256Digest& hash) {
  const auto held = get(hash, bytes.size());
  if (!held || !std::ranges::equal(held.value(), bytes)) {
    return vault_fail<StoredObject>(VaultErrorCode::log_corrupt,
                                    "a stored object does not have the bytes of its address");
  }
  const std::string path = path_of(hash);
  // An interrupted run may have moved the file into place and not flushed the directory. The file
  // itself was flushed before the move.
  const auto parent = path.substr(0, path.rfind('/'));
  if (auto synced = files_->sync_directory(parent); !synced) {
    return pass_on<StoredObject>(synced.error());
  }
  return VaultResult<StoredObject>::success({.hash = hash, .bytes = bytes.size()});
}

VaultResult<StoredObject> ObjectStore::put(ByteView bytes, const std::string& temporary_name) {
  const auto hash = object_hash(bytes);
  if (!hash) {
    return pass_on<StoredObject>(hash.error());
  }
  const auto name = object_name(hash.value());
  const std::string first = directory_ + "/" + name.first_level;
  const std::string second = directory_ + "/" + name.second_level;
  if (auto made = ensure_directory(directory_, first); !made) {
    return pass_on<StoredObject>(made.error());
  }
  if (auto made = ensure_directory(first, second); !made) {
    return pass_on<StoredObject>(made.error());
  }
  const auto held = contains(hash.value());
  if (!held) {
    return pass_on<StoredObject>(held.error());
  }
  if (held.value()) {
    return confirm_existing(bytes, hash.value());
  }
  const std::string temporary = directory_ + "/tmp/" + temporary_name;
  {
    auto file = files_->create_file(temporary);
    if (!file) {
      return pass_on<StoredObject>(file.error());
    }
    if (auto written = file.value()->append(bytes); !written) {
      return pass_on<StoredObject>(written.error());
    }
    if (auto synced = file.value()->sync(); !synced) {
      return pass_on<StoredObject>(synced.error());
    }
  }
  if (auto sealed = files_->seal(temporary); !sealed) {
    return pass_on<StoredObject>(sealed.error());
  }
  if (auto published = files_->publish(temporary, path_of(hash.value())); !published) {
    return pass_on<StoredObject>(published.error());
  }
  if (auto synced = files_->sync_directory(second); !synced) {
    return pass_on<StoredObject>(synced.error());
  }
  return VaultResult<StoredObject>::success({.hash = hash.value(), .bytes = bytes.size()});
}

VaultResult<Bytes> ObjectStore::get(const Sha256Digest& hash, std::size_t max_bytes) const {
  auto content = read_file(*files_, path_of(hash), max_bytes);
  if (!content) {
    return content;
  }
  const auto actual = object_hash(content.value());
  if (!actual) {
    return pass_on<Bytes>(actual.error());
  }
  return actual.value() == hash
             ? std::move(content)
             : vault_fail<Bytes>(VaultErrorCode::log_corrupt,
                                 "a stored object does not have the bytes of its address");
}

VaultResult<bool> ObjectStore::contains(const Sha256Digest& hash) const {
  const auto status = files_->status(path_of(hash));
  if (!status) {
    return pass_on<bool>(status.error());
  }
  if (status.value().exists && !status.value().is_regular) {
    return vault_fail<bool>(VaultErrorCode::unsafe_path, "an object is not a regular file");
  }
  return VaultResult<bool>::success(status.value().exists);
}

VaultResult<void> ObjectStore::remove(const Sha256Digest& hash) {
  const std::string path = path_of(hash);
  if (auto removed = files_->remove(path); !removed) {
    return removed;
  }
  return files_->sync_directory(path.substr(0, path.rfind('/')));
}

VaultResult<void> ObjectStore::list_level(const std::string& level, Listing& listing) const {
  std::string directory = directory_;
  directory.append("/").append(level);
  const auto names = files_->list(directory);
  if (!names) {
    return pass_on<void>(names.error());
  }
  for (const auto& name : names.value()) {
    std::string path = directory;
    path.append("/").append(name);
    const auto digest = digest_of_name(name);
    const auto status = files_->status(path);
    if (!status) {
      return pass_on<void>(status.error());
    }
    // The first four digits of the name are the two levels it lies in.
    const bool in_place = level.size() == 5 && name.starts_with(level.substr(0, 2)) &&
                          name.substr(2).starts_with(level.substr(3));
    if (digest.has_value() && status.value().is_regular && in_place) {
      listing.objects.push_back({.hash = *digest, .bytes = status.value().size});
    } else {
      listing.strays.push_back(path.substr(directory_.size() + 1));
    }
  }
  return VaultResult<void>::success();
}

VaultResult<ObjectStore::Listing> ObjectStore::list() const {
  Listing listing;
  const auto first_level = files_->list(directory_);
  if (!first_level) {
    return pass_on<Listing>(first_level.error());
  }
  for (const auto& first : first_level.value()) {
    if (first != kTemporary && !is_level_name(first)) {
      listing.strays.push_back(first);
      continue;
    }
    std::string below = directory_;
    below.append("/").append(first);
    const auto second_level = files_->list(below);
    if (!second_level) {
      return pass_on<Listing>(second_level.error());
    }
    for (const auto& second : second_level.value()) {
      std::string level = first;
      level.append("/").append(second);
      if (first == kTemporary || !is_level_name(second)) {
        listing.strays.push_back(std::move(level));
      } else if (auto listed = list_level(level, listing); !listed) {
        return pass_on<Listing>(listed.error());
      }
    }
  }
  return VaultResult<Listing>::success(std::move(listing));
}

}  // namespace agentforge::forensics
