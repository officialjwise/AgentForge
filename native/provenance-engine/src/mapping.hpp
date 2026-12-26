#pragma once

#include <optional>
#include <string>
#include <vector>

#include "agentforge/provenance/graph.hpp"

namespace agentforge::provenance {

/// What one record says about one relation.
struct Assertion {
  EdgeType type = EdgeType::used;
  std::string from;
  std::string to;
  Claim claim = Claim::stated;
  Confidence rule_confidence = Confidence::none;
  std::string method;
  evidence::JsonValue attributes;
};

/// What one record says about one process.
struct ProcessFact {
  enum class Kind : std::uint8_t { seen, exec, exit, named_as_parent };
  std::string node_id;
  Kind kind = Kind::seen;
  std::string boot_id;
  std::int64_t pid = 0;
  std::uint64_t start_time_ns = 0;
  std::optional<std::string> task_name;
  std::optional<std::int64_t> raw_exit_code;
  bool has_unresolved_workload = false;
};

struct Mapped {
  std::vector<Node> nodes;  // Without processes.
  std::vector<ProcessFact> processes;
  std::vector<Assertion> assertions;
  /// Of a network event: the process and the socket, where the kernel named it.
  std::optional<std::string> socket;
  /// Why the event itself gave no edge. Empty when it did, or when it concerns coverage.
  std::string unmapped;
};

/// Maps one record (mapping version 1). Pure, and independent of every other record.
[[nodiscard]] Mapped map_record(const Record& record);

/// "process:<boot>/<pid>/<start>", as in the graph.
[[nodiscard]] std::string process_node_id(const std::string& boot_id, std::int64_t pid,
                                          std::uint64_t start_time_ns);

/// The version of every method of mapping version 1.
inline constexpr std::string_view kMethodVersion = "1";

}  // namespace agentforge::provenance
