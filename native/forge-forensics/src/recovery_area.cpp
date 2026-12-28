#include "recovery_area.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/object_store.hpp"

namespace agentforge::forensics {
namespace {

using evidence::ledger::LogKind;

constexpr char kSeparator = '-';
constexpr std::string_view kHashPrefix = "sha256:";
constexpr std::array<LogKind, 4> kLogs{LogKind::evidence, LogKind::custody, LogKind::rejections,
                                       LogKind::registry};
constexpr std::array<TailDamage::Kind, 2> kDamages{TailDamage::Kind::partial_line,
                                                   TailDamage::Kind::invalid_line};

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

// "<log>-<damage>-<position>-<64 hex characters>". None of the first three contains a '-'.
[[nodiscard]] std::string name_of(const KeptEnd& end) {
  std::string name(evidence::ledger::to_string(end.log));
  name += kSeparator;
  name += to_string(end.damage);
  name += kSeparator;
  name += evidence::to_decimal(end.position);
  name += kSeparator;
  name += evidence::to_hex(end.hash.view());
  return name;
}

[[nodiscard]] std::optional<KeptEnd> read_name(std::string_view name) {
  const auto hex = name.rfind(kSeparator);
  const auto position = hex == std::string_view::npos ? hex : name.rfind(kSeparator, hex - 1);
  if (position == std::string_view::npos || hex == 0) {
    return std::nullopt;
  }
  const auto number = evidence::parse_decimal_u64(name.substr(position + 1, hex - position - 1));
  const auto hash =
      evidence::parse_hash_string(std::string(kHashPrefix) + std::string(name.substr(hex + 1)));
  if (!number || !hash) {
    return std::nullopt;
  }
  for (const auto log : kLogs) {
    for (const auto damage : kDamages) {
      const KeptEnd end{
          .log = log, .damage = damage, .position = number.value(), .hash = hash.value()};
      if (name_of(end) == name) {
        return end;
      }
    }
  }
  return std::nullopt;
}

}  // namespace

VaultResult<void> RecoveryArea::move_end(const SegmentedLog& log) {
  const auto& damage = log.tail_damage();
  if (!damage.has_value()) {
    return VaultResult<void>::success();
  }
  const auto path = log.segment_path(damage->segment);
  const auto bytes =
      files_->read_range(path, damage->offset, static_cast<std::size_t>(damage->bytes));
  if (!bytes) {
    return pass_on<void>(bytes.error());
  }
  if (bytes.value().size() != damage->bytes) {
    return vault_fail<void>(VaultErrorCode::log_changed, log.options().log_id);
  }
  const auto hash = object_hash(bytes.value());
  if (!hash) {
    return pass_on<void>(hash.error());
  }
  const auto name = name_of({.log = log.options().kind,
                             .damage = damage->kind,
                             .position = log.head().position + 1,
                             .hash = hash.value()});
  auto kept = write_new_file(*files_, directory_, name, bytes.value());
  if (!kept && kept.error().code == VaultErrorCode::already_exists) {
    kept = confirm(name, bytes.value());
  }
  return kept ? files_->truncate_tail(path, damage->offset) : kept;
}

VaultResult<void> RecoveryArea::confirm(const std::string& name, ByteView bytes) {
  const auto path = directory_ + "/" + name;
  const std::string detail = "recovery area: " + name;
  const auto there = read_file_or(*files_, path, bytes.size(), VaultErrorCode::log_corrupt, detail);
  if (!there) {
    return pass_on<void>(there.error());
  }
  if (!std::ranges::equal(there.value(), bytes)) {
    return vault_fail<void>(VaultErrorCode::log_corrupt, detail);
  }
  auto file = files_->open_append(path);
  if (!file) {
    return pass_on<void>(file.error());
  }
  if (auto synced = file.value()->sync(); !synced) {
    return synced;
  }
  return files_->sync_directory(directory_);
}

VaultResult<RecoveryArea::Listing> RecoveryArea::list() const {
  const auto names = files_->list(directory_);
  if (!names) {
    return pass_on<Listing>(names.error());
  }
  Listing listing;
  for (const auto& name : names.value()) {
    auto end = read_name(name);
    if (!end.has_value()) {
      listing.strays.push_back(name);
      continue;
    }
    const auto status = files_->status(directory_ + "/" + name);
    if (!status) {
      return pass_on<Listing>(status.error());
    }
    end->bytes = status.value().size;
    listing.ends.push_back(*end);
  }
  std::ranges::sort(listing.ends, {}, &KeptEnd::position);
  return VaultResult<Listing>::success(std::move(listing));
}

VaultResult<std::optional<std::string>> RecoveryArea::find(
    const evidence::Sha256Digest& hash) const {
  using Name = std::optional<std::string>;
  const auto listing = list();
  if (!listing) {
    return pass_on<Name>(listing.error());
  }
  const auto& ends = listing.value().ends;
  const auto found = std::ranges::find(ends, hash, &KeptEnd::hash);
  return VaultResult<Name>::success(found == ends.end() ? Name() : Name(name_of(*found)));
}

VaultResult<void> RecoveryArea::remove(const std::string& name) const {
  auto removed = files_->remove(directory_ + "/" + name);
  return removed ? files_->sync_directory(directory_) : removed;
}

}  // namespace agentforge::forensics
