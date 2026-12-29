#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/provenance/coverage.hpp"
#include "agentforge/provenance/interval.hpp"
#include "agentforge/provenance/record.hpp"
#include "agentforge/provenance/rules.hpp"

namespace agentforge::provenance {

/// The three kinds of W3C PROV.
enum class NodeKind : std::uint8_t { entity, activity, agent };
enum class NodeType : std::uint8_t {
  process,           // activity
  file,              // entity: a path as a program asked for it, not the file behind it
  network_endpoint,  // entity: the remote side
  evidence_record,   // entity
  acquired_batch,    // entity
  workload,          // agent
  user,              // agent: a numeric user ID on one boot
  collector,         // agent
};
/// No mapping of version 1 gives `generated` or `deployed_as`: nothing that is collected today
/// states either of them.
enum class EdgeType : std::uint8_t {
  used,
  generated,
  associated,
  deployed_as,
  observed_by,
  derived_from,
  started_by,  // Concluded: the sensor sees the parent at the time of the exec.
};
[[nodiscard]] NodeKind kind_of(NodeType type) noexcept;
[[nodiscard]] std::string_view to_string(NodeKind kind) noexcept;
[[nodiscard]] std::string_view to_string(NodeType type) noexcept;
[[nodiscard]] std::string_view to_string(EdgeType type) noexcept;

struct Node {
  /// Made of what identifies the thing, so the same thing has the same ID in every bundle.
  std::string id;
  NodeType type = NodeType::process;
  evidence::JsonValue attributes;
  /// At least one verified record names it.
  bool is_verified = false;
};

struct MonotonicRange {
  std::uint64_t first = 0;
  std::uint64_t last = 0;
};

struct Edge {
  EdgeType type = EdgeType::used;
  std::string from;
  std::string to;
  Judgement judgement;
  std::string method;
  std::string method_version;
  evidence::JsonValue attributes;
  /// Sorted. The second list is the part of the first that is not verified.
  std::vector<std::string> evidence_ids;
  std::vector<std::string> unverified_ids;
  /// From the first to the last record behind it, by the verified ones when there are any. Without
  /// a bound where one of them has none.
  Interval time;
  /// By the collector's own clock, when one collector on one boot made all of them.
  std::optional<MonotonicRange> monotonic;
};

/// Records that give no edge beyond their own origin, and why.
struct Unmapped {
  std::string reason;
  std::vector<std::string> evidence_ids;
};

struct Graph {
  std::vector<Node> nodes;  // By ID.
  std::vector<Edge> edges;  // By type, ends, method and attributes.
  std::vector<Unmapped> unmapped;
  std::vector<std::string> excluded_ids;
  std::vector<Annotation> coverage;
};

struct GraphLimits {
  std::size_t max_nodes = 1'000'000;
};

/// The same input gives the same graph, in whatever order its records come. Records that could not
/// be verified change nothing that is said on the ground of verified ones: they add nodes, edges
/// and attributes of their own, and each of these says that it is not verified. Fails with
/// invalid_argument above the limit; there is no partial graph.
[[nodiscard]] evidence::Result<Graph> build_graph(const Input& input,
                                                  const GraphLimits& limits = {});

/// The document of provenance-graph.v1.
[[nodiscard]] evidence::JsonValue graph_to_json(const Graph& graph, const Input& input);

/// A Mermaid flowchart without the records and batches themselves, for graphs a person can read.
/// Text from evidence is reduced to letters, digits and a few signs, so that nothing in it can end
/// a label. The drawing shows the verdict, how much was left out and what kind of source the
/// records come from, because it can travel without the document. Fails with invalid_argument when
/// there are more nodes.
[[nodiscard]] evidence::Result<std::string> graph_to_mermaid(const Graph& graph, const Input& input,
                                                             std::size_t max_nodes);

}  // namespace agentforge::provenance
