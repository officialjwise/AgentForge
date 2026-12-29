#include "mapping.hpp"

#include <algorithm>
#include <array>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "reading.hpp"

namespace agentforge::provenance {
namespace {

using evidence::JsonArray;
using evidence::JsonObject;
using evidence::JsonValue;

[[nodiscard]] JsonValue no_attributes() { return JsonObject{}; }

[[nodiscard]] JsonValue sorted_texts(std::vector<std::string> texts) {
  std::ranges::sort(texts);
  JsonArray result;
  result.reserve(texts.size());
  for (auto& text : texts) {
    result.emplace_back(std::move(text));
  }
  return result;
}

class RecordMapper {
 public:
  explicit RecordMapper(const Record& record) : record_(&record) {}

  [[nodiscard]] Mapped map() && {
    origin();
    const auto& type = record_->event_type;
    if (type == "sensor.lifecycle") {
      return std::move(result_);  // describe_coverage() reads it.
    }
    const bool is_process = type == "sensor.process";
    const bool is_file = type == "sensor.file";
    if (!is_process && !is_file && type != "sensor.network") {
      result_.unmapped = "no_mapping_for_event_type";
      return std::move(result_);
    }
    if (!process()) {
      result_.unmapped = "event_not_readable";
      return std::move(result_);
    }
    if (is_process) {
      parent();
    } else if (is_file) {
      file();
    } else {
      network();
    }
    return std::move(result_);
  }

 private:
  // ---- Every record ----------------------------------------------------------------------------

  void origin() {
    const auto record_id = "record:" + record_->evidence_id;
    node(NodeType::evidence_record, record_id,
         JsonValue::object({{"event_type", record_->event_type},
                            {"standing", to_string(record_->standing)},
                            {"is_redacted", record_->is_redacted}}));
    if (record_->batch_id.has_value()) {
      const auto batch_id = "batch:" + *record_->batch_id;
      node(NodeType::acquired_batch, batch_id, no_attributes());
      assertion(EdgeType::derived_from, record_id, batch_id, "batch_inclusion");
    }
  }

  void node(NodeType type, std::string id, JsonValue attributes) {
    result_.nodes.push_back({.id = std::move(id),
                             .type = type,
                             .attributes = std::move(attributes),
                             .is_verified = false});
  }
  void assertion(EdgeType type, std::string from, std::string to, std::string method,
                 JsonValue attributes = no_attributes()) {
    result_.assertions.push_back({.type = type,
                                  .from = std::move(from),
                                  .to = std::move(to),
                                  .claim = Claim::stated,
                                  .rule_confidence = Confidence::none,
                                  .method = std::move(method),
                                  .attributes = std::move(attributes)});
  }

  // ---- The process, its user, its collector and its workload -----------------------------------

  [[nodiscard]] bool process() {
    const auto* process = object_in(record_->event, "process");
    if (process == nullptr || !record_->boot_id.has_value()) {
      return false;
    }
    const auto pid = integer_in(*process, "pid");
    const auto start = decimal_in(*process, "start_time_ns");
    const auto uid = integer_in(*process, "uid");
    if (!pid.has_value() || !start.has_value() || !uid.has_value()) {
      return false;
    }
    boot_ = *record_->boot_id;
    process_ = process_node_id(boot_, *pid, *start);
    auto kind = ProcessFact::Kind::seen;
    if (record_->event_type == "sensor.process") {
      const auto type = text_in(record_->event, "event_type");
      if (type == "process_exec") {
        kind = ProcessFact::Kind::exec;
      } else if (type == "process_exit") {
        kind = ProcessFact::Kind::exit;
      }
    }
    result_.processes.push_back({.node_id = process_,
                                 .kind = kind,
                                 .boot_id = boot_,
                                 .pid = *pid,
                                 .start_time_ns = *start,
                                 .task_name = text_in(*process, "comm"),
                                 .raw_exit_code = kind == ProcessFact::Kind::exit
                                                      ? integer_in(record_->event, "exit_code")
                                                      : std::nullopt,
                                 .has_unresolved_workload = false});
    // A user ID means something on one machine only, and no field names the machine beyond a boot.
    const auto user = "user:" + boot_ + "/" + std::to_string(*uid);
    node(NodeType::user, user, JsonValue::object({{"boot_id", boot_}, {"uid", *uid}}));
    assertion(EdgeType::associated, process_, user, "sensor_process");
    if (record_->collector_id.has_value()) {
      const auto collector = "collector:" + *record_->collector_id;
      node(NodeType::collector, collector,
           JsonValue::object({{"collector_id", *record_->collector_id}}));
      assertion(EdgeType::observed_by, process_, collector, "sensor_process");
    }
    workload();
    return true;
  }

  /// The sensor attributes a process to a workload by a rule of its own. So this is never more than
  /// inferred, with the confidence of that rule and never more than the event states.
  void workload() {
    const auto* workload = object_in(record_->event, "workload");
    if (workload == nullptr) {
      return;  // Contract 1.0 has no such member.
    }
    const auto id = text_in(*workload, "id");
    if (!id.has_value() || !record_->collector_id.has_value()) {
      // A redaction takes the ID out and leaves whether it was found in the map. One that was found
      // through /proc then looks like one that was not found, and counts as unresolved.
      const bool is_taken_out =
          record_->is_redacted && text_in(*workload, "resolution_method") == "static_cgroup_map";
      result_.processes.back().has_unresolved_workload = !is_taken_out;
      return;
    }
    const auto attribution = text_in(*workload, "attribution_method").value_or("not_stated");
    const auto stated = text_in(*workload, "confidence");
    auto confidence = Confidence::low;
    if (attribution == "configured_cgroup" && stated == "high") {
      confidence = Confidence::high;
    } else if ((attribution == "configured_cgroup" || attribution == "cgroup_path_pattern") &&
               (stated == "high" || stated == "medium")) {
      confidence = Confidence::medium;
    }
    const auto node_id = "workload:" + *record_->collector_id + "/" + *id;
    node(NodeType::workload, node_id,
         JsonValue::object({{"collector_id", *record_->collector_id}, {"workload_id", *id}}));
    assertion(EdgeType::associated, process_, node_id, "sensor_workload_" + attribution);
    result_.assertions.back().claim = Claim::by_rule;
    result_.assertions.back().rule_confidence = confidence;
  }

  // ---- Process events --------------------------------------------------------------------------

  /// The parent that an exec states. It is the parent at that moment, and the kernel gives a
  /// process another one when the one that started it ends. So it is only concluded that this one
  /// did. At the exit that is still less certain, and nothing is concluded. Whether the parent is
  /// known is decided when all records are there.
  void parent() {
    if (result_.processes.back().kind != ProcessFact::Kind::exec) {
      return;
    }
    const auto* parent = object_in(record_->event, "parent");
    if (parent == nullptr) {
      return;
    }
    const auto pid = integer_in(*parent, "pid");
    const auto start = decimal_in(*parent, "start_time_ns");
    if (!pid.has_value() || !start.has_value()) {
      return;
    }
    const auto parent_id = process_node_id(boot_, *pid, *start);
    result_.processes.push_back({.node_id = parent_id,
                                 .kind = ProcessFact::Kind::named_as_parent,
                                 .boot_id = boot_,
                                 .pid = *pid,
                                 .start_time_ns = *start,
                                 .task_name = std::nullopt,
                                 .raw_exit_code = std::nullopt,
                                 .has_unresolved_workload = false});
    assertion(EdgeType::started_by, process_, parent_id, "sensor_parent_at_exec");
    result_.assertions.back().claim = Claim::by_rule;
    result_.assertions.back().rule_confidence = Confidence::medium;
  }

  // ---- File events -----------------------------------------------------------------------------

  /// A path that means the same for every process of one cgroup on one boot: absolute, complete and
  /// as it was given. Every other one is a thing of its own, because nothing shows that two of them
  /// name the same file.
  [[nodiscard]] std::string file_node(std::string_view prefix) {
    const std::string name = std::string(prefix) + "path";
    const auto path = text_in(record_->event, name);
    const auto redaction = text_in(record_->event, name + "_redaction");
    const bool is_truncated = is_true(record_->event, name + "_truncated");
    const auto cgroup = text_in(record_->event, "cgroup_id");
    const bool is_absolute = path.has_value() && path->starts_with('/');
    const bool is_shared = is_absolute && redaction == "verbatim" && !is_truncated &&
                           !record_->is_redacted && cgroup.has_value();
    auto id = is_shared ? "file:" + boot_ + "/" + *cgroup + "/" + *path
                        : "file:record/" + record_->evidence_id + "/" + name;
    // Only a path that can be read shows whether it is a relative one.
    const bool is_relative = path.has_value() && !is_absolute && redaction == "verbatim";
    const auto* base = object_in(record_->event, std::string(prefix) + "dirfd");
    node(NodeType::file, id,
         JsonValue::object(
             {{"requested_path", or_null(path)},
              {"path_redaction", or_null(redaction)},
              {"is_truncated", is_truncated},
              {"relative_to",
               is_relative && base != nullptr ? or_null(text_in(*base, "kind")) : JsonValue()},
              {"is_shared", is_shared}}));
    return id;
  }

  [[nodiscard]] std::vector<std::string> flag_names() const {
    std::vector<std::string> names;
    const auto* flags = object_in(record_->event, "flags");
    const auto* list = flags == nullptr ? nullptr : flags->find("names");
    if (list != nullptr && list->if_array() != nullptr) {
      for (const auto& name : *list->if_array()) {
        if (const auto* text = name.if_string(); text != nullptr) {
          names.push_back(*text);
        }
      }
    }
    return names;
  }

  /// What was asked for. That anything was read or written is not in the event.
  [[nodiscard]] std::vector<std::string> open_access() const {
    if (object_in(record_->event, "flags") == nullptr) {
      return {"unknown"};
    }
    const auto names = flag_names();
    const auto has = [&names](std::string_view name) {
      return std::ranges::find(names, name) != names.end();
    };
    if (has("O_PATH")) {
      return {"path_only"};
    }
    std::vector<std::string> access;
    if (has("O_RDONLY") || has("O_RDWR")) {
      access.emplace_back("read_requested");
    }
    if (has("O_WRONLY") || has("O_RDWR")) {
      access.emplace_back("write_requested");
    }
    if (has("O_CREAT") || has("O_TMPFILE")) {
      access.emplace_back("create_requested");
    }
    if (has("O_TRUNC")) {
      access.emplace_back("truncate_requested");
    }
    if (access.empty()) {
      access.emplace_back("unknown");
    }
    return access;
  }

  void uses(const std::string& target, std::vector<std::string> access, std::string method) {
    assertion(EdgeType::used, process_, target, std::move(method),
              JsonValue::object({{"access", sorted_texts(std::move(access))}}));
  }

  void file() {
    const auto operation = text_in(record_->event, "operation");
    const auto result = text_in(record_->event, "result");
    if (!operation.has_value() || !result.has_value()) {
      result_.unmapped = "event_not_readable";
      return;
    }
    if (*result != "ok") {
      // Nothing was used. The attempt stays in the timeline and in the list of what gave no edge.
      result_.unmapped = "call_failed";
      return;
    }
    if (*operation == "open") {
      uses(file_node(""), open_access(), "sensor_file_open");
    } else if (*operation == "unlink") {
      const auto names = flag_names();
      const bool is_directory = std::ranges::find(names, "AT_REMOVEDIR") != names.end();
      uses(file_node(""), {is_directory ? "directory_removed" : "name_removed"},
           "sensor_file_unlink");
    } else if (*operation == "rename") {
      rename();
    } else {
      result_.unmapped = "no_mapping_for_operation";
    }
  }

  void rename() {
    const auto from = file_node("");
    const auto to = file_node("new_");
    uses(from, {"renamed_from"}, "sensor_file_rename");
    uses(to, {"renamed_to"}, "sensor_file_rename");
    if (from == to) {
      return;
    }
    assertion(EdgeType::derived_from, to, from, "sensor_file_rename");
    const auto names = flag_names();
    if (std::ranges::find(names, "RENAME_EXCHANGE") != names.end()) {
      assertion(EdgeType::derived_from, from, to, "sensor_file_rename");
    }
  }

  // ---- Network events --------------------------------------------------------------------------

  /// A public address is the same everywhere. Any other one is only known within one cgroup on one
  /// boot: two containers can have the same address and mean another machine.
  [[nodiscard]] std::optional<std::string> endpoint() {
    const auto& event = record_->event;
    const auto address = text_in(event, "dst_addr");
    const auto port = integer_in(event, "dst_port");
    const auto protocol = text_in(event, "protocol");
    if (!address.has_value() || !port.has_value() || !protocol.has_value()) {
      return std::nullopt;
    }
    const auto scope = text_in(event, "addr_scope").value_or("unknown");
    const auto cgroup = text_in(event, "cgroup_id");
    const auto place = *protocol + "/" + *address + "/" + std::to_string(*port);
    std::string id = "endpoint:record/" + record_->evidence_id;
    if (record_->is_redacted) {
      // What is left of an address is not one.
    } else if (scope == "public") {
      id = "endpoint:public/" + place;
    } else if (cgroup.has_value()) {
      id = "endpoint:" + boot_ + "/" + *cgroup + "/" + place;
    }
    node(NodeType::network_endpoint, id,
         JsonValue::object({{"protocol", *protocol},
                            {"address", *address},
                            {"port", *port},
                            {"address_scope", scope}}));
    return id;
  }

  /// A connection counts as used when it was established. A connect alone says that somebody asked
  /// for one. What became of it is unknown, unless another event of the socket says so.
  void network() {
    const auto operation = text_in(record_->event, "operation").value_or("");
    const auto old_state = text_in(record_->event, "old_state").value_or("");
    if (const auto cookie = text_in(record_->event, "socket_cookie"); cookie.has_value()) {
      result_.socket = process_ + "/" + *cookie;
    }
    if (operation == "tcp_close" && old_state == "syn_sent") {
      result_.unmapped = "connection_not_established";
      return;
    }
    // The states a connection only reaches after it was established.
    constexpr std::array<std::string_view, 7> kAfterEstablished{
        "established", "fin_wait1", "fin_wait2", "close_wait", "last_ack", "closing", "time_wait"};
    if (operation == "tcp_close" &&
        std::ranges::find(kAfterEstablished, old_state) == kAfterEstablished.end()) {
      result_.unmapped = "no_connection_shown";
      return;
    }
    const bool is_attempt = operation == "tcp_connect";
    if (!is_attempt && operation != "tcp_established" && operation != "tcp_close" &&
        operation != "tcp_accept") {
      result_.unmapped = "no_mapping_for_operation";
      return;
    }
    const auto target = endpoint();
    if (!target.has_value()) {
      result_.unmapped = record_->is_redacted ? "remote_side_redacted" : "remote_side_unknown";
      return;
    }
    assertion(
        EdgeType::used, process_, *target,
        is_attempt ? "sensor_tcp_connect" : "sensor_tcp_connection",
        JsonValue::object({{"direction", or_null(text_in(record_->event, "direction"))},
                           {"socket_cookie", or_null(text_in(record_->event, "socket_cookie"))},
                           {"attribution", or_null(text_in(record_->event, "attribution"))}}));
    if (is_attempt) {
      result_.assertions.back().claim = Claim::unresolved;
    }
  }

  const Record* record_;
  Mapped result_;
  std::string boot_;
  std::string process_;
};

}  // namespace

std::string process_node_id(const std::string& boot_id, std::int64_t pid,
                            std::uint64_t start_time_ns) {
  return "process:" + boot_id + "/" + std::to_string(pid) + "/" +
         evidence::to_decimal(start_time_ns);
}

Mapped map_record(const Record& record) { return RecordMapper(record).map(); }

}  // namespace agentforge::provenance
