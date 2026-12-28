#include "agentforge/provenance/graph.hpp"

#include <algorithm>
#include <cstddef>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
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
            R"("execs":[{"evidence_id":"evd_a_1002","is_verified":true}],)"
            R"("exits":[{"evidence_id":"evd_a_1003","is_verified":true,"raw_exit_code":256}],)"
            R"("has_unresolved_workload":false,"pid":7,"start_time_ns":"7000",)"
            R"("task_names":[{"is_verified":true,"name":"task-7"}]})");
  EXPECT_TRUE(process->is_verified);
  const auto parents = edges(graph, EdgeType::started_by);
  ASSERT_EQ(parents.size(), 1U);
  EXPECT_EQ(parents.front().from, kProcess7);
  // The kernel can have given it another parent before the exec, so this is a conclusion.
  EXPECT_EQ(parents.front().judgement,
            (Judgement{.relation = Relation::inferred, .confidence = Confidence::medium}));
  EXPECT_EQ(parents.front().method, "sensor_parent_at_exec");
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

TEST(GraphTest, AnUnverifiableExecDoesNotShowTheParentOfAVerifiedOne) {
  Sensor sensor;
  sensor.exec(1, std::nullopt).standing = Standing::unverifiable;
  sensor.exec(7, 1);
  auto graph = graph_of(input_of(sensor.records));
  EXPECT_EQ(edges(graph, EdgeType::started_by).front().judgement.relation, Relation::unknown);
  EXPECT_EQ(
      testing::text(
          *node(graph, edges(graph, EdgeType::started_by).front().to)->attributes.find("execs")),
      R"([{"evidence_id":"evd_a_1001","is_verified":false}])");

  // The same relation from a record that is not verified itself.
  sensor.records.back().standing = Standing::unverifiable;
  graph = graph_of(input_of(sensor.records));
  EXPECT_EQ(edges(graph, EdgeType::started_by).front().judgement,
            (Judgement{.relation = Relation::inferred, .confidence = Confidence::low}));
}

TEST(GraphTest, AnUnverifiableEndDoesNotDecideAVerifiedConnect) {
  constexpr std::string_view kConnect = R"({"operation":"tcp_connect","old_state":"close"})";
  for (const std::string_view end :
       {std::string_view(R"({"operation":"tcp_close","old_state":"syn_sent"})"),
        std::string_view("{}")}) {
    Sensor sensor;
    sensor.network(7, kConnect);
    sensor.network(7, end).standing = Standing::unverifiable;
    const auto graph = graph_of(input_of(sensor.records));
    const auto used = edges(graph, EdgeType::used);
    const auto connect = std::ranges::find(used, "sensor_tcp_connect", &Edge::method);
    ASSERT_NE(connect, used.end()) << end;
    EXPECT_EQ(connect->judgement.relation, Relation::unknown);
    for (const auto& item : graph.unmapped) {
      EXPECT_EQ(item.evidence_ids, std::vector<std::string>{"evd_a_1002"}) << item.reason;
    }
  }
}

TEST(GraphTest, WhatOnlyAnUnverifiableRecordSaysAboutAProcessIsMarked) {
  Sensor sensor;
  sensor.exec(7, std::nullopt);
  sensor.exit(7, 0).standing = Standing::unverifiable;
  auto process = *sensor.records.back().event.find("process");
  process.set("comm", "other");
  sensor.records.back().event.set("process", process);
  sensor.exec(8, std::nullopt).standing = Standing::unverifiable;
  const auto graph = graph_of(input_of(sensor.records));
  const auto& known = *node(graph, kProcess7);
  EXPECT_TRUE(known.is_verified);
  EXPECT_EQ(testing::text(*known.attributes.find("task_names")),
            R"([{"is_verified":false,"name":"other"},{"is_verified":true,"name":"task-7"}])");
  EXPECT_EQ(testing::text(*known.attributes.find("exits")),
            R"([{"evidence_id":"evd_a_1002","is_verified":false,"raw_exit_code":0}])");
  EXPECT_EQ(std::ranges::count_if(graph.nodes,
                                  [](const Node& each) {
                                    return each.type == NodeType::process && !each.is_verified;
                                  }),
            1);
}

/// Everything the graph says on the ground of verified records, as text.
[[nodiscard]] std::string on_verified_ground(const Graph& graph) {
  const auto verified_part = [](const Node& each) {
    if (each.type != NodeType::process) {
      return testing::text(each.attributes);
    }
    auto attributes = each.attributes;
    for (const auto* name : {"task_names", "execs", "exits"}) {
      evidence::JsonArray kept;
      for (const auto& item : *each.attributes.find(name)->if_array()) {
        if (*item.find("is_verified")->if_bool()) {
          kept.push_back(item);
        }
      }
      attributes.set(name, std::move(kept));
    }
    return testing::text(attributes);
  };
  const auto moment = [](const std::optional<evidence::UtcTime>& time) {
    return time.has_value() ? evidence::format_utc(*time) : std::string("open");
  };
  std::string text;
  std::vector<std::string> verified_records;
  for (const auto& each : graph.nodes) {
    if (each.is_verified) {
      text += each.id + " " + verified_part(each) + "\n";
      if (each.type == NodeType::evidence_record) {
        verified_records.push_back(each.id.substr(std::string_view("record:").size()));
      }
    }
  }
  for (const auto& edge : graph.edges) {
    if (edge.evidence_ids.size() == edge.unverified_ids.size()) {
      continue;
    }
    text += edge.from + " " + std::string(to_string(edge.type)) + " " + edge.to + " " +
            std::string(to_string(edge.judgement.relation)) + " " +
            std::string(to_string(edge.judgement.confidence)) + " " + edge.method + " " +
            testing::text(edge.attributes) + " " + moment(edge.time.from) + " " +
            moment(edge.time.to) + " " + std::string(to_string(edge.time.basis));
    if (edge.monotonic.has_value()) {
      text +=
          " " + std::to_string(edge.monotonic->first) + "-" + std::to_string(edge.monotonic->last);
    }
    for (const auto& id : edge.evidence_ids) {
      text +=
          std::ranges::find(edge.unverified_ids, id) == edge.unverified_ids.end() ? " " + id : "";
    }
    text += "\n";
  }
  for (const auto& item : graph.unmapped) {
    for (const auto& id : item.evidence_ids) {
      text += std::ranges::find(verified_records, id) == verified_records.end()
                  ? ""
                  : item.reason + " " + id + "\n";
    }
  }
  return text;
}

/// Records of a few processes, about half of them unverifiable. Both kinds name the same collector,
/// boot, processes, paths and sockets.
[[nodiscard]] std::vector<Record> mixed_records(testing::Numbers& numbers) {
  Sensor sensor;
  for (int index = 0; index < 14; ++index) {
    const auto pid = static_cast<int>(1 + numbers.below(4));
    const auto at = 1 + numbers.below(1'000);
    const auto kind = numbers.below(6);
    const auto* const cookie =
        numbers.below(2) == 0 ? R"("socket_cookie":"1")" : R"("socket_cookie":"2")";
    const auto network = [&](std::string_view members) -> Record& {
      return sensor.network(pid, "{" + std::string(members) + "," + cookie + "}", at);
    };
    const auto next = [&]() -> Record& {
      switch (kind) {
        case 0:
          return sensor.exec(pid, static_cast<int>(1 + numbers.below(4)), at);
        case 1:
          return sensor.exit(pid, static_cast<int>(numbers.below(3)), at);
        case 2:
          return sensor.file(pid, numbers.below(2) == 0 ? "{}" : R"({"result":"ENOENT"})", at);
        case 3:
          return network(R"("operation":"tcp_connect","old_state":"close")");
        case 4:
          return network(R"("operation":"tcp_close","old_state":"syn_sent")");
        default:
          return network(R"("operation":"tcp_established","addr_scope":"unknown")");
      }
    };
    auto& record = next();
    if (numbers.below(3) != 0) {
      record.event_time = testing::utc("2026-03-01T12:00:00Z");
      record.event_time->seconds += static_cast<std::int64_t>(numbers.below(100));
      record.event_uncertainty_ms = 1 + numbers.below(900);
    }
    if (numbers.below(5) == 0) {
      record.event.set("workload",
                       testing::json(numbers.below(2) == 0
                                         ? R"({"id":null})"
                                         : R"({"id":"w1","attribution_method":"proc_lookup"})"));
    }
    if (numbers.below(2) == 0) {
      record.standing = Standing::unverifiable;
      record.batch_id.reset();
    }
  }
  return std::move(sensor.records);
}

/// Whatever somebody adds who holds no trusted key, nothing that is said on the ground of verified
/// records changes.
TEST(GraphTest, UnverifiableRecordsChangeNothingThatRestsOnVerifiedOnes) {
  testing::Numbers numbers(97);
  std::size_t mixed = 0;
  for (int round = 0; round < 300; ++round) {
    const auto records = mixed_records(numbers);
    auto verified_alone = records;
    std::erase_if(verified_alone,
                  [](const Record& each) { return each.standing != Standing::verified; });
    const auto together = graph_of(input_of(records));
    ASSERT_EQ(on_verified_ground(together),
              on_verified_ground(graph_of(input_of(std::move(verified_alone)))))
        << round;
    mixed += static_cast<std::size_t>(std::ranges::count_if(together.edges, [](const Edge& edge) {
      return !edge.unverified_ids.empty() && edge.unverified_ids.size() < edge.evidence_ids.size();
    }));
  }
  EXPECT_GT(mixed, 100U) << "the test needs relations with records of both kinds";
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

/// A verified record names the process only as a parent. What an unverified one says about it is
/// not put into a node that counts as verified.
TEST(GraphTest, AnUnverifiedRecordSaysNothingAboutTheWorkloadOfAVerifiedParent) {
  Sensor sensor;
  sensor.exec(8, 7);
  sensor.file(7, R"({"workload":{"id":null,"attribution_method":"unknown","confidence":"none"}})")
      .standing = Standing::unverifiable;
  const auto graph = graph_of(input_of(sensor.records));
  const auto* parent = node(graph, kProcess7);
  ASSERT_NE(parent, nullptr);
  EXPECT_TRUE(parent->is_verified);
  EXPECT_EQ(*parent->attributes.find("has_unresolved_workload")->if_bool(), false);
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

/// An attempt that failed reached nothing, so its other end is not in the graph. An unverified
/// record that says otherwise gives an end of its own, and that one does not count as verified.
TEST(GraphTest, AFailedAttemptLeavesNoEndpoint) {
  const auto endpoint_of = [](const Graph& graph) {
    const auto found = std::ranges::find(graph.nodes, NodeType::network_endpoint, &Node::type);
    return found == graph.nodes.end() ? nullptr : &*found;
  };
  Sensor sensor;
  sensor.network(7, R"({"operation":"tcp_connect","old_state":"close"})");
  sensor.network(7, R"({"operation":"tcp_close","old_state":"syn_sent"})");
  auto graph = graph_of(input_of(sensor.records));
  EXPECT_EQ(endpoint_of(graph), nullptr);

  sensor.network(7, "{}").standing = Standing::unverifiable;
  graph = graph_of(input_of(sensor.records));
  ASSERT_NE(endpoint_of(graph), nullptr);
  EXPECT_FALSE(endpoint_of(graph)->is_verified);
}

/// Many ways lead to a closed socket. Only some of them begin with a connection.
TEST(GraphTest, ACloseShowsAConnectionOnlyAfterAStateThatNeedsOne) {
  const auto graph_after = [](const std::string& old_state) {
    Sensor sensor;
    sensor.network(7, R"({"operation":"tcp_close","old_state":)" + old_state + "}");
    return graph_of(input_of(sensor.records));
  };
  for (const auto* state : {R"("established")", R"("close_wait")", R"("time_wait")"}) {
    EXPECT_EQ(edges(graph_after(state), EdgeType::used).size(), 1U) << state;
  }
  for (const auto* state : {R"("listen")", R"("close")", R"("syn_recv")", "null"}) {
    const auto graph = graph_after(state);
    EXPECT_TRUE(edges(graph, EdgeType::used).empty()) << state;
    EXPECT_EQ(without_edge(graph, "no_connection_shown").size(), 1U) << state;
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

/// Redacted is not the same as unknown.
TEST(GraphTest, WhatRedactionTookOutIsNotCalledUnknown) {
  constexpr std::string_view kTakenOut = R"({"id":null,"resolution_method":"static_cgroup_map"})";
  constexpr std::string_view kNotFound = R"({"id":null,"resolution_method":"none"})";
  const auto graph_with = [](bool is_redacted, std::string_view path, std::string_view workload) {
    Sensor sensor;
    auto& file = sensor.file(7, path);
    file.event.set("workload", testing::json(workload));
    sensor.network(7, R"({"dst_addr":null,"dst_port":null})");
    for (auto& record : sensor.records) {
      record.is_redacted = is_redacted;
      record.standing = is_redacted ? Standing::unverifiable : Standing::verified;
    }
    return graph_of(input_of(sensor.records));
  };
  const auto relative_to = [](const Graph& graph) {
    const auto file = std::ranges::find(graph.nodes, NodeType::file, &Node::type);
    return testing::text(*file->attributes.find("relative_to"));
  };
  constexpr std::string_view kMasked = R"({"path":"<redacted>","path_redaction":"redacted"})";

  const auto has_unresolved_workload = [](const Graph& graph) {
    return *node(graph, kProcess7)->attributes.find("has_unresolved_workload")->if_bool();
  };

  const auto redacted = graph_with(true, kMasked, kTakenOut);
  EXPECT_FALSE(has_unresolved_workload(redacted));
  EXPECT_TRUE(has_unresolved_workload(graph_with(true, kMasked, kNotFound)));
  EXPECT_EQ(relative_to(redacted), "null");
  EXPECT_EQ(without_edge(redacted, "remote_side_redacted").size(), 1U);
  EXPECT_TRUE(without_edge(redacted, "remote_side_unknown").empty());

  const auto full = graph_with(false, R"({"path":"notes.txt"})", kNotFound);
  EXPECT_TRUE(has_unresolved_workload(full));
  EXPECT_EQ(relative_to(full), R"("cwd")");
  EXPECT_EQ(without_edge(full, "remote_side_unknown").size(), 1U);
  // The sensor can leave a path out itself, or not be able to read it.
  EXPECT_EQ(relative_to(graph_with(false, kMasked, kNotFound)), "null");
  EXPECT_EQ(
      relative_to(graph_with(false, R"({"path":null,"path_redaction":"unavailable"})", kNotFound)),
      "null");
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
  EXPECT_NE(drawn.value().find("process 2 task-2 - not verified"), std::string::npos);
  EXPECT_NE(drawn.value().find("process 3 task-3\""), std::string::npos);
  EXPECT_NE(drawn.value().find("Verdict: fail. Records left out: 1. Not verifiable: 1. Kinds of "
                               "source of the verified records: not_readable. Of the others: "
                               "synthetic_fixture."),
            std::string::npos)
      << drawn.value();
}

/// The lines between the nodes that a drawing has to have, made from the JSON document alone.
[[nodiscard]] std::string lines_by_document(const evidence::JsonValue& document) {
  const auto member = [](const evidence::JsonValue& value, std::string_view name) {
    return std::string(*value.find(name)->if_string());
  };
  std::map<std::string, std::string> names;
  for (const auto& each : *document.find("nodes")->if_array()) {
    if (const auto type = member(each, "type");
        type != "evidence_record" && type != "acquired_batch") {
      const auto name = "n" + std::to_string(names.size() + 1);
      names.emplace(member(each, "id"), name);
    }
  }
  std::string text;
  for (const auto& each : *document.find("edges")->if_array()) {
    const auto from = names.find(member(each, "from"));
    const auto to = names.find(member(each, "to"));
    if (from == names.end() || to == names.end()) {
      continue;
    }
    const auto status = member(each, "status");
    const bool is_solid = status == "observed" || status == "corroborated";
    // Both lists are sorted, so they are the same when no verified record is among them.
    const bool is_unverified = testing::text(*each.find("supporting_evidence_ids")) ==
                               testing::text(*each.find("unverified_evidence_ids"));
    text += "  " + from->second + (is_solid ? " -->|\"" : " -.->|\"") + member(each, "type") +
            ", " + status + (is_unverified ? ", not verified" : "") + "\"| " + to->second + "\n";
  }
  return text;
}
[[nodiscard]] std::string lines_of(const std::string& drawing) {
  std::string text;
  std::istringstream input(drawing);
  for (std::string line; std::getline(input, line);) {
    if (line.find("->|") != std::string::npos) {
      text += line + "\n";
    }
  }
  return text;
}

/// A relation that somebody without a trusted key wrote looks like a concluded one otherwise.
TEST(MermaidTest, AForgedParentIsMarked) {
  Sensor sensor;
  sensor.exec(7, std::nullopt);
  sensor.exec(9, std::nullopt);
  sensor.exec(8, 7);
  sensor.exec(8, 9).standing = Standing::unverifiable;
  const auto input = input_of(sensor.records);
  const auto graph = graph_of(input);
  const auto drawn = graph_to_mermaid(graph, input, 200);
  ASSERT_TRUE(drawn);
  const auto lines = lines_of(drawn.value());
  EXPECT_NE(lines.find("|\"started_by, inferred\"|"), std::string::npos) << lines;
  EXPECT_NE(lines.find("|\"started_by, inferred, not verified\"|"), std::string::npos) << lines;
  EXPECT_EQ(lines, lines_by_document(graph_to_json(graph, input)));
}

TEST(MermaidTest, EveryRelationIsMarkedAsInTheDocument) {
  testing::Numbers numbers(131);
  std::size_t marked = 0;
  std::size_t unmarked = 0;
  for (int round = 0; round < 100; ++round) {
    const auto input = input_of(mixed_records(numbers));
    const auto graph = graph_of(input);
    const auto drawn = graph_to_mermaid(graph, input, 200);
    ASSERT_TRUE(drawn);
    const auto lines = lines_of(drawn.value());
    ASSERT_EQ(lines, lines_by_document(graph_to_json(graph, input))) << round;
    const bool has_mark = lines.find(", not verified") != std::string::npos;
    marked += has_mark ? 1U : 0U;
    unmarked += lines.find("inferred\"|") != std::string::npos ? 1U : 0U;
  }
  EXPECT_GT(marked, 50U);
  EXPECT_GT(unmarked, 50U);
}

TEST(GraphTest, TheKindsOfSourceAreCountedByStanding) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  auto& forged = sensor.exec(2, std::nullopt);
  forged.standing = Standing::unverifiable;
  forged.event.set("source_kind", "ebpf");
  sensor.exec(3, std::nullopt).standing = Standing::excluded;
  const auto input = input_of(sensor.records);
  EXPECT_EQ(testing::text(*graph_to_json(graph_of(input), input).find("source_kinds")),
            R"({"unverifiable":{"ebpf":"1"},"verified":{"synthetic_fixture":"1"}})");
}

}  // namespace
}  // namespace agentforge::provenance
