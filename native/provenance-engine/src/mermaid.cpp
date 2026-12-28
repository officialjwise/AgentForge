#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <map>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/provenance/graph.hpp"
#include "output.hpp"
#include "reading.hpp"

namespace agentforge::provenance {
namespace {

constexpr std::size_t kLabelLength = 60;

/// Only what cannot mean anything to Mermaid or to HTML. The rest becomes a question mark.
[[nodiscard]] std::string label(std::string_view text) {
  constexpr std::string_view kSigns = " ._/:-";
  std::string shown;
  for (const char c : text) {
    if (shown.size() == kLabelLength) {
      shown += "...";
      break;
    }
    const bool is_plain = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                          (c >= '0' && c <= '9') || kSigns.find(c) != std::string_view::npos;
    shown += is_plain ? c : '?';
  }
  return shown;
}

[[nodiscard]] std::string describe(const Node& node) {
  const auto& about = node.attributes;
  const auto number = [&about](std::string_view name) {
    const auto value = integer_in(about, name);
    return value.has_value() ? std::to_string(*value) : std::string("unknown");
  };
  switch (node.type) {
    case NodeType::process: {
      std::string names;
      const auto* list = about.find("task_names");
      if (list != nullptr && list->if_array() != nullptr) {
        for (const auto& name : *list->if_array()) {
          if (is_true(name, "is_verified") || !node.is_verified) {
            names += " " + text_in(name, "name").value_or("");
          }
        }
      }
      return "process " + number("pid") + names;
    }
    case NodeType::file:
      return "path " + text_in(about, "requested_path").value_or("unknown");
    case NodeType::network_endpoint:
      return text_in(about, "protocol").value_or("") + " " +
             text_in(about, "address").value_or("unknown") + " port " + number("port");
    case NodeType::workload:
      return "workload " + text_in(about, "workload_id").value_or("unknown");
    case NodeType::user:
      return "user " + number("uid");
    case NodeType::collector:
      return "collector " + text_in(about, "collector_id").value_or("unknown");
    case NodeType::evidence_record:
    case NodeType::acquired_batch:
      break;
  }
  return node.id;
}

[[nodiscard]] std::string named(const std::map<std::string, std::uint64_t>& kinds) {
  std::string names;
  for (const auto& [kind, count] : kinds) {
    names += " " + label(kind);
  }
  return names.empty() ? " none" : names;
}

/// What a reader has to know before believing the picture.
[[nodiscard]] std::string about(const Input& input) {
  std::size_t excluded = 0;
  std::size_t unverifiable = 0;
  for (const auto& record : input.records) {
    excluded += record.standing == Standing::excluded ? 1U : 0U;
    unverifiable += record.standing == Standing::unverifiable ? 1U : 0U;
  }
  const auto kinds = source_kinds_of(input);
  std::string text = "Verdict: " + label(input.verdict) +
                     ". Records left out: " + std::to_string(excluded) +
                     ". Not verifiable: " + std::to_string(unverifiable) +
                     ". Kinds of source of the verified records:" + named(kinds.verified) +
                     ". Of the others:" + named(kinds.unverifiable);
  return text + (input.is_redacted ? ". Redacted." : ".");
}

[[nodiscard]] bool is_drawn(const Node& node) {
  return node.type != NodeType::evidence_record && node.type != NodeType::acquired_batch;
}

/// What stands before and after the text of a node: its shape says which kind it is.
[[nodiscard]] std::pair<std::string_view, std::string_view> shape_of(NodeKind kind) {
  switch (kind) {
    case NodeKind::activity:
      return {"([\"", "\"])"};
    case NodeKind::agent:
      return {"{{\"", "\"}}"};
    case NodeKind::entity:
      break;
  }
  return {"[\"", "\"]"};
}

}  // namespace

evidence::Result<std::string> graph_to_mermaid(const Graph& graph, const Input& input,
                                               std::size_t max_nodes) {
  using Drawn = evidence::Result<std::string>;
  const auto count = static_cast<std::size_t>(std::ranges::count_if(graph.nodes, is_drawn));
  if (count > max_nodes) {
    return Drawn::failure({evidence::ErrorCode::invalid_argument,
                           "the graph has " + std::to_string(count) +
                               " nodes to draw, and the limit is " + std::to_string(max_nodes) +
                               "; the JSON document has all of them"});
  }
  std::string text =
      "%% Evidence records and batches are not drawn. A dashed line is not observed. What rests on "
      "no verified record says: not verified.\n"
      "flowchart LR\n";
  text += "  about[\"" + about(input) + "\"]\n";
  std::map<std::string_view, std::string> names;
  for (const auto& node : graph.nodes) {
    if (!is_drawn(node)) {
      continue;
    }
    const auto name = "n" + std::to_string(names.size() + 1);
    names.emplace(node.id, name);
    const auto [before, after] = shape_of(kind_of(node.type));
    text += "  " + name + std::string(before) + label(describe(node)) +
            (node.is_verified ? "" : " - not verified") + std::string(after) + "\n";
  }
  for (const auto& edge : graph.edges) {
    const auto from = names.find(edge.from);
    const auto to = names.find(edge.to);
    if (from == names.end() || to == names.end()) {
      continue;
    }
    const bool is_solid = edge.judgement.relation == Relation::observed ||
                          edge.judgement.relation == Relation::corroborated;
    const bool is_verified = edge.unverified_ids.size() < edge.evidence_ids.size();
    text += "  " + from->second + (is_solid ? " -->|\"" : " -.->|\"") +
            std::string(to_string(edge.type)) + ", " +
            std::string(to_string(edge.judgement.relation)) +
            (is_verified ? "" : ", not verified") + "\"| " + to->second + "\n";
  }
  return Drawn::success(std::move(text));
}

}  // namespace agentforge::provenance
