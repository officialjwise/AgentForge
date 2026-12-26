#include "agentforge/provenance/graph.hpp"

#include <algorithm>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "records.hpp"

namespace agentforge::provenance {
namespace {

using testing::input_of;
using testing::kBootB;
using testing::Sensor;

[[nodiscard]] Graph graph_of(const Input& input) {
  auto graph = build_graph(input);
  EXPECT_TRUE(graph);
  return std::move(graph).value();
}
/// The edges of one type from one place, or from anywhere.
[[nodiscard]] std::vector<Edge> edges(const Graph& graph, EdgeType type,
                                      std::string_view to_prefix = "") {
  std::vector<Edge> found;
  std::ranges::copy_if(graph.edges, std::back_inserter(found), [&](const Edge& edge) {
    return edge.type == type && edge.to.starts_with(to_prefix);
  });
  return found;
}
[[nodiscard]] const Node* node(const Graph& graph, std::string_view id) {
  const auto found = std::ranges::find(graph.nodes, id, &Node::id);
  return found == graph.nodes.end() ? nullptr : &*found;
}
[[nodiscard]] std::vector<std::string> without_edge(const Graph& graph, std::string_view reason) {
  const auto found = std::ranges::find(graph.unmapped, reason, &Unmapped::reason);
  return found == graph.unmapped.end() ? std::vector<std::string>() : found->evidence_ids;
}
[[nodiscard]] std::string access_of(const Edge& edge) {
  return testing::text(*edge.attributes.find("access"));
}

constexpr std::string_view kProcess7 = "process:00000000-0000-4000-8000-00000000000a/7/7000";

TEST(GraphTest, AnExecStatesTheProcessItsUserItsCollectorAndItsParent) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  sensor.exec(7, 1);
  sensor.exit(7, 256);
  const auto graph = graph_of(input_of(sensor.records));

  const auto* process = node(graph, kProcess7);
  ASSERT_NE(process, nullptr);
  EXPECT_EQ(testing::text(process->attributes),
            R"({"boot_id":"00000000-0000-4000-8000-00000000000a",)"
            R"("exec_evidence_ids":["evd_a_1002"],)"
            R"("exits":[{"evidence_id":"evd_a_1003","raw_exit_code":256}],)"
            R"("has_unresolved_workload":false,"pid":7,"start_time_ns":"7000",)"
            R"("task_names":["task-7"]})");
  const auto parents = edges(graph, EdgeType::started_by);
  ASSERT_EQ(parents.size(), 1U);
  EXPECT_EQ(parents.front().from, kProcess7);
  EXPECT_EQ(parents.front().judgement.relation, Relation::observed);
  EXPECT_EQ(parents.front().evidence_ids, std::vector<std::string>{"evd_a_1002"});
  EXPECT_EQ(edges(graph, EdgeType::associated, "user:").size(), 2U);
  EXPECT_EQ(edges(graph, EdgeType::observed_by, "collector:col-a").size(), 2U);
  EXPECT_EQ(edges(graph, EdgeType::derived_from, "batch:").size(), 3U);
  // Nothing says which program file was run, so no edge does.
  EXPECT_TRUE(edges(graph, EdgeType::used).empty());
}

TEST(GraphTest, AParentWithoutAnExecRecordIsUnknown) {
  Sensor sensor;
  sensor.exec(7, 1);
  const auto graph = graph_of(input_of(sensor.records));
  const auto parents = edges(graph, EdgeType::started_by);
  ASSERT_EQ(parents.size(), 1U);
  EXPECT_EQ(parents.front().judgement.relation, Relation::unknown);
  EXPECT_EQ(parents.front().judgement.confidence, Confidence::none);
  EXPECT_NE(node(graph, parents.front().to), nullptr);
}

/// The same process number on another boot, or with another start, is another process.
TEST(GraphTest, AProcessNumberIsNoProcess) {
  Sensor here("a");
  here.exec(7, std::nullopt);
  Sensor elsewhere("b", kBootB);
  elsewhere.exec(7, std::nullopt);
  auto& reused = here.exec(7, std::nullopt);
  auto process = *reused.event.find("process");
  process.set("start_time_ns", "7001");
  reused.event.set("process", process);
  const auto graph = graph_of(input_of(here, elsewhere));
  EXPECT_EQ(std::ranges::count(graph.nodes, NodeType::process, &Node::type), 3);
  // A user number means something on one machine only.
  EXPECT_EQ(std::ranges::count(graph.nodes, NodeType::user, &Node::type), 2);
}

TEST(GraphTest, UnverifiedRecordsNeverMakeAnObservation) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  sensor.exec(7, 1);
  sensor.file(7, "{}");
  sensor.network(7, "{}");
  for (auto& record : sensor.records) {
    record.standing = Standing::unverifiable;
  }
  const auto graph = graph_of(input_of(sensor.records));
  ASSERT_FALSE(graph.edges.empty());
  for (const auto& edge : graph.edges) {
    EXPECT_EQ(edge.judgement.relation, Relation::inferred) << to_string(edge.type);
    EXPECT_EQ(edge.judgement.confidence, Confidence::low);
    EXPECT_EQ(edge.unverified_ids, edge.evidence_ids);
  }
}

TEST(GraphTest, AnExcludedRecordSupportsNothingAndIsNamed) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  sensor.exec(7, 1).standing = Standing::excluded;
  const auto graph = graph_of(input_of(sensor.records));
  EXPECT_EQ(graph.excluded_ids, std::vector<std::string>{"evd_a_1002"});
  EXPECT_EQ(node(graph, kProcess7), nullptr);
  EXPECT_EQ(node(graph, "record:evd_a_1002"), nullptr);
}

TEST(GraphTest, AWorkloadIsInferredAsFarAsItsMethodGoes) {
  const auto confidence_of = [](std::string_view workload) {
    Sensor sensor;
    sensor.file(7, workload);
    const auto graph = graph_of(input_of(sensor.records));
    const auto found = edges(graph, EdgeType::associated, "workload:");
    EXPECT_EQ(found.size(), 1U) << workload;
    EXPECT_TRUE(found.empty() || found.front().judgement.relation == Relation::inferred);
    return found.empty() ? Confidence::none : found.front().judgement.confidence;
  };
  EXPECT_EQ(confidence_of(R"({"workload":{"id":"w1","attribution_method":"configured_cgroup",)"
                          R"("confidence":"high"}})"),
            Confidence::high);
  EXPECT_EQ(confidence_of(R"({"workload":{"id":"w1","attribution_method":"cgroup_path_pattern",)"
                          R"("confidence":"medium"}})"),
            Confidence::medium);
  // A pattern does not become certain because a record says so.
  EXPECT_EQ(confidence_of(R"({"workload":{"id":"w1","attribution_method":"cgroup_path_pattern",)"
                          R"("confidence":"high"}})"),
            Confidence::medium);
  EXPECT_EQ(confidence_of(R"({"workload":{"id":"w1","attribution_method":"proc_lookup",)"
                          R"("confidence":"high"}})"),
            Confidence::low);
  EXPECT_EQ(confidence_of(R"({"workload":{"id":"w1"}})"), Confidence::low);
}

TEST(GraphTest, AnUnresolvedWorkloadIsSaidAndNotInvented) {
  Sensor sensor;
  sensor.file(7, R"({"workload":{"id":null,"attribution_method":"unknown","confidence":"none"}})");
  const auto graph = graph_of(input_of(sensor.records));
  EXPECT_TRUE(edges(graph, EdgeType::associated, "workload:").empty());
  EXPECT_EQ(*node(graph, kProcess7)->attributes.find("has_unresolved_workload")->if_bool(), true);
}

TEST(GraphTest, AnOpenSaysWhatWasAskedForAndNeverThatSomethingWasWritten) {
  const auto access = [](std::string_view flags) {
    Sensor sensor;
    sensor.file(7, flags);
    const auto graph = graph_of(input_of(sensor.records));
    const auto used = edges(graph, EdgeType::used);
    EXPECT_EQ(used.size(), 1U);
    EXPECT_TRUE(edges(graph, EdgeType::generated).empty());
    return used.empty() ? std::string() : access_of(used.front());
  };
  EXPECT_EQ(access("{}"), R"(["read_requested"])");
  EXPECT_EQ(access(R"({"flags":{"names":["O_WRONLY","O_CREAT","O_TRUNC"]}})"),
            R"(["create_requested","truncate_requested","write_requested"])");
  EXPECT_EQ(access(R"({"flags":{"names":["O_RDWR"]}})"), R"(["read_requested","write_requested"])");
  EXPECT_EQ(access(R"({"flags":{"names":["O_RDONLY","O_PATH"]}})"), R"(["path_only"])");
  EXPECT_EQ(access(R"({"flags":null})"), R"(["unknown"])");
}

TEST(GraphTest, AFailedCallUsedNothing) {
  Sensor sensor;
  sensor.file(7, R"({"result":"ENOENT","errno":2})");
  const auto graph = graph_of(input_of(sensor.records));
  EXPECT_TRUE(edges(graph, EdgeType::used).empty());
  EXPECT_EQ(without_edge(graph, "call_failed"), std::vector<std::string>{"evd_a_1001"});
}

/// Two records name one path node only when the text means the same thing for both.
TEST(GraphTest, PathsAreMergedOnlyWhereTheyMeanTheSame) {
  const auto paths = [](std::string_view first, std::string_view second) {
    Sensor sensor;
    sensor.file(7, first);
    sensor.file(8, second);
    const auto graph = graph_of(input_of(sensor.records));
    return std::ranges::count(graph.nodes, NodeType::file, &Node::type);
  };
  EXPECT_EQ(paths("{}", "{}"), 1);
  EXPECT_EQ(paths("{}", R"({"path":"/work/b"})"), 2);
  EXPECT_EQ(paths("{}", R"({"cgroup_id":"43"})"), 2);
  EXPECT_EQ(paths(R"({"cgroup_id":null})", R"({"cgroup_id":null})"), 2);
  EXPECT_EQ(paths(R"({"path":"a"})", R"({"path":"a"})"), 2);
  EXPECT_EQ(paths(R"({"path_truncated":true})", R"({"path_truncated":true})"), 2);
  constexpr std::string_view kRedacted =
      R"({"path":"/home/<redacted>","path_redaction":"prefix_only"})";
  EXPECT_EQ(paths(kRedacted, kRedacted), 2);
  constexpr std::string_view kUnreadable = R"({"path":null,"path_redaction":"unavailable"})";
  EXPECT_EQ(paths(kUnreadable, kUnreadable), 2);
}

TEST(GraphTest, ARenameLinksTheTwoNames) {
  constexpr std::string_view kRename =
      R"({"operation":"rename","new_path":"/work/b","new_path_redaction":"verbatim",)"
      R"("new_path_truncated":false,"flags":{"names":[]}})";
  Sensor sensor;
  sensor.file(7, kRename);
  const auto graph = graph_of(input_of(sensor.records));
  const auto derived = edges(graph, EdgeType::derived_from, "file:");
  ASSERT_EQ(derived.size(), 1U);
  EXPECT_TRUE(derived.front().from.ends_with("/work/b"));
  EXPECT_TRUE(derived.front().to.ends_with("/work/a"));
  EXPECT_EQ(edges(graph, EdgeType::used).size(), 2U);

  Sensor swapping;
  swapping.file(7, kRename).event.set("flags", testing::json(R"({"names":["RENAME_EXCHANGE"]})"));
  EXPECT_EQ(edges(graph_of(input_of(swapping.records)), EdgeType::derived_from, "file:").size(),
            2U);
}

TEST(GraphTest, AConnectionIsUsedWhenItWasEstablished) {
  constexpr std::string_view kConnect = R"({"operation":"tcp_connect","old_state":"close"})";
  constexpr std::string_view kRefused = R"({"operation":"tcp_close","old_state":"syn_sent"})";
  {
    Sensor sensor;
    sensor.network(7, kConnect);
    sensor.network(7, "{}");
    sensor.network(7, R"({"operation":"tcp_close","old_state":"last_ack"})");
    const auto graph = graph_of(input_of(sensor.records));
    const auto used = edges(graph, EdgeType::used);
    ASSERT_EQ(used.size(), 1U);
    EXPECT_EQ(used.front().judgement.relation, Relation::observed);
    EXPECT_EQ(used.front().evidence_ids.size(), 2U);
    EXPECT_EQ(without_edge(graph, "part_of_an_established_connection").size(), 1U);
  }
  {
    Sensor sensor;
    sensor.network(7, kConnect);
    sensor.network(7, kRefused);
    const auto graph = graph_of(input_of(sensor.records));
    EXPECT_TRUE(edges(graph, EdgeType::used).empty());
    EXPECT_EQ(without_edge(graph, "connection_not_established").size(), 2U);
  }
  {
    // Nobody says what became of it.
    Sensor sensor;
    sensor.network(7, kConnect);
    const auto used = edges(graph_of(input_of(sensor.records)), EdgeType::used);
    ASSERT_EQ(used.size(), 1U);
    EXPECT_EQ(used.front().judgement.relation, Relation::unknown);
  }
}

TEST(GraphTest, OnlyAPublicAddressIsTheSameEverywhere) {
  const auto endpoints = [](std::string_view members) {
    Sensor here("a");
    here.network(7, members);
    Sensor elsewhere("b", kBootB);
    elsewhere.network(7, members);
    const auto graph = graph_of(input_of(here, elsewhere));
    return std::ranges::count(graph.nodes, NodeType::network_endpoint, &Node::type);
  };
  EXPECT_EQ(endpoints("{}"), 2);
  EXPECT_EQ(endpoints(R"({"dst_addr":"127.0.0.1","addr_scope":"loopback"})"), 2);
  EXPECT_EQ(endpoints(R"({"dst_addr":"93.184.216.34","addr_scope":"public"})"), 1);
}

TEST(GraphTest, WhatHasNoMappingIsNamed) {
  Sensor sensor;
  sensor.add("agent.tool_call", testing::json("{}"), 10);
  sensor.add("sensor.file", testing::json("{}"), 11);
  sensor.network(7, R"({"operation":"udp_connect"})");
  sensor.network(7, R"({"dst_addr":null})");
  sensor.lifecycle(R"({"lifecycle_type":"heartbeat"})");
  const auto graph = graph_of(input_of(sensor.records));
  EXPECT_EQ(without_edge(graph, "no_mapping_for_event_type").size(), 1U);
  EXPECT_EQ(without_edge(graph, "event_not_readable").size(), 1U);
  EXPECT_EQ(without_edge(graph, "no_mapping_for_operation").size(), 1U);
  EXPECT_EQ(without_edge(graph, "remote_side_unknown").size(), 1U);
  EXPECT_EQ(graph.unmapped.size(), 4U);
}

TEST(GraphTest, TheTimeOfAnEdgeIsOnlyAsKnownAsItsRecords) {
  Sensor sensor;
  auto& first = sensor.file(7, "{}", 200);
  first.event_time = testing::utc("2026-03-01T12:00:00Z");
  first.event_uncertainty_ms = 500;
  auto& second = sensor.file(7, "{}", 260);
  second.event_time = testing::utc("2026-03-01T12:00:10Z");
  second.event_uncertainty_ms = 1'500;
  auto edge = edges(graph_of(input_of(sensor.records)), EdgeType::used).front();
  EXPECT_EQ(edge.time.from, testing::utc("2026-03-01T11:59:59.5Z"));
  EXPECT_EQ(edge.time.to, testing::utc("2026-03-01T12:00:11.5Z"));
  EXPECT_EQ(edge.monotonic->first, 200U);
  EXPECT_EQ(edge.monotonic->last, 260U);

  sensor.records.back().event_uncertainty_ms.reset();
  edge = edges(graph_of(input_of(sensor.records)), EdgeType::used).front();
  EXPECT_FALSE(edge.time.from.has_value());
  EXPECT_FALSE(edge.time.to.has_value());
  EXPECT_EQ(edge.time.basis, TimeBasis::none);

  // An observation says until when, and not since when.
  sensor.records.back().event_time.reset();
  sensor.records.back().observed_time = testing::utc("2026-03-01T12:00:20Z");
  sensor.records.back().observed_uncertainty_ms = 1'000;
  edge = edges(graph_of(input_of(sensor.records)), EdgeType::used).front();
  EXPECT_FALSE(edge.time.from.has_value());
  EXPECT_EQ(edge.time.to, testing::utc("2026-03-01T12:00:21Z"));
  EXPECT_EQ(edge.time.basis, TimeBasis::observed_time);
}

/// What is left of a path or an address in a redacted export names nothing.
TEST(GraphTest, RedactedRecordsShareNoFileAndNoEndpoint) {
  Sensor sensor;
  for (int count = 0; count < 2; ++count) {
    sensor.file(7, "{}");
    sensor.network(7, "{}");
  }
  EXPECT_EQ(edges(graph_of(input_of(sensor.records)), EdgeType::used).size(), 2U);
  for (auto& record : sensor.records) {
    record.is_redacted = true;
    record.standing = Standing::unverifiable;
  }
  EXPECT_EQ(edges(graph_of(input_of(sensor.records)), EdgeType::used).size(), 4U);
}

TEST(GraphTest, TheOrderOfTheInputDoesNotMatter) {
  Sensor sensor;
  sensor.lifecycle(R"({"lifecycle_type":"sensor_start","hooks":[]})");
  for (int pid = 1; pid < 12; ++pid) {
    sensor.exec(pid, pid / 2);
    sensor.file(pid, pid % 2 == 0 ? "{}" : R"({"path":"relative"})");
    sensor.network(pid, "{}");
    sensor.exit(pid, 0);
  }
  auto input = input_of(sensor.records);
  const auto once = testing::text(graph_to_json(graph_of(input), input));
  testing::Numbers numbers(42);
  for (int round = 0; round < 20; ++round) {
    numbers.shuffle(input.records);
    ASSERT_EQ(testing::text(graph_to_json(graph_of(input), input)), once);
  }
}

TEST(GraphTest, AboveTheLimitThereIsNoGraph) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  sensor.exec(2, 1);
  EXPECT_FALSE(build_graph(input_of(sensor.records), {.max_nodes = 3}));
  EXPECT_TRUE(build_graph(input_of({}), {.max_nodes = 0}));
}

TEST(MermaidTest, NothingFromTheEvidenceCanEndALabel) {
  Sensor sensor;
  sensor.file(7, R"({"path":"/a\"]; click n1 \"javascript:alert(1)\" <img src=x>\n%%{init}%%"})");
  const auto input = input_of(sensor.records);
  const auto drawn = graph_to_mermaid(graph_of(input), input, 200);
  ASSERT_TRUE(drawn);
  EXPECT_NE(drawn.value().find("[\"path /a??? click n1 ?javascript:alert?1??"), std::string::npos)
      << drawn.value();
  EXPECT_EQ(drawn.value().find("<img"), std::string::npos);
  EXPECT_EQ(drawn.value().find("%%{"), std::string::npos);
  EXPECT_EQ(drawn.value().find("evd_"), std::string::npos);
}

TEST(MermaidTest, ALargeGraphIsRefused) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  const auto input = input_of(sensor.records);
  const auto graph = graph_of(input);
  EXPECT_TRUE(graph_to_mermaid(graph, input, 3));
  EXPECT_FALSE(graph_to_mermaid(graph, input, 2));
}

/// A picture is passed on without the document it belongs to.
TEST(MermaidTest, ADrawingSaysWhatItIsWorth) {
  Sensor sensor;
  sensor.exec(1, std::nullopt).standing = Standing::excluded;
  sensor.exec(2, std::nullopt).standing = Standing::unverifiable;
  sensor.exec(3, std::nullopt).event.set("source_kind", "\"] <b>");
  auto input = input_of(sensor.records);
  input.verdict = "fail";
  const auto drawn = graph_to_mermaid(graph_of(input), input, 200);
  ASSERT_TRUE(drawn);
  EXPECT_NE(drawn.value().find("Verdict: fail. Records left out: 1. Not verifiable: 1. Kinds of "
                               "source: not_readable synthetic_fixture."),
            std::string::npos)
      << drawn.value();
}

}  // namespace
}  // namespace agentforge::provenance
