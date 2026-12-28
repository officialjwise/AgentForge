#include "agentforge/sensor/signing/signing_store.hpp"

#include <algorithm>
#include <array>
#include <initializer_list>
#include <optional>
#include <span>

#include <openssl/crypto.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"

namespace agentforge::sensor::signing {
namespace {

using evidence::JsonValue;

constexpr std::uint32_t kGroupOrOther = 0077;
constexpr std::string_view kKeyHeader = "agentforge.sensor.batch-signing-key.v1";
constexpr std::string_view kChainType = "agentforge.sensor.batch_signing_chain";
constexpr std::string_view kVersion = "1";

template <typename T>
[[nodiscard]] Result<T> refused(std::string what) {
  return fail<T>(ErrorCode::invalid_state, "batch signing: " + std::move(what));
}
/// The library's code says enough. Its detail never holds key material.
template <typename T>
[[nodiscard]] Result<T> broken(std::string_view step, const evidence::Error& error) {
  return fail<T>(ErrorCode::internal_error, "batch signing: " + std::string(step) + ": " +
                                                std::string(evidence::to_string(error.code)));
}

/// Wipes a secret when it goes out of scope.
class Wiped {
 public:
  explicit Wiped(std::span<std::uint8_t> bytes) : bytes_(bytes) {}
  explicit Wiped(std::string& text)
      : bytes_(reinterpret_cast<std::uint8_t*>(text.data()),  // NOLINT(*-reinterpret-cast)
               text.size()) {}
  Wiped(const Wiped&) = delete;
  Wiped& operator=(const Wiped&) = delete;
  Wiped(Wiped&&) = delete;
  Wiped& operator=(Wiped&&) = delete;
  ~Wiped() { OPENSSL_cleanse(bytes_.data(), bytes_.size()); }

 private:
  std::span<std::uint8_t> bytes_;
};

/// The four lines of a key file: header, key_id, time and seed. Views, so that nothing is copied.
using KeyLines = std::array<std::string_view, 4>;
[[nodiscard]] std::optional<KeyLines> lines_of(std::string_view text) {
  KeyLines lines;
  for (auto& line : lines) {
    const auto end = text.find('\n');
    if (end == std::string_view::npos) {
      return std::nullopt;
    }
    line = text.substr(0, end);
    text.remove_prefix(end + 1);
  }
  return text.empty() ? std::optional(lines) : std::nullopt;
}

[[nodiscard]] std::string text_of(const JsonValue& value, std::string_view name) {
  const auto* member = value.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

[[nodiscard]] bool is_document(const JsonValue& value, std::string_view type,
                               std::initializer_list<std::string_view> members) {
  const auto* object = value.if_object();
  return object != nullptr && object->size() == members.size() + 2 &&
         text_of(value, "type") == type && text_of(value, "version") == kVersion &&
         std::ranges::all_of(members,
                             [&](std::string_view name) { return value.find(name) != nullptr; });
}

[[nodiscard]] Result<PublicSigningKey> publish(const evidence::Ed25519PrivateKey& key,
                                               std::string created_utc) {
  const auto public_key = key.public_key();
  if (!public_key) {
    return broken<PublicSigningKey>("the public key", public_key.error());
  }
  auto key_id = evidence::derive_key_id(evidence::kAlgEd25519, public_key.value());
  if (!key_id) {
    return broken<PublicSigningKey>("the key's identifier", key_id.error());
  }
  return Result<PublicSigningKey>::success(
      {.key_id = std::move(key_id).value(),
       .public_key = evidence::to_base64url(public_key.value().raw()),
       .created_utc = std::move(created_utc)});
}

}  // namespace

std::string SigningStore::path_of(std::string_view name) const {
  return directory_ + "/" + std::string(name);
}

Result<void> SigningStore::check_private(const std::string& path, bool directory) const {
  const auto status = files_->status(path);
  if (!status) {
    return Result<void>::failure(status.error());
  }
  const auto& found = status.value();
  if (!found.exists || (directory ? !found.is_directory : !found.is_regular)) {
    return refused<void>("'" + path + "' is not a " + (directory ? "directory" : "file"));
  }
  if (!found.owned_by_process_user || (found.permissions & kGroupOrOther) != 0) {
    return refused<void>("'" + path + "' is open to other users");
  }
  return Result<void>::success();
}

Result<void> SigningStore::replace_file(std::string_view name, std::string_view text) {
  const auto path = path_of(name);
  const auto temporary = path + ".tmp";
  auto written = write_and_rename(temporary, path, text);
  if (!written) {
    // It can hold a part of a key. When this fails too, the next try overwrites it.
    static_cast<void>(files_->remove(temporary));
    return written;
  }
  return files_->sync_directory(directory_);
}

Result<void> SigningStore::write_and_rename(const std::string& temporary, const std::string& path,
                                            std::string_view text) {
  auto file = files_->create_file(temporary, spool::CreateMode::truncate);
  if (!file) {
    return Result<void>::failure(file.error());
  }
  const auto bytes = evidence::as_bytes(text);
  if (auto written = file.value()->append(bytes); !written) {
    return written;
  }
  if (auto synced = file.value()->sync(); !synced) {
    return synced;
  }
  if (auto closed = file.value()->close(); !closed) {
    return closed;
  }
  return files_->rename(temporary, path);
}

Result<std::unique_ptr<spool::FileLock>> SigningStore::lock() {
  using Locked = Result<std::unique_ptr<spool::FileLock>>;
  if (auto checked = check_private(directory_, true); !checked) {
    return Locked::failure(checked.error());
  }
  auto taken = files_->try_lock(path_of(kLockFileName));
  if (!taken && taken.error().code == ErrorCode::invalid_state) {
    return refused<std::unique_ptr<spool::FileLock>>("a collector or another tool uses '" +
                                                     directory_ + "'; stop it first");
  }
  return taken;
}

Result<PublicSigningKey> SigningStore::write_new_key(evidence::RandomSource& random,
                                                     const evidence::UtcTime& now) {
  std::array<std::uint8_t, evidence::kEd25519KeySize> seed{};
  const Wiped wiped_seed(seed);
  if (auto filled = random.fill(seed); !filled) {
    return broken<PublicSigningKey>("randomness", filled.error());
  }
  const auto key = evidence::Ed25519PrivateKey::from_seed(seed);
  if (!key) {
    return broken<PublicSigningKey>("the key", key.error());
  }
  auto published = publish(key.value(), evidence::format_utc(now));
  if (!published) {
    return published;
  }
  auto encoded = evidence::to_base64url(seed);
  const Wiped wiped_encoded(encoded);
  // Lines and not JSON: a JSON value would leave copies of the seed that nothing wipes. The size is
  // reserved first, so that growing the text leaves none either.
  std::string text;
  text.reserve(kMaxStateFileBytes);
  for (const std::string_view line :
       {kKeyHeader, std::string_view(published.value().key_id),
        std::string_view(published.value().created_utc), std::string_view(encoded)}) {
    text += line;
    text += '\n';
  }
  const Wiped wiped_text(text);
  if (auto written = replace_file(kKeyFileName, text); !written) {
    return Result<PublicSigningKey>::failure(written.error());
  }
  return published;
}

Result<PublicSigningKey> SigningStore::create_key(evidence::RandomSource& random,
                                                  const evidence::UtcTime& now,
                                                  SourceHistory history) {
  using Created = Result<PublicSigningKey>;
  if (auto made = files_->create_private_directory(directory_); !made) {
    return Created::failure(made.error());
  }
  const auto held = lock();
  if (!held) {
    return Created::failure(held.error());
  }
  const auto key = files_->status(path_of(kKeyFileName));
  if (!key) {
    return Created::failure(key.error());
  }
  if (key.value().exists) {
    return refused<PublicSigningKey>("there is a key already; rotate it instead");
  }
  const auto chain = files_->status(path_of(kChainFileName));
  if (!chain) {
    return Created::failure(chain.error());
  }
  if (history == SourceHistory::lost) {
    if (chain.value().exists) {
      return refused<PublicSigningKey>("there is a record of the last chain, so it is not lost");
    }
  } else if (!chain.value().exists) {
    // Before the key. A key without a chain says that the history was lost.
    if (auto saved = save_chain({}); !saved) {
      return Created::failure(saved.error());
    }
  }
  return write_new_key(random, now);
}

Result<SigningStore::Rotation> SigningStore::rotate_key(evidence::RandomSource& random,
                                                        const evidence::UtcTime& now) {
  const auto held = lock();
  if (!held) {
    return Result<Rotation>::failure(held.error());
  }
  auto old = load_key();
  if (!old) {
    return Result<Rotation>::failure(old.error());
  }
  auto active = write_new_key(random, now);
  if (!active) {
    return Result<Rotation>::failure(active.error());
  }
  return Result<Rotation>::success(
      {.retired = std::move(old).value().published, .active = std::move(active).value()});
}

Result<SigningKey> SigningStore::load_key() const {
  using Loaded = Result<SigningKey>;
  const auto path = path_of(kKeyFileName);
  if (auto checked = check_private(directory_, true); !checked) {
    return Loaded::failure(checked.error());
  }
  if (auto checked = check_private(path, false); !checked) {
    return Loaded::failure(checked.error());
  }
  auto bytes = files_->read_file(path, kMaxStateFileBytes);
  if (!bytes) {
    return Loaded::failure(bytes.error());
  }
  const Wiped wiped_bytes(bytes.value());
  const auto lines = lines_of(std::string_view(
      reinterpret_cast<const char*>(bytes.value().data()),  // NOLINT(*-reinterpret-cast)
      bytes.value().size()));
  if (!lines.has_value() || lines->at(0) != kKeyHeader) {
    return refused<SigningKey>("'" + path + "' does not hold a key");
  }
  auto seed = evidence::from_base64url(lines->at(3));
  if (!seed || seed.value().size() != evidence::kEd25519KeySize) {
    return refused<SigningKey>("'" + path + "' does not hold a key");
  }
  const Wiped wiped_seed(seed.value());
  auto key = evidence::Ed25519PrivateKey::from_seed(seed.value());
  if (!key) {
    return broken<SigningKey>("the key", key.error());
  }
  auto published = publish(key.value(), std::string(lines->at(2)));
  if (!published) {
    return Loaded::failure(published.error());
  }
  if (published.value().key_id != lines->at(1)) {
    return refused<SigningKey>("'" + path + "' holds another key than it names");
  }
  return Loaded::success(
      {.published = std::move(published).value(), .private_key = std::move(key).value()});
}

Result<std::optional<ChainEnd>> SigningStore::load_chain() const {
  using Loaded = Result<std::optional<ChainEnd>>;
  const auto path = path_of(kChainFileName);
  const auto status = files_->status(path);
  if (!status) {
    return Loaded::failure(status.error());
  }
  if (!status.value().exists) {
    return Loaded::success(std::nullopt);
  }
  if (auto checked = check_private(path, false); !checked) {
    return Loaded::failure(checked.error());
  }
  const auto bytes = files_->read_file(path, kMaxStateFileBytes);
  if (!bytes) {
    return Loaded::failure(bytes.error());
  }
  const auto document =
      evidence::parse_json(std::string(bytes.value().begin(), bytes.value().end()));
  if (!document ||
      !is_document(document.value(), kChainType,
                   {"source_id", "stream_epoch", "last_sequence", "last_record_hash"})) {
    return Loaded::success(std::nullopt);
  }
  const auto& value = document.value();
  const auto epoch = evidence::parse_decimal_u64(text_of(value, "stream_epoch"));
  const auto sequence = evidence::parse_decimal_u64(text_of(value, "last_sequence"));
  const auto hash = evidence::parse_hash_string(text_of(value, "last_record_hash"));
  if (!epoch || !sequence || !hash || (epoch.value() == 0) != (sequence.value() == 0)) {
    return Loaded::success(std::nullopt);
  }
  return Loaded::success(ChainEnd{.source_id = text_of(value, "source_id"),
                                  .stream_epoch = epoch.value(),
                                  .last_sequence = sequence.value(),
                                  .last_record_hash = hash.value()});
}

Result<void> SigningStore::save_chain(const ChainEnd& end) {
  const auto text = evidence::canonicalize(
      JsonValue::object({{"type", kChainType},
                         {"version", kVersion},
                         {"source_id", end.source_id},
                         {"stream_epoch", evidence::to_decimal(end.stream_epoch)},
                         {"last_sequence", evidence::to_decimal(end.last_sequence)},
                         {"last_record_hash", end.last_record_hash.to_string()}}));
  if (!text) {
    return broken<void>("the chain", text.error());
  }
  return replace_file(kChainFileName, text.value() + "\n");
}

}  // namespace agentforge::sensor::signing
