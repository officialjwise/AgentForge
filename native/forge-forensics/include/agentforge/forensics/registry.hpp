#pragma once

#include <chrono>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/enrollment.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/segmented_log.hpp"
#include "agentforge/forensics/service_key.hpp"

/// The registry log (ADR-0040 sections 3 and 9): who may submit, which keys count and which policy
/// applies. The log is the only source. What is in force follows from applying its events in order.
namespace agentforge::forensics {

/// One version of a retention policy, as the registry log names it. The document itself is in
/// policies/, under its hash.
struct PolicyVersion {
  std::uint64_t version = 0;
  evidence::Sha256Digest hash;
  evidence::UtcTime effective_from_utc;

  friend bool operator==(const PolicyVersion&, const PolicyVersion&) = default;
};

/// Everything the registry log says. apply() is the one set of rules: an event is refused when it
/// is read for the same reason it would be refused when it is written.
class RegistryState {
 public:
  explicit RegistryState(std::string vault_id) : vault_id_(std::move(vault_id)) {}

  /// Applies the body of the next event. registry_invalid when it breaks a rule; the state is then
  /// unchanged.
  [[nodiscard]] VaultResult<void> apply(const evidence::JsonValue& body);

  /// The hash of the configuration the vault was created with. Unset only for an empty log.
  [[nodiscard]] const std::optional<evidence::Sha256Digest>& configuration_hash() const noexcept {
    return configuration_hash_;
  }
  [[nodiscard]] const EnrollmentRecord* enrollment(SubmitterType type, std::string_view id) const;
  [[nodiscard]] std::vector<const EnrollmentRecord*> enrollments() const;
  [[nodiscard]] const evidence::KeyRecord* key(std::string_view key_id) const;
  [[nodiscard]] const ServiceKeyRecord* service_key(std::string_view key_id) const;
  [[nodiscard]] const std::map<std::string, evidence::KeyRecord, std::less<>>& keys()
      const noexcept {
    return keys_;
  }
  [[nodiscard]] const std::map<std::string, ServiceKeyRecord, std::less<>>& service_keys()
      const noexcept {
    return service_keys_;
  }
  /// Every version of a scope's policy, oldest first. Empty when the scope has none.
  [[nodiscard]] const std::vector<PolicyVersion>& policies(std::string_view scope) const;
  /// The version in force at `time`: the newest one whose effective time has come. Before all of
  /// them it is the first one, because a scope has a policy from its first moment and an earlier
  /// time only says that the clock went back. Null when the scope has none.
  [[nodiscard]] const PolicyVersion* policy_at(std::string_view scope,
                                               const evidence::UtcTime& time) const;
  /// Did some version of an enrollment of a collector of this tenant list the source? Also when
  /// the collector is suspended or revoked now, or was enrolled again without the source. Says
  /// nothing about other tenants: two of them can have a source of the same name.
  [[nodiscard]] bool ever_enrolled(std::string_view tenant_id, std::string_view source_id) const;
  /// Every tenant that has, or ever had, an enrollment. In byte order.
  [[nodiscard]] std::vector<std::string> tenants() const;
  /// The end of the log of unattributed rejections as last recorded here.
  [[nodiscard]] const std::optional<LogHead>& unattributed_head() const noexcept {
    return unattributed_head_;
  }
  /// The log ends that recovery events say were moved, each with the number of such events.
  [[nodiscard]] const std::map<std::pair<std::string, evidence::Sha256Digest>, std::uint64_t>&
  moved_ends() const noexcept {
    return moved_ends_;
  }

 private:
  using Details = const evidence::JsonValue&;
  [[nodiscard]] VaultResult<void> apply_created(Details details);
  [[nodiscard]] VaultResult<void> apply_enrollment(Details details, const evidence::UtcTime& at);
  [[nodiscard]] VaultResult<void> apply_new_key(Details details);
  [[nodiscard]] VaultResult<void> apply_key_status(Details details);
  [[nodiscard]] VaultResult<void> apply_policy(Details details, const evidence::UtcTime& at);
  [[nodiscard]] VaultResult<void> apply_unattributed_head(Details details);
  [[nodiscard]] VaultResult<void> apply_recovery(Details details);
  [[nodiscard]] VaultResult<void> apply_new_service_key(Details details);
  [[nodiscard]] VaultResult<void> apply_service_key_change(Details details);
  [[nodiscard]] VaultResult<void> check_signing_keys(const EnrollmentRecord& record) const;

  std::string vault_id_;
  std::optional<evidence::Sha256Digest> configuration_hash_;
  std::map<std::pair<SubmitterType, std::string>, EnrollmentRecord> enrollments_;
  /// By tenant. Only grows: `enrollments_` holds the newest version alone.
  std::map<std::string, std::set<std::string, std::less<>>, std::less<>> ever_enrolled_;
  std::map<std::string, evidence::KeyRecord, std::less<>> keys_;
  std::map<std::string, ServiceKeyRecord, std::less<>> service_keys_;
  std::map<std::string, std::vector<PolicyVersion>, std::less<>> policies_;
  std::optional<LogHead> unattributed_head_;
  std::map<std::pair<std::string, evidence::Sha256Digest>, std::uint64_t> moved_ends_;
};

/// The events of the registry log that a caller writes. The name is the event_type.
struct RegistryEvent {
  std::string type;
  evidence::JsonValue details;
};
[[nodiscard]] RegistryEvent vault_created_event(const evidence::Sha256Digest& configuration_hash);
[[nodiscard]] RegistryEvent key_registered_event(const evidence::KeyRecord& record);
[[nodiscard]] RegistryEvent key_status_changed_event(const evidence::KeyRecord& record);
[[nodiscard]] RegistryEvent service_key_registered_event(const ServiceKeyRecord& record);
[[nodiscard]] RegistryEvent service_key_changed_event(const ServiceKeyRecord& record);
[[nodiscard]] VaultResult<RegistryEvent> enrollment_changed_event(const EnrollmentRecord& record);
[[nodiscard]] RegistryEvent policy_changed_event(
    std::string_view scope, const PolicyVersion& version,
    const std::optional<evidence::Sha256Digest>& previous);
[[nodiscard]] RegistryEvent unattributed_head_event(const LogHead& head);
/// Recovery moved the damaged end of a log without a tenant to the vault's recovery area.
[[nodiscard]] RegistryEvent recovery_event(std::string_view kind, std::string_view log_id,
                                           const evidence::Sha256Digest& moved_hash,
                                           std::uint64_t moved_bytes);

/// An event about a collector: its enrollment, or one of its keys. The custody ledger of the
/// collector's tenant has a record of each.
struct CollectorEvent {
  std::uint64_t position = 0;
  std::string collector_id;
  EntryLocation location;
};

/// The registry log on disk with its state. Not thread-safe.
class Registry {
 public:
  struct Options {
    std::string vault_id;
    std::string directory;
    std::string lock_file;
    std::uint64_t segment_bytes = 0;
    std::chrono::milliseconds lock_timeout{5'000};
    /// The vault's custody_signing key, which signs every event. Outlives the registry.
    const VaultKey* key = nullptr;
  };

  [[nodiscard]] static VaultResult<std::unique_ptr<Registry>> open(VaultFileSystem& files,
                                                                   Options options);
  /// How the log itself is opened, for recovery.
  [[nodiscard]] static VaultResult<LogOptions> log_options(const Options& options);

  [[nodiscard]] const RegistryState& state() const noexcept { return state_; }
  [[nodiscard]] const SegmentedLog& log() const noexcept { return *log_; }
  /// In the order of the log.
  [[nodiscard]] const std::vector<CollectorEvent>& collector_events() const noexcept {
    return collector_events_;
  }

  /// How long refresh() and append() wait for the registry's lock from now on, instead of what is
  /// returned.
  [[nodiscard]] std::chrono::milliseconds wait_for_lock_at_most(
      std::chrono::milliseconds longest) noexcept {
    return std::exchange(options_.lock_timeout, longest);
  }

  /// Reads what another process appended since, under the registry's lock, and makes it durable.
  /// log_tail_damaged when the log now ends with a damaged line.
  [[nodiscard]] VaultResult<void> refresh();
  /// Appends one event under the registry's lock and makes it durable, or changes nothing. The
  /// event is built from the state that is current under the lock, so two tools cannot both take
  /// the next version.
  using EventBuilder = std::function<VaultResult<RegistryEvent>(const RegistryState&)>;
  [[nodiscard]] VaultResult<StoredEntry> append(const EventBuilder& build, const Actor& actor,
                                                const Justification& justification,
                                                const evidence::UtcTime& now);

 private:
  Registry(VaultFileSystem& files, Options options)
      : files_(&files), options_(std::move(options)), state_(options_.vault_id) {}
  [[nodiscard]] VaultResult<void> apply(const StoredEntry& stored);
  void note_collector(const StoredEntry& stored);
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock() const;
  /// The caller holds the lock.
  [[nodiscard]] VaultResult<void> read_new_events();

  VaultFileSystem* files_;
  Options options_;
  RegistryState state_;
  std::vector<CollectorEvent> collector_events_;
  std::unique_ptr<SegmentedLog> log_;
};

}  // namespace agentforge::forensics
