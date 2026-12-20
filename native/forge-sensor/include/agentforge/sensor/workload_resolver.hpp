#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor {

/// Attributes a process to a workload.
///
/// resolve() returns the identity, WorkloadIdentity::unknown() when the process is in scope but
/// not attributable, or an error with ErrorCode::out_of_scope when the event must not be
/// collected at all (the pipeline counts it as filtered, not as loss). Called from the pipeline's
/// producer thread.
class WorkloadResolver {
 public:
  virtual ~WorkloadResolver() = default;
  WorkloadResolver(const WorkloadResolver&) = delete;
  WorkloadResolver& operator=(const WorkloadResolver&) = delete;
  WorkloadResolver(WorkloadResolver&&) = delete;
  WorkloadResolver& operator=(WorkloadResolver&&) = delete;

  [[nodiscard]] virtual Result<WorkloadIdentity> resolve(const ProcessKey& process,
                                                         std::optional<CgroupId> cgroup) = 0;

 protected:
  WorkloadResolver() = default;
};

/// One configured workload registry entry (configuration "workloads[]"; contract
/// workload-registry.v1). A cgroup ID of 0 means "not given"; an entry names a cgroup ID, a
/// cgroup path or both.
struct WorkloadMapping {
  CgroupId cgroup;
  std::string workload_id;
  bool synthetic{false};
  // Phase 1D (configuration 1.2). The empty initializers keep existing {cgroup, id, synthetic}
  // aggregate initializations free of -Wmissing-field-initializers.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// The class is synthetic_test whenever synthetic is true.
  std::optional<WorkloadClass> workload_class{};
  /// cgroup v2 path relative to the cgroup root, starting with '/'.
  std::optional<std::string> cgroup_path{};
  std::optional<std::string> workspace_id{};
  std::optional<std::string> run_id{};
  // NOLINTEND(readability-redundant-member-init)

  friend bool operator==(const WorkloadMapping&, const WorkloadMapping&) = default;
};

/// The identity a registry entry gives (method configured_cgroup, confidence high).
[[nodiscard]] WorkloadIdentity configured_identity(const WorkloadMapping& mapping);

/// Resolves from a fixed cgroup-to-workload map (configuration). With an allowlist, events from
/// any other cgroup, or with an unknown cgroup, are out of scope. Immutable after construction,
/// so resolve() is safe from any thread. Entries without a cgroup ID are ignored here (paths need
/// CgroupWorkloadResolver).
class StaticWorkloadResolver final : public WorkloadResolver {
 public:
  StaticWorkloadResolver(const std::vector<WorkloadMapping>& mappings,
                         std::optional<std::vector<CgroupId>> cgroup_allowlist);

  [[nodiscard]] Result<WorkloadIdentity> resolve(const ProcessKey& process,
                                                 std::optional<CgroupId> cgroup) override;

 private:
  std::unordered_map<CgroupId, WorkloadMapping> mappings_;
  std::optional<std::unordered_set<CgroupId>> allowlist_;
};

/// The container ID (64 lowercase hex digits) in a cgroup v2 path of a common container runtime
/// layout, or nullopt: docker-<id>.scope, cri-containerd-<id>.scope, crio-<id>.scope,
/// libpod-<id>.scope, /docker/<id>, and a bare <id> segment under a kubepods path. crio-conmon
/// and libpod-conmon scopes are the runtime's monitor process, not the container, and give
/// nullopt. A recognized ID is a hint for later mapping (Phase 4D), never authorization.
[[nodiscard]] std::optional<std::string> container_id_from_cgroup_path(std::string_view path);

/// The cgroup v2 path in the contents of a /proc/<pid>/cgroup file (its "0::<path>" line), or
/// nullopt when there is none or the path does not start with '/'. Portable so that it is tested
/// everywhere; the Linux reader only supplies the bytes.
[[nodiscard]] std::optional<std::string> cgroup_v2_path_from_proc(std::string_view contents);

/// Maps a cgroup ID to its cgroup v2 path (relative to the cgroup root, starting with '/').
/// Implementations may be slow (a directory walk on Linux); CgroupWorkloadResolver caches.
class CgroupDirectory {
 public:
  virtual ~CgroupDirectory() = default;
  CgroupDirectory(const CgroupDirectory&) = delete;
  CgroupDirectory& operator=(const CgroupDirectory&) = delete;
  CgroupDirectory(CgroupDirectory&&) = delete;
  CgroupDirectory& operator=(CgroupDirectory&&) = delete;

  /// nullopt when the ID is not found (or the lookup failed or hit its bounds).
  [[nodiscard]] virtual std::optional<std::string> path_of(CgroupId cgroup) = 0;

 protected:
  CgroupDirectory() = default;
};

/// Reads the cgroup v2 path of a running process (on Linux from /proc/<pid>/cgroup).
class ProcessCgroupReader {
 public:
  virtual ~ProcessCgroupReader() = default;
  ProcessCgroupReader(const ProcessCgroupReader&) = delete;
  ProcessCgroupReader& operator=(const ProcessCgroupReader&) = delete;
  ProcessCgroupReader(ProcessCgroupReader&&) = delete;
  ProcessCgroupReader& operator=(ProcessCgroupReader&&) = delete;

  /// nullopt when the process is gone or the entry cannot be read.
  [[nodiscard]] virtual std::optional<std::string> cgroup_path_of(std::uint32_t pid) = 0;

 protected:
  ProcessCgroupReader() = default;
};

struct CgroupResolverOptions {
  /// Bound on cached cgroups; when it is reached the cache is emptied (counted as an eviction).
  std::size_t cache_capacity{4096};
  /// How long a path-derived identity stays cached (cgroup IDs can be reused after deletion).
  std::chrono::milliseconds positive_ttl{60'000};
  /// How long "not found" stays cached, so a missing cgroup does not cost a walk per event.
  std::chrono::milliseconds negative_ttl{5'000};
  /// Upper bound on directory lookups plus /proc reads per second; past it, misses resolve as
  /// unknown without a lookup (and are not cached), so a burst of new cgroups cannot stall the
  /// producer thread.
  std::uint32_t max_lookups_per_second{200};

  friend bool operator==(const CgroupResolverOptions&, const CgroupResolverOptions&) = default;
};

struct CgroupResolverCounters {
  std::uint64_t configured_hits{0};
  std::uint64_t cache_hits{0};
  std::uint64_t directory_lookups{0};
  std::uint64_t proc_lookups{0};
  std::uint64_t lookups_skipped_by_rate{0};
  std::uint64_t cache_evictions{0};

  friend bool operator==(const CgroupResolverCounters&, const CgroupResolverCounters&) = default;
};

/// Resolves in this order (prompt 01d section 9, FR-SEN-1D-1 and 2):
///
/// 1. Allowlist: a cgroup outside it, or an unknown cgroup when an allowlist exists, is
///    out_of_scope (unchanged from StaticWorkloadResolver).
/// 2. A registry entry with that cgroup ID: configured_cgroup, high.
/// 3. The cgroup's path from the CgroupDirectory: a registry entry with that exact path is
///    configured_cgroup, high; otherwise a recognized container ID is cgroup_path_pattern, medium
///    (no workload ID).
/// 4. No path from the directory, or no cgroup ID: the path the process's /proc entry names, if a
///    ProcessCgroupReader is given: proc_lookup, low (a registry path match supplies the workload
///    ID, a container pattern the container ID).
/// 5. Otherwise unknown, none.
///
/// Results of steps 3 to 5 are cached per cgroup ID with a time to live from the injected clock.
/// Not thread-safe: one producer thread calls resolve().
class CgroupWorkloadResolver final : public WorkloadResolver {
 public:
  /// `directory` and `processes` may be null (that step is skipped); when given they and `clock`
  /// must outlive the resolver.
  CgroupWorkloadResolver(const std::vector<WorkloadMapping>& mappings,
                         std::optional<std::vector<CgroupId>> cgroup_allowlist, const Clock& clock,
                         CgroupDirectory* directory, ProcessCgroupReader* processes,
                         CgroupResolverOptions options = {});

  [[nodiscard]] Result<WorkloadIdentity> resolve(const ProcessKey& process,
                                                 std::optional<CgroupId> cgroup) override;

  [[nodiscard]] const CgroupResolverCounters& counters() const noexcept { return counters_; }

 private:
  struct CacheEntry {
    WorkloadIdentity identity;
    std::uint64_t expires_ns{0};
  };

  [[nodiscard]] bool take_lookup_budget(std::uint64_t now_ns) noexcept;
  [[nodiscard]] WorkloadIdentity from_path(const std::string& path, bool via_proc) const;
  void remember(CgroupId cgroup, const WorkloadIdentity& identity, std::uint64_t ttl_ns,
                std::uint64_t now_ns);

  const Clock& clock_;
  CgroupDirectory* directory_;
  ProcessCgroupReader* processes_;
  CgroupResolverOptions options_;
  std::unordered_map<CgroupId, WorkloadMapping> by_id_;
  std::unordered_map<std::string, WorkloadMapping> by_path_;
  std::optional<std::unordered_set<CgroupId>> allowlist_;
  std::unordered_map<CgroupId, CacheEntry> cache_;
  std::uint64_t budget_window_start_ns_{0};
  std::uint32_t budget_used_{0};
  CgroupResolverCounters counters_;
};

}  // namespace agentforge::sensor
