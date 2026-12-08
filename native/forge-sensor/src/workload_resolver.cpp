#include "agentforge/sensor/workload_resolver.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace agentforge::sensor {
namespace {

constexpr std::size_t kContainerIdLength = 64;
constexpr std::uint64_t kNanosPerSecond = 1'000'000'000ULL;

bool is_container_id(std::string_view text) noexcept {
  return text.size() == kContainerIdLength &&
         std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f');
         });
}

// "<prefix><64 hex>.scope" segments of systemd-managed runtimes. The conmon prefixes name the
// runtime's monitor process and are checked first so that they never match the container rule.
constexpr std::array<std::string_view, 2> kMonitorPrefixes{"crio-conmon-", "libpod-conmon-"};
constexpr std::array<std::string_view, 4> kScopePrefixes{"docker-", "cri-containerd-", "crio-",
                                                         "libpod-"};
constexpr std::string_view kScopeSuffix = ".scope";

std::optional<std::string_view> scope_container_id(std::string_view segment) {
  if (!segment.ends_with(kScopeSuffix)) {
    return std::nullopt;
  }
  for (const std::string_view prefix : kMonitorPrefixes) {
    if (segment.starts_with(prefix)) {
      return std::nullopt;
    }
  }
  for (const std::string_view prefix : kScopePrefixes) {
    if (segment.starts_with(prefix)) {
      const std::string_view id =
          segment.substr(prefix.size(), segment.size() - prefix.size() - kScopeSuffix.size());
      if (is_container_id(id)) {
        return id;
      }
    }
  }
  return std::nullopt;
}

std::uint64_t to_ns(std::chrono::milliseconds duration) noexcept {
  return duration.count() <= 0 ? 0 : static_cast<std::uint64_t>(duration.count()) * 1'000'000ULL;
}

}  // namespace

WorkloadIdentity configured_identity(const WorkloadMapping& mapping) {
  WorkloadIdentity identity;
  identity.workload_id = mapping.workload_id;
  identity.method = ResolutionMethod::static_cgroup_map;
  identity.synthetic = mapping.synthetic;
  identity.attribution = AttributionMethod::configured_cgroup;
  identity.confidence = Confidence::high;
  identity.workload_class = mapping.synthetic
                                ? std::optional<WorkloadClass>{WorkloadClass::synthetic_test}
                                : mapping.workload_class;
  identity.workspace_id = mapping.workspace_id;
  identity.run_id = mapping.run_id;
  return identity;
}

std::optional<std::string> container_id_from_cgroup_path(std::string_view path) {
  const bool kubepods = path.find("kubepods") != std::string_view::npos;
  std::string_view previous;
  std::optional<std::string_view> found;
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t end = std::min(path.find('/', start), path.size());
    const std::string_view segment = path.substr(start, end - start);
    if (!segment.empty()) {
      if (const auto id = scope_container_id(segment)) {
        found = id;  // the innermost match wins
      } else if (is_container_id(segment) && (previous == "docker" || kubepods)) {
        found = segment;
      }
      previous = segment;
    }
    start = end + 1;
  }
  if (found.has_value()) {
    return std::string(*found);
  }
  return std::nullopt;
}

std::optional<std::string> cgroup_v2_path_from_proc(std::string_view contents) {
  constexpr std::string_view kPrefix = "0::";
  std::size_t start = 0;
  while (start < contents.size()) {
    const std::size_t end = std::min(contents.find('\n', start), contents.size());
    const std::string_view line = contents.substr(start, end - start);
    if (line.starts_with(kPrefix)) {
      const std::string_view path = line.substr(kPrefix.size());
      if (path.starts_with('/') && path.find('\0') == std::string_view::npos) {
        return std::string(path);
      }
      return std::nullopt;
    }
    start = end + 1;
  }
  return std::nullopt;
}

CgroupWorkloadResolver::CgroupWorkloadResolver(
    const std::vector<WorkloadMapping>& mappings,
    std::optional<std::vector<CgroupId>> cgroup_allowlist, const Clock& clock,
    CgroupDirectory* directory, ProcessCgroupReader* processes, CgroupResolverOptions options)
    : clock_(clock), directory_(directory), processes_(processes), options_(options) {
  for (const auto& mapping : mappings) {
    if (mapping.cgroup.value != 0) {
      by_id_.emplace(mapping.cgroup, mapping);
    }
    if (mapping.cgroup_path.has_value()) {
      by_path_.emplace(*mapping.cgroup_path, mapping);
    }
  }
  if (cgroup_allowlist.has_value()) {
    allowlist_.emplace(cgroup_allowlist->begin(), cgroup_allowlist->end());
  }
  options_.cache_capacity = std::max<std::size_t>(options_.cache_capacity, 1);
  cache_.reserve(std::min<std::size_t>(options_.cache_capacity, 4096));
}

bool CgroupWorkloadResolver::take_lookup_budget(std::uint64_t now_ns) noexcept {
  if (budget_used_ == 0 || now_ns - budget_window_start_ns_ >= kNanosPerSecond ||
      now_ns < budget_window_start_ns_) {
    budget_window_start_ns_ = now_ns;
    budget_used_ = 0;
  }
  if (budget_used_ >= options_.max_lookups_per_second) {
    ++counters_.lookups_skipped_by_rate;
    return false;
  }
  ++budget_used_;
  return true;
}

WorkloadIdentity CgroupWorkloadResolver::from_path(const std::string& path, bool via_proc) const {
  if (const auto found = by_path_.find(path); found != by_path_.end()) {
    WorkloadIdentity identity = configured_identity(found->second);
    if (via_proc) {
      // The path came from the process, not from the cgroup ID: the process may have moved.
      identity.method = ResolutionMethod::none;
      identity.attribution = AttributionMethod::proc_lookup;
      identity.confidence = Confidence::low;
    }
    identity.container_id = container_id_from_cgroup_path(path);
    return identity;
  }
  WorkloadIdentity identity;
  identity.container_id = container_id_from_cgroup_path(path);
  if (via_proc) {
    identity.attribution = AttributionMethod::proc_lookup;
    identity.confidence = Confidence::low;
  } else if (identity.container_id.has_value()) {
    identity.attribution = AttributionMethod::cgroup_path_pattern;
    identity.confidence = Confidence::medium;
  }
  return identity;
}

void CgroupWorkloadResolver::remember(CgroupId cgroup, const WorkloadIdentity& identity,
                                      std::uint64_t ttl_ns, std::uint64_t now_ns) {
  if (cache_.size() >= options_.cache_capacity && !cache_.contains(cgroup)) {
    cache_.clear();
    ++counters_.cache_evictions;
  }
  cache_.insert_or_assign(cgroup, CacheEntry{identity, now_ns + ttl_ns});
}

Result<WorkloadIdentity> CgroupWorkloadResolver::resolve(const ProcessKey& process,
                                                         std::optional<CgroupId> cgroup) {
  if (allowlist_.has_value() && (!cgroup.has_value() || !allowlist_->contains(*cgroup))) {
    return fail<WorkloadIdentity>(ErrorCode::out_of_scope, "cgroup is not in the allowlist");
  }
  if (cgroup.has_value()) {
    if (const auto found = by_id_.find(*cgroup); found != by_id_.end()) {
      ++counters_.configured_hits;
      return Result<WorkloadIdentity>::success(configured_identity(found->second));
    }
  }
  const std::uint64_t now = clock_.monotonic_ns();
  if (cgroup.has_value()) {
    if (const auto cached = cache_.find(*cgroup); cached != cache_.end()) {
      if (now < cached->second.expires_ns) {
        ++counters_.cache_hits;
        return Result<WorkloadIdentity>::success(cached->second.identity);
      }
      cache_.erase(cached);
    }
  }
  if ((directory_ == nullptr || !cgroup.has_value()) && processes_ == nullptr) {
    return Result<WorkloadIdentity>::success(WorkloadIdentity::unknown());
  }
  if (!take_lookup_budget(now)) {
    return Result<WorkloadIdentity>::success(WorkloadIdentity::unknown());
  }
  std::optional<std::string> path;
  bool via_proc = false;
  if (directory_ != nullptr && cgroup.has_value()) {
    ++counters_.directory_lookups;
    path = directory_->path_of(*cgroup);
  }
  if (!path.has_value() && processes_ != nullptr && process.pid != 0) {
    ++counters_.proc_lookups;
    path = processes_->cgroup_path_of(process.pid);
    via_proc = path.has_value();
  }
  const WorkloadIdentity identity =
      path.has_value() ? from_path(*path, via_proc) : WorkloadIdentity::unknown();
  if (cgroup.has_value()) {
    const bool positive = path.has_value() && !via_proc;
    remember(*cgroup, identity, to_ns(positive ? options_.positive_ttl : options_.negative_ttl),
             now);
  }
  return Result<WorkloadIdentity>::success(identity);
}

}  // namespace agentforge::sensor
