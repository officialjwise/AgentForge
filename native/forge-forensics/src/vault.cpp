#include "agentforge/forensics/vault.hpp"

#include <array>
#include <chrono>
#include <cstddef>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"

namespace agentforge::forensics {
namespace {

using evidence::KeyPurpose;
using evidence::KeyStatus;
using evidence::Sha256Digest;

constexpr std::size_t kMaxFormatBytes = 64;
constexpr std::size_t kMaxConfigBytes = 16'384;
constexpr std::size_t kMaxPolicyBytes = 16'384;
constexpr std::string_view kFormatName = "agentforge-dev-vault/";
constexpr std::chrono::milliseconds kLockTimeout{5'000};
constexpr std::string_view kInitDecision = "ADR-0040";

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

// "/a/b" of "/a/b/c", and "/" of "/a".
[[nodiscard]] std::string parent_of(std::string_view path) {
  const auto slash = path.rfind('/');
  return slash == 0 ? "/" : std::string(path.substr(0, slash));
}

[[nodiscard]] std::string join(std::string_view directory, std::string_view name) {
  std::string path(directory);
  if (!path.ends_with('/')) {
    path += '/';
  }
  path += name;
  return path;
}

// The path with every symbolic link of its parent resolved, so that two spellings of one directory
// compare as equal.
[[nodiscard]] VaultResult<std::string> settle(VaultFileSystem& files, const std::string& path) {
  if (path.size() < 2 || path.front() != '/' || path.back() == '/') {
    return vault_fail<std::string>(VaultErrorCode::invalid_argument, "a path is not absolute");
  }
  auto parent = files.resolve(parent_of(path));
  if (!parent) {
    return vault_fail<std::string>(VaultErrorCode::not_found,
                                   "the parent directory does not exist: " + parent_of(path));
  }
  return VaultResult<std::string>::success(
      join(parent.value(), std::string_view(path).substr(path.rfind('/') + 1)));
}

[[nodiscard]] VaultResult<void> refuse_git_checkout(VaultFileSystem& files, std::string directory) {
  while (true) {
    const auto status = files.status(join(directory, ".git"));
    if (!status) {
      return pass_on<void>(status.error());
    }
    if (status.value().exists) {
      return vault_fail<void>(VaultErrorCode::unsafe_path,
                              "inside a Git working tree: " + directory);
    }
    if (directory == "/") {
      return VaultResult<void>::success();
    }
    directory = parent_of(directory);
  }
}

// Creates the directory, or accepts one that is empty, private and owned by this user.
[[nodiscard]] VaultResult<void> take_empty_directory(VaultFileSystem& files,
                                                     const std::string& path) {
  const auto status = files.status(path);
  if (!status) {
    return pass_on<void>(status.error());
  }
  if (!status.value().exists) {
    if (auto created = files.create_directory(path); !created) {
      return created;
    }
    return files.sync_directory(parent_of(path));
  }
  if (auto safe = check_private_directory(files, path); !safe) {
    return safe;
  }
  const auto names = files.list(path);
  if (!names) {
    return pass_on<void>(names.error());
  }
  return names.value().empty()
             ? VaultResult<void>::success()
             : vault_fail<void>(VaultErrorCode::already_exists, "not empty: " + path);
}

[[nodiscard]] VaultResult<void> check_volume(VaultFileSystem& files, const std::string& path) {
  const auto volume = files.volume(path);
  if (!volume) {
    return pass_on<void>(volume.error());
  }
  return volume.value().supported ? VaultResult<void>::success()
                                  : vault_fail<void>(VaultErrorCode::file_system_unsupported,
                                                     volume.value().type + ": " + path);
}

[[nodiscard]] VaultResult<void> settle_directories(VaultFileSystem& files, InitRequest& request) {
  const std::array<std::string*, 3> paths{&request.root, &request.config.keystore_directory,
                                          &request.config.anchor_directory};
  for (auto* path : paths) {
    auto settled = settle(files, *path);
    if (!settled) {
      return pass_on<void>(settled.error());
    }
    *path = std::move(settled).value();
    if (auto outside = refuse_git_checkout(files, parent_of(*path)); !outside) {
      return outside;
    }
    if (auto supported = check_volume(files, parent_of(*path)); !supported) {
      return supported;
    }
  }
  if (directories_overlap(request.root, request.config.keystore_directory) ||
      directories_overlap(request.root, request.config.anchor_directory)) {
    return vault_fail<void>(VaultErrorCode::unsafe_path,
                            "the vault overlaps the keystore or the anchor directory");
  }
  return validate_config(request.config);
}

[[nodiscard]] std::string policy_file(const Sha256Digest& hash) {
  return evidence::to_hex(hash.view()) + ".json";
}

// Documents are named by their hash, so a second writer of the same document finds it there.
[[nodiscard]] VaultResult<Sha256Digest> store_policy(VaultFileSystem& files,
                                                     const VaultLayout& layout,
                                                     const RetentionPolicy& policy) {
  const auto document = encode_policy(policy);
  if (!document) {
    return pass_on<Sha256Digest>(document.error());
  }
  const auto name = policy_file(document.value().hash);
  const auto written = write_new_file(files, layout.policies(), name,
                                      evidence::as_bytes(document.value().canonical));
  if (!written && written.error().code != VaultErrorCode::already_exists) {
    return pass_on<Sha256Digest>(written.error());
  }
  return VaultResult<Sha256Digest>::success(document.value().hash);
}

[[nodiscard]] Registry::Options registry_options(const VaultLayout& layout,
                                                 const VaultConfig& config, const Keystore& keys) {
  return Registry::Options{.vault_id = config.vault_id,
                           .directory = layout.registry(),
                           .lock_file = layout.registry_lock_file(),
                           .segment_bytes = config.segment_bytes,
                           .lock_timeout = kLockTimeout,
                           .key = &keys.custody};
}

// The first events of every vault: its creation, its own three public keys and its policy.
[[nodiscard]] VaultResult<void> write_first_events(VaultFileSystem& files,
                                                   const VaultLayout& layout,
                                                   const VaultConfig& config,
                                                   const Keystore& keys) {
  const auto hash = config_hash(config);
  if (!hash) {
    return pass_on<void>(hash.error());
  }
  const auto policy = store_policy(files, layout, default_vault_policy());
  if (!policy) {
    return pass_on<void>(policy.error());
  }
  auto registry = Registry::open(files, registry_options(layout, config, keys));
  if (!registry) {
    return pass_on<void>(registry.error());
  }
  const auto now = config.created_at_utc;
  std::vector<RegistryEvent> events{vault_created_event(hash.value())};
  const std::array<std::pair<const VaultKey*, KeyPurpose>, 3> own_keys{
      {{&keys.checkpoint, KeyPurpose::checkpoint_signing},
       {&keys.custody, KeyPurpose::custody_signing},
       {&keys.exports, KeyPurpose::export_signing}}};
  for (const auto& [key, purpose] : own_keys) {
    const auto record = vault_key_record(*key, purpose, config.vault_id, now);
    if (!record) {
      return pass_on<void>(record.error());
    }
    events.push_back(key_registered_event(record.value()));
  }
  events.push_back(policy_changed_event(
      kVaultScope, PolicyVersion{.version = 1, .hash = policy.value(), .effective_from_utc = now},
      std::nullopt));
  const auto actor = vault_actor(config.vault_id);
  const Justification reason{.reason = "vault init", .change_ref = std::string(kInitDecision)};
  for (const auto& event : events) {
    const auto appended = registry.value()->append(
        [&event](const RegistryState&) { return VaultResult<RegistryEvent>::success(event); },
        actor, reason, now);
    if (!appended) {
      return pass_on<void>(appended.error());
    }
  }
  return VaultResult<void>::success();
}

[[nodiscard]] VaultResult<void> check_format(VaultFileSystem& files, const VaultLayout& layout) {
  const auto status = files.status(layout.format_file());
  if (!status) {
    return pass_on<void>(status.error());
  }
  if (!status.value().exists) {
    return vault_fail<void>(VaultErrorCode::vault_incomplete, "VAULT_FORMAT is missing");
  }
  const auto content = read_file(files, layout.format_file(), kMaxFormatBytes);
  if (!content) {
    return vault_fail<void>(VaultErrorCode::vault_format_invalid, "VAULT_FORMAT");
  }
  const std::string text(content.value().begin(), content.value().end());
  if (text == std::string(kVaultFormat) + "\n") {
    return VaultResult<void>::success();
  }
  return vault_fail<void>(text.starts_with(kFormatName) ? VaultErrorCode::vault_format_unsupported
                                                        : VaultErrorCode::vault_format_invalid,
                          "VAULT_FORMAT");
}

[[nodiscard]] VaultResult<evidence::JsonValue> read_json(VaultFileSystem& files,
                                                         const std::string& path,
                                                         std::size_t max_bytes,
                                                         VaultErrorCode code) {
  using Read = VaultResult<evidence::JsonValue>;
  const auto content = read_file(files, path, max_bytes);
  if (!content) {
    return pass_on<evidence::JsonValue>(content.error());
  }
  const std::string text(content.value().begin(), content.value().end());
  auto json = evidence::parse_json(text);
  return json ? Read::success(std::move(json).value())
              : Read::failure(vault_error(code, path, json.error()));
}

// The registry must know exactly the keys the keystore holds, each for its purpose.
[[nodiscard]] VaultResult<void> check_own_keys(const Keystore& keys, const RegistryState& state) {
  const std::array<std::pair<const VaultKey*, KeyPurpose>, 3> own_keys{
      {{&keys.checkpoint, KeyPurpose::checkpoint_signing},
       {&keys.custody, KeyPurpose::custody_signing},
       {&keys.exports, KeyPurpose::export_signing}}};
  for (const auto& [key, purpose] : own_keys) {
    const auto* record = state.key(key->key_id);
    if (record == nullptr || record->purpose != purpose || record->status != KeyStatus::active) {
      return vault_fail<void>(VaultErrorCode::keystore_invalid,
                              "the registry does not have this key as active: " +
                                  std::string(evidence::to_string(purpose)));
    }
  }
  return VaultResult<void>::success();
}

}  // namespace

VaultResult<VaultConfig> init_vault(VaultFileSystem& files, InitRequest request, Sources sources) {
  request.config.created_at_utc = sources.clock->now_utc();
  request.config.sync_mode = files.sync_mode();
  if (auto settled = settle_directories(files, request); !settled) {
    return pass_on<VaultConfig>(settled.error());
  }
  const VaultLayout layout(request.root);
  const auto& config = request.config;
  if (auto taken = take_empty_directory(files, layout.root()); !taken) {
    return pass_on<VaultConfig>(taken.error());
  }
  if (auto works = probe_sync(files, layout.root()); !works) {
    return pass_on<VaultConfig>(works.error());
  }
  for (const auto& directory :
       {layout.config_directory(), layout.registry(), layout.policies(), layout.tenants(),
        layout.unattributed(), layout.unattributed_rejections(), layout.recovery(),
        config.anchor_directory}) {
    if (auto taken = take_empty_directory(files, directory); !taken) {
      return pass_on<VaultConfig>(taken.error());
    }
  }
  const auto keys =
      create_keystore(files, config.keystore_directory, config.vault_id, *sources.random);
  if (!keys) {
    return pass_on<VaultConfig>(keys.error());
  }
  if (auto synced = files.sync_directory(parent_of(config.keystore_directory)); !synced) {
    return pass_on<VaultConfig>(synced.error());
  }
  if (auto written = write_first_events(files, layout, config, keys.value()); !written) {
    return pass_on<VaultConfig>(written.error());
  }
  const auto text = encode_config(config);
  if (!text) {
    return pass_on<VaultConfig>(text.error());
  }
  if (auto written = write_new_file(files, layout.config_directory(), "vault.json",
                                    evidence::as_bytes(text.value()));
      !written) {
    return pass_on<VaultConfig>(written.error());
  }
  const std::string marker = std::string(kVaultFormat) + "\n";
  if (auto written = write_new_file(files, layout.root(), std::string(kVaultFormatFile),
                                    evidence::as_bytes(marker));
      !written) {
    return pass_on<VaultConfig>(written.error());
  }
  return VaultResult<VaultConfig>::success(config);
}

VaultResult<VaultConfig> read_vault_config(VaultFileSystem& files, const std::string& root) {
  const VaultLayout layout(root);
  if (auto safe = check_private_directory(files, root); !safe) {
    return pass_on<VaultConfig>(safe.error());
  }
  if (auto format = check_format(files, layout); !format) {
    return pass_on<VaultConfig>(format.error());
  }
  const auto json =
      read_json(files, layout.config_file(), kMaxConfigBytes, VaultErrorCode::config_invalid);
  if (!json) {
    return pass_on<VaultConfig>(json.error());
  }
  return decode_config(json.value());
}

VaultResult<std::unique_ptr<Vault>> Vault::open(VaultFileSystem& files, const std::string& root,
                                                Sources sources, Tool tool) {
  auto vault = open_without_registry(files, root, sources, std::move(tool));
  if (!vault) {
    return vault;
  }
  if (auto opened = vault.value()->open_registry(); !opened) {
    return pass_on<std::unique_ptr<Vault>>(opened.error());
  }
  return vault;
}

VaultResult<std::unique_ptr<Vault>> Vault::open_without_registry(VaultFileSystem& files,
                                                                 const std::string& root,
                                                                 Sources sources, Tool tool) {
  using Opened = std::unique_ptr<Vault>;
  const auto resolved = files.resolve(root);
  if (!resolved) {
    return pass_on<Opened>(resolved.error());
  }
  VaultLayout layout(resolved.value());
  const auto config = read_vault_config(files, layout.root());
  if (!config) {
    return pass_on<Opened>(config.error());
  }
  if (config.value().sync_mode != files.sync_mode()) {
    return vault_fail<Opened>(VaultErrorCode::invalid_argument, "sync_mode");
  }
  if (auto supported = check_volume(files, layout.root()); !supported) {
    return pass_on<Opened>(supported.error());
  }
  if (auto safe = check_private_directory(files, config.value().anchor_directory); !safe) {
    return pass_on<Opened>(safe.error());
  }
  auto keys = open_keystore(files, config.value().keystore_directory, config.value().vault_id);
  if (!keys) {
    return pass_on<Opened>(keys.error());
  }
  return VaultResult<Opened>::success(
      Opened(new Vault(files, std::move(layout), config.value(), std::move(keys).value(), sources,
                       std::move(tool))));
}

Registry::Options Vault::registry_options() const {
  return forensics::registry_options(layout_, config_, keys_);
}

VaultResult<void> Vault::open_registry() {
  auto registry = Registry::open(*files_, registry_options());
  if (!registry) {
    return pass_on<void>(registry.error());
  }
  if (registry.value()->log().tail_damage().has_value()) {
    return vault_fail<void>(VaultErrorCode::log_tail_damaged, "registry log");
  }
  const auto& state = registry.value()->state();
  const auto hash = config_hash(config_);
  if (!hash) {
    return pass_on<void>(hash.error());
  }
  if (state.configuration_hash() != hash.value()) {
    return vault_fail<void>(VaultErrorCode::config_invalid,
                            "vault.json is not the configuration the registry names");
  }
  if (auto known = check_own_keys(keys_, state); !known) {
    return known;
  }
  registry_ = std::move(registry).value();
  return VaultResult<void>::success();
}

VaultResult<RetentionPolicy> Vault::read_policy(const PolicyVersion& version) const {
  const auto document = read_json(*files_, layout_.policies() + "/" + policy_file(version.hash),
                                  kMaxPolicyBytes, VaultErrorCode::registry_invalid);
  if (!document) {
    return pass_on<RetentionPolicy>(document.error());
  }
  auto policy = decode_policy(document.value());
  if (!policy) {
    return policy;
  }
  const auto encoded = encode_policy(policy.value());
  if (!encoded || encoded.value().hash != version.hash) {
    return vault_fail<RetentionPolicy>(VaultErrorCode::registry_invalid,
                                       "a policy document does not have its hash");
  }
  return policy;
}

VaultResult<PolicyVersion> Vault::set_policy(const RetentionPolicy& policy, const Actor& actor,
                                             const Justification& justification) {
  using Set = VaultResult<PolicyVersion>;
  if (justification.change_ref.empty()) {
    return vault_fail<PolicyVersion>(VaultErrorCode::invalid_argument,
                                     "a policy change needs a change_ref");
  }
  if (auto current = registry_->refresh(); !current) {
    return pass_on<PolicyVersion>(current.error());
  }
  const auto hash = store_policy(*files_, layout_, policy);
  if (!hash) {
    return pass_on<PolicyVersion>(hash.error());
  }
  const auto now = sources_.clock->now_utc();
  PolicyVersion added{.version = 0, .hash = hash.value(), .effective_from_utc = now};
  const auto build = [&](const RegistryState& state) -> VaultResult<RegistryEvent> {
    // A change of the vault's document is checked against every tenant's document in force, and a
    // tenant's against the vault's, so a rule between the two never breaks later.
    const auto check_pair = [&](const PolicyVersion& other) -> VaultResult<void> {
      const auto document = read_policy(other);
      if (!document) {
        return pass_on<void>(document.error());
      }
      return policy.for_vault() ? check_policies(policy, document.value())
                                : check_policies(document.value(), policy);
    };
    std::vector<std::string> others{std::string(kVaultScope)};
    if (policy.for_vault()) {
      others = state.tenants();
    }
    for (const auto& scope : others) {
      const auto& versions = state.policies(scope);
      if (versions.empty()) {
        continue;
      }
      if (auto fits = check_pair(versions.back()); !fits) {
        return pass_on<RegistryEvent>(fits.error());
      }
    }
    const auto& held = state.policies(policy.scope);
    std::optional<Sha256Digest> previous;
    added.version = 1;
    if (!held.empty()) {
      added.version = held.back().version + 1;
      previous = held.back().hash;
    }
    return VaultResult<RegistryEvent>::success(policy_changed_event(policy.scope, added, previous));
  };
  if (const auto stored = registry_->append(build, actor, justification, now); !stored) {
    return pass_on<PolicyVersion>(stored.error());
  }
  return Set::success(added);
}

VaultResult<LogOptions> Vault::log_options(LogKind kind, std::optional<std::string_view> tenant_id,
                                           std::string directory) const {
  const auto id = evidence::ledger::log_id(kind, config_.vault_id, tenant_id);
  if (!id) {
    return VaultResult<LogOptions>::failure(
        vault_error(VaultErrorCode::invalid_argument, "tenant_id", id.error()));
  }
  LogOptions options;
  options.kind = kind;
  options.log_id = id.value();
  options.directory = std::move(directory);
  options.segment_bytes = config_.segment_bytes;
  options.key = evidence::ledger::is_signed(kind) ? &keys_.custody : nullptr;
  return VaultResult<LogOptions>::success(std::move(options));
}

VaultResult<std::unique_ptr<CustodyLedger>> Vault::open_custody(
    std::string_view tenant_id, std::vector<LogHead> known_heads) const {
  using Opened = std::unique_ptr<CustodyLedger>;
  const auto tenant = layout_.tenant(tenant_id);
  if (!tenant) {
    return pass_on<Opened>(tenant.error());
  }
  auto options = log_options(LogKind::custody, tenant_id, tenant.value().custody);
  if (!options) {
    return pass_on<Opened>(options.error());
  }
  options.value().known_heads = std::move(known_heads);
  return CustodyLedger::open(*files_, std::move(options).value(), sources_, tool_);
}

VaultResult<std::unique_ptr<FileLock>> Vault::lock_tenant(std::string_view tenant_id) const {
  const auto tenant = layout_.tenant(tenant_id);
  if (!tenant) {
    return pass_on<std::unique_ptr<FileLock>>(tenant.error());
  }
  return files_->lock(tenant.value().lock_file, kLockTimeout, tool_.name);
}

VaultResult<std::unique_ptr<FileLock>> Vault::lock_cases() const {
  return files_->lock(layout_.cases_lock_file(), kLockTimeout, tool_.name);
}

VaultResult<std::unique_ptr<FileLock>> Vault::lock_unattributed() const {
  return files_->lock(layout_.unattributed_lock_file(), kLockTimeout, tool_.name);
}

}  // namespace agentforge::forensics
