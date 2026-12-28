#include "agentforge/provenance/graph.hpp"

#include <algorithm>
#include <functional>
#include <map>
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

/// Everything known about one process, from all records. What a verified record states is told
/// apart from the rest.
struct ProcessView {
  struct Exit {
    std::optional<std::int64_t> raw_code;
    bool is_verified = false;
  };
  ProcessFact identity;
  /// With whether a verified record states it.
  std::map<std::string, bool> task_names;
  std::map<std::string, bool> execs;
  std::map<std::string, Exit> exits;
  bool is_verified = false;
  /// From verified records alone when one of them names the process, also only as a parent.
  bool has_unresolved_workload = false;

  /// Does any record show it, as far as a record of this standing may rely on it?
  [[nodiscard]] bool has_exec(bool only_verified) const {
    return std::ranges::any_of(
        execs, [only_verified](const auto& exec) { return exec.second || !only_verified; });
  }
};

/// What became of a socket, and whether a verified record says so.
struct SocketView {
  struct Outcome {
    bool is_stated = false;
    bool is_verified = false;
    [[nodiscard]] bool holds_for(bool verified_record) const {
      return verified_record ? is_verified : is_stated;
    }
  };
  Outcome established;
  Outcome failed;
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
    // Verified records come first: where two name the same thing, their words are taken.
    std::ranges::sort(records, [](const Record* left, const Record* right) {
      return std::pair(!is_verified(*left), left->evidence_id) <
             std::pair(!is_verified(*right), right->evidence_id);
    });
    std::vector<std::pair<const Record*, Mapped>> mapped;
    mapped.reserve(records.size());
    for (const auto* record : records) {
      mapped.emplace_back(record, map_record(*record));
      learn(*record, mapped.back().second);
      if (processes_.size() > limits.max_nodes) {
        return Built::failure(too_many_nodes(limits));
      }
    }
    for (auto& [record, facts] : mapped) {
      if (!connect(*record, facts)) {
        return Built::failure(
            {evidence::ErrorCode::internal_error, "attributes that cannot be written as JSON"});
      }
      if (nodes_.size() + processes_.size() > limits.max_nodes) {
        return Built::failure(too_many_nodes(limits));
      }
    }
    finish();
    return Built::success(std::move(graph_));
  }

 private:
  [[nodiscard]] static bool is_verified(const Record& record) {
    return record.standing == Standing::verified;
  }

  [[nodiscard]] static evidence::Error too_many_nodes(const GraphLimits& limits) {
    return {evidence::ErrorCode::invalid_argument,
            "the graph has more than " + std::to_string(limits.max_nodes) + " nodes"};
  }

  /// Processes and what became of every socket: all of it before the first edge.
  void learn(const Record& record, const Mapped& facts) {
    for (const auto& fact : facts.processes) {
      auto& view =
          processes_
              .try_emplace(
                  fact.node_id,
                  ProcessView{.identity = fact, .task_names = {}, .execs = {}, .exits = {}})
              .first->second;
      learn_process(record, fact, view);
    }
    if (facts.socket.has_value()) {
      auto& socket = sockets_[*facts.socket];
      if (facts.unmapped == "connection_not_established") {
        note(socket.failed, record);
      } else if (is_connection(facts)) {
        note(socket.established, record);
      }
    }
  }
  static void learn_process(const Record& record, const ProcessFact& fact, ProcessView& view) {
    const bool verified = is_verified(record);
    view.is_verified = view.is_verified || verified;
    if (fact.task_name.has_value()) {
      auto& name = view.task_names[*fact.task_name];
      name = name || verified;
    }
    if (fact.kind == ProcessFact::Kind::exec) {
      view.execs.emplace(record.evidence_id, verified);
    } else if (fact.kind == ProcessFact::Kind::exit) {
      view.exits.emplace(record.evidence_id, ProcessView::Exit{.raw_code = fact.raw_exit_code,
                                                               .is_verified = verified});
    }
    if (verified || !view.is_verified) {  // Verified records come first.
      view.has_unresolved_workload = view.has_unresolved_workload || fact.has_unresolved_workload;
    }
  }
  static void note(SocketView::Outcome& outcome, const Record& record) {
    outcome.is_stated = true;
    outcome.is_verified = outcome.is_verified || is_verified(record);
  }
  [[nodiscard]] static bool is_connection(const Mapped& facts) {
    return std::ranges::any_of(facts.assertions, [](const Assertion& assertion) {
      return assertion.method == "sensor_tcp_connection";
    });
  }

  /// Another event of the same socket can say how an attempt to connect ended. Then the attempt
  /// gives neither the relation nor its other end: that comes from the event of the connection, or
  /// nothing was reached.
  void settle_attempt(Mapped& facts, bool verified) const {
    const auto is_attempt = [](const Assertion& assertion) {
      return assertion.method == "sensor_tcp_connect";
    };
    if (!facts.socket.has_value() || std::ranges::none_of(facts.assertions, is_attempt)) {
      return;
    }
    const auto& socket = sockets_.at(*facts.socket);
    if (socket.failed.holds_for(verified)) {
      facts.unmapped = "connection_not_established";
    } else if (socket.established.holds_for(verified)) {
      facts.unmapped = "part_of_an_established_connection";
    } else {
      return;
    }
    std::erase_if(facts.assertions, is_attempt);
    std::erase_if(facts.nodes,
                  [](const Node& node) { return node.type == NodeType::network_endpoint; });
  }

  [[nodiscard]] bool connect(const Record& record, Mapped& facts) {
    // A verified record is completed by verified ones only.
    const bool verified = is_verified(record);
    settle_attempt(facts, verified);
    for (auto& node : facts.nodes) {
      const auto id = node.id;
      auto& known = nodes_.emplace(id, std::move(node)).first->second;
      known.is_verified = known.is_verified || verified;
    }
    for (auto& assertion : facts.assertions) {
      if (assertion.type == EdgeType::started_by &&
          !processes_.at(assertion.to).has_exec(verified)) {
        // The record names the parent, and nothing at hand shows what that process was.
        assertion.claim = Claim::unresolved;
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
    exits.reserve(view.exits.size());
    for (const auto& [evidence_id, exit] : view.exits) {
      exits.push_back(
          JsonValue::object({{"evidence_id", evidence_id},
                             {"is_verified", exit.is_verified},
                             {"raw_exit_code", exit.raw_code.has_value() ? JsonValue(*exit.raw_code)
                                                                         : JsonValue()}}));
    }
    JsonArray execs;
    execs.reserve(view.execs.size());
    for (const auto& [evidence_id, verified] : view.execs) {
      execs.push_back(JsonValue::object({{"evidence_id", evidence_id}, {"is_verified", verified}}));
    }
    JsonArray names;
    names.reserve(view.task_names.size());
    for (const auto& [name, verified] : view.task_names) {
      names.push_back(JsonValue::object({{"name", name}, {"is_verified", verified}}));
    }
    return {.id = id,
            .type = NodeType::process,
            .attributes = JsonValue::object(
                {{"boot_id", view.identity.boot_id},
                 {"pid", view.identity.pid},
                 {"start_time_ns", evidence::to_decimal(view.identity.start_time_ns)},
                 {"task_names", std::move(names)},
                 {"execs", std::move(execs)},
                 {"exits", std::move(exits)},
                 {"has_unresolved_workload", view.has_unresolved_workload}}),
            .is_verified = view.is_verified};
  }

  /// The time from the first record to the last. A side that is open for one record is open for
  /// all.
  static void cover_time(Edge& edge, const std::vector<const Record*>& records) {
    bool is_first = true;
    bool has_clock = true;
    const auto& origin = *records.front();
    for (const auto* each : records) {
      const auto& record = *each;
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
        const auto known = edge.monotonic.value_or(MonotonicRange{.first = now, .last = now});
        edge.monotonic =
            MonotonicRange{.first = std::min(known.first, now), .last = std::max(known.last, now)};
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
    // One edge has one method, so all of its records make the same kind of claim. A rule can still
    // be more confident of one record than of another, and one can leave open what another shows:
    // the least of them counts. Where verified records state it, the others have no say.
    const bool has_verified = std::ranges::any_of(
        view.backings, [](const Backing& backing) { return is_verified(*backing.record); });
    auto confidence = Confidence::high;
    auto claim = Claim::stated;
    std::vector<const Record*> decisive;
    for (const auto& backing : view.backings) {
      const auto& record = *backing.record;
      supports.push_back({.evidence_id = record.evidence_id,
                          .source_id = record.stream.source_id,
                          .source_type = record.source_type,
                          .collector_id = record.collector_id,
                          .is_verified = is_verified(record)});
      edge.evidence_ids.push_back(record.evidence_id);
      if (!is_verified(record)) {
        edge.unverified_ids.push_back(record.evidence_id);
        if (has_verified) {
          continue;
        }
      }
      claim = std::max(claim, backing.claim);
      confidence = std::max(confidence, backing.rule_confidence);
      decisive.push_back(&record);
    }
    std::ranges::sort(edge.evidence_ids);
    std::ranges::sort(edge.unverified_ids);
    edge.judgement = judge(claim, confidence, supports);
    cover_time(edge, decisive);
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
      std::ranges::sort(ids);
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
  /// By "process/cookie".
  std::map<std::string, SocketView, std::less<>> sockets_;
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
                                       {"is_verified", node.is_verified},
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
  unmapped.reserve(graph.unmapped.size());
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
