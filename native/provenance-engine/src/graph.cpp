#include "agentforge/provenance/graph.hpp"

#include <algorithm>
#include <functional>
#include <map>
#include <set>
#include <tuple>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "mapping.hpp"
#include "output.hpp"
#include "reading.hpp"

namespace agentforge::provenance {
namespace {

using evidence::JsonArray;
using evidence::JsonObject;
using evidence::JsonValue;

constexpr std::string_view kGraphVersion = "1";

/// Everything known about one process, from all records.
struct ProcessView {
  ProcessFact identity;
  std::set<std::string> task_names;
  std::set<std::string> execs;
  std::map<std::string, std::optional<std::int64_t>> exits;
  bool has_unresolved_workload = false;
};

struct Backing {
  const Record* record = nullptr;
  Claim claim = Claim::stated;
  Confidence rule_confidence = Confidence::none;
};
/// Type, ends, method and the canonical text of the attributes.
using EdgeKey = std::tuple<EdgeType, std::string, std::string, std::string, std::string>;
struct EdgeView {
  JsonValue attributes;
  std::vector<Backing> backings;
};

class GraphBuilder {
 public:
  explicit GraphBuilder(const Input& input) : input_(&input) {}

  [[nodiscard]] evidence::Result<Graph> build(const GraphLimits& limits) {
    using Built = evidence::Result<Graph>;
    std::vector<const Record*> records;
    for (const auto& record : input_->records) {
      if (record.standing == Standing::excluded) {
        graph_.excluded_ids.push_back(record.evidence_id);
      } else {
        records.push_back(&record);
      }
    }
    std::ranges::sort(graph_.excluded_ids);
    std::ranges::sort(records, {}, &Record::evidence_id);
    std::vector<std::pair<const Record*, Mapped>> mapped;
    mapped.reserve(records.size());
    for (const auto* record : records) {
      mapped.emplace_back(record, map_record(*record));
      learn(*record, mapped.back().second);
      if (nodes_.size() + processes_.size() > limits.max_nodes) {
        return Built::failure(
            {evidence::ErrorCode::invalid_argument,
             "the graph has more than " + std::to_string(limits.max_nodes) + " nodes"});
      }
    }
    for (auto& [record, facts] : mapped) {
      if (!connect(*record, facts)) {
        return Built::failure(
            {evidence::ErrorCode::internal_error, "attributes that cannot be written as JSON"});
      }
    }
    finish();
    return Built::success(std::move(graph_));
  }

 private:
  /// Nodes, processes and what became of every socket: all of it before the first edge.
  void learn(const Record& record, Mapped& facts) {
    for (auto& node : facts.nodes) {
      const auto id = node.id;
      nodes_.emplace(id, std::move(node));
    }
    for (const auto& fact : facts.processes) {
      auto& view =
          processes_.try_emplace(fact.node_id, ProcessView{.identity = fact}).first->second;
      if (fact.task_name.has_value()) {
        view.task_names.insert(*fact.task_name);
      }
      if (fact.kind == ProcessFact::Kind::exec) {
        view.execs.insert(record.evidence_id);
      } else if (fact.kind == ProcessFact::Kind::exit) {
        view.exits.emplace(record.evidence_id, fact.raw_exit_code);
      }
      view.has_unresolved_workload |= fact.has_unresolved_workload;
    }
    if (facts.socket.has_value()) {
      if (facts.unmapped == "connection_not_established") {
        failed_.insert(*facts.socket);
      } else if (is_connection(facts)) {
        established_.insert(*facts.socket);
      }
    }
  }
  [[nodiscard]] static bool is_connection(const Mapped& facts) {
    return std::ranges::any_of(facts.assertions, [](const Assertion& assertion) {
      return assertion.method == "sensor_tcp_connection";
    });
  }

  [[nodiscard]] bool connect(const Record& record, Mapped& facts) {
    for (auto& assertion : facts.assertions) {
      if (assertion.type == EdgeType::started_by && processes_.at(assertion.to).execs.empty()) {
        // The record names the parent, and nothing at hand shows what that process was.
        assertion.claim = Claim::unresolved;
      }
      if (assertion.method == "sensor_tcp_connect" && facts.socket.has_value()) {
        // Another event of the same socket says how the attempt ended.
        if (failed_.contains(*facts.socket)) {
          facts.unmapped = "connection_not_established";
          continue;
        }
        if (established_.contains(*facts.socket)) {
          facts.unmapped = "part_of_an_established_connection";
          continue;
        }
      }
      const auto attributes = evidence::canonicalize(assertion.attributes);
      if (!attributes) {
        return false;
      }
      auto& view = edges_[EdgeKey{assertion.type, assertion.from, assertion.to, assertion.method,
                                  attributes.value()}];
      view.attributes = std::move(assertion.attributes);
      view.backings.push_back({.record = &record,
                               .claim = assertion.claim,
                               .rule_confidence = assertion.rule_confidence});
    }
    if (!facts.unmapped.empty()) {
      unmapped_[facts.unmapped].push_back(record.evidence_id);
    }
    return true;
  }

  // ---- The parts of the result -----------------------------------------------------------------

  [[nodiscard]] static Node process_node(const std::string& id, const ProcessView& view) {
    JsonArray exits;
    for (const auto& [evidence_id, code] : view.exits) {
      exits.push_back(JsonValue::object(
          {{"evidence_id", evidence_id},
           {"raw_exit_code", code.has_value() ? JsonValue(*code) : JsonValue()}}));
    }
    return {.id = id,
            .type = NodeType::process,
            .attributes = JsonValue::object(
                {{"boot_id", view.identity.boot_id},
                 {"pid", view.identity.pid},
                 {"start_time_ns", evidence::to_decimal(view.identity.start_time_ns)},
                 {"task_names", texts_to_json({view.task_names.begin(), view.task_names.end()})},
                 {"exec_evidence_ids", texts_to_json({view.execs.begin(), view.execs.end()})},
                 {"exits", std::move(exits)},
                 {"has_unresolved_workload", view.has_unresolved_workload}})};
  }

  /// The time from the first record to the last. A side that is open for one record is open for
  /// all.
  static void cover_time(Edge& edge, const std::vector<Backing>& backings) {
    bool is_first = true;
    bool has_clock = true;
    const auto& origin = *backings.front().record;
    for (const auto& backing : backings) {
      const auto& record = *backing.record;
      const auto interval = interval_of(record);
      if (is_first) {
        edge.time = interval;
      } else {
        // An unset side is the smallest value, and unknown for all as soon as it is for one.
        edge.time.from = std::min(edge.time.from, interval.from);
        edge.time.to = edge.time.to.has_value() && interval.to.has_value()
                           ? std::max(edge.time.to, interval.to)
                           : std::nullopt;
        if (interval.basis != TimeBasis::event_time && edge.time.basis != TimeBasis::none) {
          edge.time.basis = interval.basis;  // The weaker statement of the two.
        }
      }
      has_clock = has_clock && record.monotonic_ns.has_value() && record.boot_id.has_value() &&
                  record.boot_id == origin.boot_id && record.collector_id.has_value() &&
                  record.collector_id == origin.collector_id;
      if (has_clock) {
        const auto now = *record.monotonic_ns;
        edge.monotonic = is_first ? MonotonicRange{.first = now, .last = now}
                                  : MonotonicRange{.first = std::min(edge.monotonic->first, now),
                                                   .last = std::max(edge.monotonic->last, now)};
      }
      is_first = false;
    }
    if (!has_clock) {
      edge.monotonic.reset();
    }
  }

  [[nodiscard]] static Edge make_edge(const EdgeKey& key, EdgeView view) {
    Edge edge{.type = std::get<0>(key),
              .from = std::get<1>(key),
              .to = std::get<2>(key),
              .judgement = {},
              .method = std::get<3>(key),
              .method_version = std::string(kMethodVersion),
              .attributes = std::move(view.attributes),
              .evidence_ids = {},
              .unverified_ids = {},
              .time = {},
              .monotonic = std::nullopt};
    std::vector<Support> supports;
    // One edge has one method, so all of its records make the same claim. A rule can still be more
    // confident of one record than of another: the least of them counts.
    auto confidence = Confidence::high;
    auto claim = Claim::stated;
    for (const auto& backing : view.backings) {
      const auto& record = *backing.record;
      const bool is_verified = record.standing == Standing::verified;
      supports.push_back({.evidence_id = record.evidence_id,
                          .source_id = record.stream.source_id,
                          .source_type = record.source_type,
                          .collector_id = record.collector_id,
                          .is_verified = is_verified});
      edge.evidence_ids.push_back(record.evidence_id);
      if (!is_verified) {
        edge.unverified_ids.push_back(record.evidence_id);
      }
      claim = std::max(claim, backing.claim);
      confidence = std::max(confidence, backing.rule_confidence);
    }
    edge.judgement = judge(claim, confidence, supports);
    cover_time(edge, view.backings);
    return edge;
  }

  void finish() {
    for (const auto& [id, view] : processes_) {
      nodes_.emplace(id, process_node(id, view));
    }
    for (auto& [id, node] : nodes_) {
      graph_.nodes.push_back(std::move(node));
    }
    for (auto& [key, view] : edges_) {
      graph_.edges.push_back(make_edge(key, std::move(view)));
    }
    for (auto& [reason, ids] : unmapped_) {
      graph_.unmapped.push_back({.reason = reason, .evidence_ids = std::move(ids)});
    }
    graph_.coverage = describe_coverage(*input_);
  }

  const Input* input_;
  Graph graph_;
  std::map<std::string, Node, std::less<>> nodes_;
  std::map<std::string, ProcessView, std::less<>> processes_;
  std::map<EdgeKey, EdgeView> edges_;
  std::map<std::string, std::vector<std::string>, std::less<>> unmapped_;
  /// Sockets, as "process/cookie".
  std::set<std::string, std::less<>> established_;
  std::set<std::string, std::less<>> failed_;
};

}  // namespace

NodeKind kind_of(NodeType type) noexcept {
  switch (type) {
    case NodeType::process:
      return NodeKind::activity;
    case NodeType::workload:
    case NodeType::user:
    case NodeType::collector:
      return NodeKind::agent;
    case NodeType::file:
    case NodeType::network_endpoint:
    case NodeType::evidence_record:
    case NodeType::acquired_batch:
      break;
  }
  return NodeKind::entity;
}

std::string_view to_string(NodeKind kind) noexcept {
  switch (kind) {
    case NodeKind::activity:
      return "activity";
    case NodeKind::agent:
      return "agent";
    case NodeKind::entity:
      break;
  }
  return "entity";
}

std::string_view to_string(NodeType type) noexcept {
  switch (type) {
    case NodeType::process:
      return "process";
    case NodeType::file:
      return "file";
    case NodeType::network_endpoint:
      return "network_endpoint";
    case NodeType::evidence_record:
      return "evidence_record";
    case NodeType::acquired_batch:
      return "acquired_batch";
    case NodeType::workload:
      return "workload";
    case NodeType::user:
      return "user";
    case NodeType::collector:
      break;
  }
  return "collector";
}

std::string_view to_string(EdgeType type) noexcept {
  switch (type) {
    case EdgeType::used:
      return "used";
    case EdgeType::generated:
      return "generated";
    case EdgeType::associated:
      return "associated";
    case EdgeType::deployed_as:
      return "deployed_as";
    case EdgeType::observed_by:
      return "observed_by";
    case EdgeType::derived_from:
      return "derived_from";
    case EdgeType::started_by:
      break;
  }
  return "started_by";
}

evidence::Result<Graph> build_graph(const Input& input, const GraphLimits& limits) {
  return GraphBuilder(input).build(limits);
}

JsonValue graph_to_json(const Graph& graph, const Input& input) {
  JsonArray nodes;
  nodes.reserve(graph.nodes.size());
  for (const auto& node : graph.nodes) {
    nodes.push_back(JsonValue::object({{"id", node.id},
                                       {"kind", to_string(kind_of(node.type))},
                                       {"type", to_string(node.type)},
                                       {"attributes", node.attributes}}));
  }
  JsonArray edges;
  edges.reserve(graph.edges.size());
  for (const auto& edge : graph.edges) {
    edges.push_back(JsonValue::object(
        {{"type", to_string(edge.type)},
         {"from", edge.from},
         {"to", edge.to},
         {"status", to_string(edge.judgement.relation)},
         {"confidence", to_string(edge.judgement.confidence)},
         {"method", JsonValue::object({{"name", edge.method}, {"version", edge.method_version}})},
         {"attributes", edge.attributes},
         {"supporting_evidence_ids", texts_to_json(edge.evidence_ids)},
         {"unverified_evidence_ids", texts_to_json(edge.unverified_ids)},
         {"time", interval_to_json(edge.time)},
         {"monotonic_ns",
          edge.monotonic.has_value()
              ? JsonValue::object({{"first", evidence::to_decimal(edge.monotonic->first)},
                                   {"last", evidence::to_decimal(edge.monotonic->last)}})
              : JsonValue()}}));
  }
  JsonArray unmapped;
  for (const auto& item : graph.unmapped) {
    unmapped.push_back(JsonValue::object(
        {{"reason", item.reason}, {"evidence_ids", texts_to_json(item.evidence_ids)}}));
  }
  auto document = header_to_json(input);
  document.set("graph_version", kGraphVersion);
  document.set("nodes", std::move(nodes));
  document.set("edges", std::move(edges));
  document.set("without_edge", std::move(unmapped));
  document.set("excluded_evidence_ids", texts_to_json(graph.excluded_ids));
  document.set("coverage", coverage_to_json(graph.coverage));
  return document;
}

}  // namespace agentforge::provenance
