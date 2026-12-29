#pragma once

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/provenance/record.hpp"

namespace agentforge::provenance::testing {

inline constexpr std::string_view kBootA = "00000000-0000-4000-8000-00000000000a";
inline constexpr std::string_view kBootB = "00000000-0000-4000-8000-00000000000b";

[[nodiscard]] inline evidence::JsonValue json(std::string_view text) {
  auto parsed = evidence::parse_json(text);
  EXPECT_TRUE(parsed) << text;
  return parsed ? std::move(parsed).value() : evidence::JsonValue();
}
[[nodiscard]] inline evidence::UtcTime utc(std::string_view text) {
  return evidence::parse_utc(text).value();
}
[[nodiscard]] inline std::string text(const evidence::JsonValue& value) {
  return evidence::canonicalize_unbounded(value).value();
}

/// One sensor that writes one stream. Every record is verified unless a test changes it.
class Sensor {
 public:
  explicit Sensor(std::string name = "a", std::string_view boot = kBootA)
      : name_(std::move(name)), boot_(boot) {}

  /// The next record of the stream, at a time of the monotonic clock.
  Record& add(std::string event_type, evidence::JsonValue event, std::uint64_t monotonic_ns) {
    ++sequence_;
    event.set("source_kind", "synthetic_fixture");
    records.push_back({.evidence_id = "evd_" + name_ + "_" + std::to_string(1000 + sequence_),
                       .batch_id = "bat_" + name_,
                       .stream = {.source_id = "src-" + name_, .epoch = 1},
                       .sequence = sequence_,
                       .source_type = "forge_sensor",
                       .collector_id = "col-" + name_,
                       .boot_id = boot_,
                       .monotonic_ns = monotonic_ns,
                       .event_time = std::nullopt,
                       .event_uncertainty_ms = std::nullopt,
                       .observed_time = std::nullopt,
                       .observed_uncertainty_ms = std::nullopt,
                       .event_type = std::move(event_type),
                       .event = std::move(event),
                       .standing = Standing::verified,
                       .is_redacted = false});
    return records.back();
  }
  Record& exec(int pid, std::optional<int> parent, std::uint64_t at = 100) {
    auto event = json(R"({"event_type":"process_exec","exit_code":null,"cgroup_id":"42"})");
    event.set("process", process(pid));
    event.set("parent", parent.has_value() ? reference(*parent) : evidence::JsonValue());
    return add("sensor.process", std::move(event), at);
  }
  Record& exit(int pid, int code, std::uint64_t at = 900) {
    auto event = json(R"({"event_type":"process_exit","cgroup_id":"42","parent":null})");
    event.set("process", process(pid));
    event.set("exit_code", code);
    return add("sensor.process", std::move(event), at);
  }
  /// `members` replace the ones of a successful open for reading.
  Record& file(int pid, std::string_view members, std::uint64_t at = 200) {
    auto event =
        json(R"({"operation":"open","cgroup_id":"42","path":"/work/a","path_redaction":"verbatim",)"
             R"("path_truncated":false,"dirfd":{"kind":"cwd","fd":null},"new_dirfd":null,)"
             R"("new_path":null,"new_path_redaction":null,"new_path_truncated":null,"result":"ok",)"
             R"("flags":{"raw":"0","abi":"linux_generic","names":["O_RDONLY"]}})");
    event.set("process", process(pid));
    replace(event, members);
    return add("sensor.file", std::move(event), at);
  }
  Record& network(int pid, std::string_view members, std::uint64_t at = 300) {
    auto event = json(
        R"({"operation":"tcp_established","cgroup_id":"42","protocol":"tcp","family":"ipv4",)"
        R"("direction":"outbound","dst_addr":"10.0.0.7","dst_port":443,"addr_scope":"private",)"
        R"("old_state":"syn_sent","new_state":"established","attribution":"process_context",)"
        R"("socket_cookie":"77"})");
    event.set("process", process(pid));
    replace(event, members);
    return add("sensor.network", std::move(event), at);
  }
  Record& lifecycle(std::string_view members, std::uint64_t at = 50) {
    return add("sensor.lifecycle", json(members), at);
  }
  /// Leaves out numbers, as if their records had never come.
  void skip(std::uint64_t count) { sequence_ += count; }

  std::vector<Record> records;

 private:
  static void replace(evidence::JsonValue& event, std::string_view members) {
    const auto changes = json(members);
    for (const auto& member : *changes.if_object()) {
      event.set(member.name, member.value);
    }
  }
  [[nodiscard]] static evidence::JsonValue reference(int pid) {
    return evidence::JsonValue::object(
        {{"pid", pid}, {"start_time_ns", std::to_string(pid) + "000"}});
  }
  [[nodiscard]] static evidence::JsonValue process(int pid) {
    auto value = reference(pid);
    value.set("uid", 1000);
    value.set("comm", "task-" + std::to_string(pid));
    return value;
  }

  std::string name_;
  std::string boot_;
  std::uint64_t sequence_ = 0;
};

[[nodiscard]] inline Input input_of(std::vector<Record> records) {
  return {.export_id = "exp_1",
          .export_manifest_hash = "sha256:" + std::string(64, 'a'),
          .trust_file_hash = "sha256:" + std::string(64, 'b'),
          .verdict = "pass",
          .is_redacted = false,
          .records = std::move(records),
          .absences = {},
          .findings = {}};
}
[[nodiscard]] inline Input input_of(const Sensor& first, const Sensor& second) {
  auto records = first.records;
  records.insert(records.end(), second.records.begin(), second.records.end());
  return input_of(std::move(records));
}

/// A generator that gives the same numbers on every platform (xorshift64).
class Numbers {
 public:
  explicit Numbers(std::uint64_t seed) : state_(seed) {}
  [[nodiscard]] std::uint64_t below(std::uint64_t limit) {
    state_ ^= state_ << 13U;
    state_ ^= state_ >> 7U;
    state_ ^= state_ << 17U;
    return state_ % limit;
  }
  template <typename T>
  void shuffle(std::vector<T>& items) {
    for (std::size_t index = items.size(); index > 1; --index) {
      std::swap(items[index - 1], items[below(index)]);
    }
  }

 private:
  std::uint64_t state_;
};

}  // namespace agentforge::provenance::testing
