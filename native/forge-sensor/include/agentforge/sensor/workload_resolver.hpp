#pragma once

#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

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

/// One configured cgroup-to-workload mapping.
struct WorkloadMapping {
  CgroupId cgroup;
  std::string workload_id;
  bool synthetic{false};

  friend bool operator==(const WorkloadMapping&, const WorkloadMapping&) = default;
};

/// Resolves from a fixed cgroup-to-workload map (configuration). With an allowlist, events from
/// any other cgroup, or with an unknown cgroup, are out of scope. Immutable after construction,
/// so resolve() is safe from any thread.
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

}  // namespace agentforge::sensor
