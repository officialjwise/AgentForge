// Generates the seed corpus of the fuzz harnesses (fuzz/corpus/<harness>/). Wire records come from
// the encoder, never from hand-edited bytes; text inputs are small synthetic documents; transport
// frames and messages come from the transport encoders (Phase 1D).
//
//   forge_sensor_corpus_generator --write <corpus-dir>   (re)write every seed file
//   forge_sensor_corpus_generator --check <corpus-dir>   exit 1 if any file differs or is extra

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <set>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <variant>
#include <vector>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"

namespace {

namespace sensor = agentforge::sensor;
using Corpus = std::map<std::string, std::string>;  // relative path -> bytes

std::string bytes_of(const sensor::RawRecord& record) {
  const auto view = record.view();
  std::string bytes(view.size(), '\0');
  std::memcpy(bytes.data(), view.data(), view.size());
  return bytes;
}

sensor::wire::ParsedEvent exec_event() {
  sensor::wire::ParsedEvent event;
  event.type = sensor::EventType::process_exec;
  event.kernel_seq = 1;
  event.monotonic_ns = 1'000'050'000;
  event.pid = 4100;
  event.tid = 4100;
  event.ppid = 4000;
  event.uid = 1000;
  event.gid = 1000;
  event.start_time_ns = 1'000'000'000;
  event.parent_start_time_ns = 900'000'000;
  event.cgroup_id = 4242;
  event.comm = decltype(event.comm)::from("syn-shell").value_or(decltype(event.comm){});
  event.filename = decltype(event.filename)::from("/opt/synthetic/bin/syn-shell")
                       .value_or(decltype(event.filename){});
  return event;
}

sensor::wire::ParsedEvent exit_event() {
  sensor::wire::ParsedEvent event = exec_event();
  event.type = sensor::EventType::process_exit;
  event.kernel_seq = 2;
  event.monotonic_ns = 1'900'000'000;
  event.gid = 0;
  event.filename = {};
  event.exit_code = 0;
  return event;
}

// ---- Phase 1C records: file metadata and TCP connection state ----

sensor::wire::ParsedEvent file_base() {
  sensor::wire::ParsedEvent event;
  event.record_class = sensor::wire::RecordClass::file;
  event.kernel_seq = 3;
  event.monotonic_ns = 1'100'000'000;
  event.cpu = 1;
  event.pid = 4100;
  event.tid = 4101;
  event.uid = 1000;
  event.start_time_ns = 1'000'000'000;
  event.cgroup_id = 4242;
  event.comm = decltype(event.comm)::from("syn-shell").value_or(decltype(event.comm){});
  return event;
}

decltype(sensor::wire::ParsedPath::text) path_of(std::string_view text) {
  using Text = decltype(sensor::wire::ParsedPath::text);
  return Text::from(text).value_or(Text{});
}

sensor::wire::ParsedEvent file_open_event() {
  sensor::wire::ParsedEvent event = file_base();
  sensor::wire::ParsedFile file;
  file.operation = sensor::wire::FileOperation::open;
  file.flags = 01101;  // O_WRONLY | O_CREAT | O_TRUNC
  file.mode = 0644;
  file.abi = AF_RAW_ABI_LINUX_ARM;
  file.path.text = path_of("/srv/synthetic/work/alpha.txt");
  event.detail = file;
  return event;
}

sensor::wire::ParsedEvent file_open_failed_event() {
  sensor::wire::ParsedEvent event = file_open_event();
  auto& file = std::get<sensor::wire::ParsedFile>(event.detail);
  file.flags = 0;
  file.mode = 0;
  file.result = -2;  // ENOENT
  file.path.text = path_of("/srv/synthetic/work/missing.txt");
  return event;
}

sensor::wire::ParsedEvent file_unlink_event() {
  sensor::wire::ParsedEvent event = file_base();
  sensor::wire::ParsedFile file;
  file.operation = sensor::wire::FileOperation::unlink;
  file.dirfd = 7;
  file.abi = AF_RAW_ABI_LINUX_ARM;
  file.path.text = path_of("relative-name.txt");
  event.detail = file;
  return event;
}

sensor::wire::ParsedEvent file_rename_event() {
  sensor::wire::ParsedEvent event = file_base();
  sensor::wire::ParsedFile file;
  file.operation = sensor::wire::FileOperation::rename;
  file.abi = AF_RAW_ABI_LINUX_GENERIC;
  file.flags = 1;  // RENAME_NOREPLACE
  file.path.text = path_of("/srv/synthetic/work/alpha.txt");
  file.new_path.text = path_of("/srv/synthetic/work/beta.txt");
  event.detail = file;
  return event;
}

sensor::wire::ParsedEvent tcp_connect_event() {
  sensor::wire::ParsedEvent event = file_base();
  event.record_class = sensor::wire::RecordClass::network;
  event.kernel_seq = 4;
  event.tid = 4100;
  sensor::wire::ParsedNetwork network;
  network.operation = sensor::wire::NetworkOperation::tcp_connect;
  network.family = AF_RAW_FAMILY_IPV4;
  network.src_addr = {127, 0, 0, 1};
  network.dst_addr = {127, 0, 0, 1};
  network.dst_port = 18080;
  network.old_state = AF_RAW_TCP_CLOSE;
  network.new_state = AF_RAW_TCP_SYN_SENT;
  network.attribution = AF_RAW_ATTRIBUTION_PROCESS_CONTEXT;
  network.socket_cookie = 9001;
  event.detail = network;
  return event;
}

sensor::wire::ParsedEvent tcp_event(sensor::wire::NetworkOperation operation,
                                    std::uint8_t old_state, std::uint8_t new_state) {
  sensor::wire::ParsedEvent event = tcp_connect_event();
  auto& network = std::get<sensor::wire::ParsedNetwork>(event.detail);
  network.operation = operation;
  network.src_port = 40000;
  network.old_state = old_state;
  network.new_state = new_state;
  network.attribution = AF_RAW_ATTRIBUTION_SOCKET_MAP;
  return event;
}

sensor::wire::ParsedEvent tcp_connect_ipv6_event() {
  sensor::wire::ParsedEvent event = tcp_connect_event();
  auto& network = std::get<sensor::wire::ParsedNetwork>(event.detail);
  network.family = AF_RAW_FAMILY_IPV6;
  network.src_addr = {};
  network.dst_addr = {};
  network.src_addr[15] = 1;  // ::1
  network.dst_addr[15] = 1;
  return event;
}

template <typename T>
std::string with_bytes(std::string bytes, std::size_t offset, T value) {
  std::memcpy(&bytes.at(offset), &value, sizeof(T));
  return bytes;
}

// ---- Phase 1D transport: frames and protocol v1 messages ----
// Seeds whose name starts with "valid-" must be accepted (frame: every frame read without error;
// protocol_message: the message decodes); every other seed must be rejected.

namespace transport = agentforge::sensor::transport;

transport::StreamIdentity seed_stream() {
  return transport::StreamIdentity{
      "synthetic-collector-0001",
      sensor::BootId::parse("00000000-0000-4000-8000-000000000001").value_or(sensor::BootId{}), 1,
      // An all-zero stream nonce (DC-SEN-034), so the seeds stay byte-identical across runs.
      transport::RandomId{}};
}

transport::RandomId seed_id(std::uint8_t seed) {
  transport::RandomId id;
  for (std::size_t index = 0; index < id.bytes.size(); ++index) {
    id.bytes.at(index) = static_cast<std::uint8_t>(seed + index);
  }
  return id;
}

// Encoder output; the generator fails (it never writes an empty seed) when an encoder refuses.
std::string must(sensor::Result<std::string, transport::ProtocolError> encoded) {
  if (!encoded.has_value()) {
    throw std::runtime_error("transport encoder refused a seed: " + encoded.error().message);
  }
  return std::move(encoded).value();
}

std::vector<transport::MessageV1> seed_messages() {
  transport::HelloV1 hello;
  hello.collector_id = "synthetic-collector-0001";
  hello.config_version = "fuzz-1";
  hello.binary_sha256 = std::string(64, 'c');
  hello.boot_id = seed_stream().boot_id;
  hello.stream_epoch = 1;

  transport::HelloAckV1 hello_ack;
  hello_ack.session_id = seed_id(0x10);
  hello_ack.highest_contiguous_sequence = 41;

  transport::BatchV1 batch;
  batch.batch_id = seed_id(0x20);
  batch.stream = seed_stream();
  batch.first_sequence = 42;
  batch.last_sequence = 46;
  batch.created_monotonic_ns = 2'000'000'000;
  batch.events = {
      transport::BatchEvent{42, R"({"sequence":"42","event_type":"process_exec"})"},
      transport::BatchEvent{46, R"({"sequence":"46","event_type":"process_exit","exit_code":0})"}};
  batch.loss_markers = {
      transport::LossMarker{43, 45, transport::LossStage::pipeline, "queue_full"}};

  transport::AckV1 ack;
  ack.batch_id = seed_id(0x20);
  ack.durable = true;
  ack.highest_contiguous_sequence = 46;

  transport::AckV1 rejected;
  rejected.batch_id = seed_id(0x21);
  rejected.status = transport::AckStatus::rejected;
  rejected.reason = transport::AckReason::sequence_overlap;

  return {hello,
          hello_ack,
          batch,
          ack,
          rejected,
          transport::HeartbeatV1{3'000'000'000},
          transport::ErrorV1{transport::ProtocolErrorCode::heartbeat_timeout, "no heartbeat"}};
}

// Type byte followed by the payload: the protocol_message harness's input format.
std::string typed(transport::MessageType type, std::string_view payload) {
  return std::string(1, static_cast<char>(type)) + std::string(payload);
}

std::string frame_of(const transport::MessageV1& message) {
  return must(transport::encode_message(message));
}

void add_transport_seeds(Corpus& corpus) {
  const auto messages = seed_messages();
  std::string stream_of_all;
  for (const auto& message : messages) {
    const auto type = transport::message_type_of(message);
    const std::string payload = must(transport::encode_payload(message));
    std::string name(transport::to_string(type));
    if (std::holds_alternative<transport::AckV1>(message) &&
        std::get<transport::AckV1>(message).status == transport::AckStatus::rejected) {
      name += "-rejected";
    }
    corpus["protocol_message/valid-" + name + ".bin"] = typed(type, payload);
    stream_of_all += frame_of(message);
  }
  const std::string hello = must(transport::encode_payload(messages[0]));
  const std::string batch = must(transport::encode_payload(messages[2]));
  std::string unknown_field = hello;
  unknown_field.insert(1, R"("tenant_id":"t",)");
  corpus["protocol_message/hello-unknown-field.bin"] =
      typed(transport::MessageType::hello, unknown_field);
  std::string duplicate = hello;
  duplicate.insert(duplicate.size() - 1, R"(,"stream_epoch":"2")");
  corpus["protocol_message/hello-duplicate-key.bin"] =
      typed(transport::MessageType::hello, duplicate);
  corpus["protocol_message/hello-unsupported-major.bin"] =
      typed(transport::MessageType::hello, R"({"message":"hello","protocol_version":"2.0"})");
  corpus["protocol_message/heartbeat-numeric.bin"] =
      typed(transport::MessageType::heartbeat, R"({"message":"heartbeat","monotonic_ns":1})");
  corpus["protocol_message/heartbeat-under-error-type.bin"] =
      typed(transport::MessageType::error, must(transport::encode_payload(messages[5])));
  std::string bad_count = batch;
  bad_count.replace(bad_count.find(R"("count":2)"), 9, R"("count":3)");
  corpus["protocol_message/batch-count-mismatch.bin"] =
      typed(transport::MessageType::batch, bad_count);
  std::string overlapping = batch;
  overlapping.replace(overlapping.find(R"("from_sequence":"43")"), 20, R"("from_sequence":"42")");
  corpus["protocol_message/batch-marker-covers-event.bin"] =
      typed(transport::MessageType::batch, overlapping);
  corpus["protocol_message/ack-rejected-durable.bin"] =
      typed(transport::MessageType::ack,
            R"({"message":"ack","batch_id":"202122232425262728292a2b2c2d2e2f","status":"rejected",)"
            R"("durable":true,"highest_contiguous_sequence":null,"reason":"sequence_overlap"})");
  corpus["protocol_message/not-json.bin"] = typed(transport::MessageType::ack, "{\"message\":");

  // frame harness: first byte = chunk size - 1, then the byte stream.
  corpus["frame/valid-all-messages-whole.bin"] = std::string(1, '\xFF') + stream_of_all;
  corpus["frame/valid-all-messages-bytewise.bin"] = std::string(1, '\0') + stream_of_all;
  corpus["frame/valid-all-messages-chunks-of-7.bin"] = std::string(1, '\x06') + stream_of_all;
  corpus["frame/zero-length.bin"] = std::string(1, '\x10') + std::string("\0\0\0\0\x01", 5);
  corpus["frame/length-over-limit.bin"] =
      std::string(1, '\x10') + std::string("\x00\x10\x00\x00\x03", 5);
  corpus["frame/length-max.bin"] = std::string(1, '\x10') + std::string("\xFF\xFF\xFF\xFF\x03", 5);
  corpus["frame/unknown-type.bin"] = std::string(1, '\x10') + std::string("\0\0\0\x01\x07", 5);
  corpus["frame/truncated-payload.bin"] =
      std::string(1, '\x10') + frame_of(messages[0]).substr(0, 20);
}

// True when the frame harness's stream (after its chunk-size byte) reads as whole frames without
// an error; a stream that ends inside a frame counts as rejected.
bool frames_read_cleanly(std::string_view stream) {
  transport::FrameReader reader(transport::kMinFrameLengthLimit);
  std::size_t frames = 0;
  while (!stream.empty()) {
    const auto consumed = reader.feed(stream);
    if (!consumed.has_value()) {
      return false;
    }
    stream.remove_prefix(consumed.value());
    if (reader.has_frame()) {
      static_cast<void>(reader.take());
      ++frames;
    } else if (consumed.value() == 0) {
      break;
    }
  }
  return reader.idle() && frames > 0;
}

bool message_decodes(const std::string& bytes) {
  const auto type = transport::message_type_from_byte(static_cast<std::uint8_t>(bytes.at(0)));
  return type.has_value() &&
         transport::decode_frame(transport::Frame{*type, bytes.substr(1)}).has_value();
}

int verify_transport_seeds(const Corpus& corpus) {
  int status = 0;
  for (const auto& [relative, bytes] : corpus) {
    const bool protocol = relative.starts_with("protocol_message/");
    if (!protocol && !relative.starts_with("frame/")) {
      continue;
    }
    const bool expected = relative.find("/valid-") != std::string::npos;
    const bool accepted =
        protocol ? message_decodes(bytes) : frames_read_cleanly(std::string_view(bytes).substr(1));
    if (accepted != expected) {
      std::cerr << relative << ": " << (accepted ? "accepted" : "rejected")
                << ", expected the opposite\n";
      status = 1;
    }
  }
  return status;
}

Corpus generate() {
  Corpus corpus;
  const std::string exec = bytes_of(sensor::mock::encode(exec_event()));
  const std::string exit = bytes_of(sensor::mock::encode(exit_event()));
  auto truncated = exec_event();
  truncated.filename_truncated = true;

  corpus["raw_event/exec-valid.bin"] = exec;
  corpus["raw_event/exit-valid.bin"] = exit;
  corpus["raw_event/exec-filename-truncated.bin"] = bytes_of(sensor::mock::encode(truncated));
  corpus["raw_event/exec-bad-magic.bin"] = with_bytes<std::uint16_t>(exec, 0, 0x1234);
  corpus["raw_event/exec-unsupported-version.bin"] = with_bytes<std::uint8_t>(exec, 2, 2);
  corpus["raw_event/exec-size-mismatch.bin"] = with_bytes<std::uint32_t>(exec, 4, 96);
  // Type 35 (tcp_accept) is reserved: no parser version accepts it.
  corpus["raw_event/exec-reserved-type.bin"] = with_bytes<std::uint8_t>(exec, 3, 35);
  corpus["raw_event/exec-nonzero-padding.bin"] = with_bytes<std::uint32_t>(exec, 52, 1);
  corpus["raw_event/exit-unterminated-comm.bin"] =
      exit.substr(0, 80) + std::string(16, 'A') + exit.substr(96);
  corpus["raw_event/truncated-header.bin"] = exec.substr(0, 16);

  const std::string open = bytes_of(sensor::mock::encode(file_open_event()));
  const std::string rename = bytes_of(sensor::mock::encode(file_rename_event()));
  const std::string connect = bytes_of(sensor::mock::encode(tcp_connect_event()));
  auto open_truncated = file_open_event();
  auto& truncated_file = std::get<sensor::wire::ParsedFile>(open_truncated.detail);
  truncated_file.path.text = path_of("/" + std::string(AF_RAW_PATH_BYTES - 2, 'p'));
  truncated_file.path.truncated = true;
  auto open_unreadable = file_open_failed_event();
  auto& unreadable_file = std::get<sensor::wire::ParsedFile>(open_unreadable.detail);
  unreadable_file.result = -14;  // EFAULT
  unreadable_file.path.text = {};
  unreadable_file.path.read_failed = true;
  auto open_how_unreadable = file_open_failed_event();
  std::get<sensor::wire::ParsedFile>(open_how_unreadable.detail).how_read_failed = true;

  corpus["raw_event/file-open-valid.bin"] = open;
  corpus["raw_event/file-open-failed.bin"] =
      bytes_of(sensor::mock::encode(file_open_failed_event()));
  corpus["raw_event/file-open-path-truncated.bin"] = bytes_of(sensor::mock::encode(open_truncated));
  corpus["raw_event/file-open-path-read-failed.bin"] =
      bytes_of(sensor::mock::encode(open_unreadable));
  corpus["raw_event/file-open-how-read-failed.bin"] =
      bytes_of(sensor::mock::encode(open_how_unreadable));
  corpus["raw_event/file-unlink-valid.bin"] = bytes_of(sensor::mock::encode(file_unlink_event()));
  corpus["raw_event/file-rename-valid.bin"] = rename;
  // A positive result would be a returned descriptor, which the layout never carries.
  corpus["raw_event/file-open-positive-result.bin"] = with_bytes<std::int32_t>(open, 84, 3);
  corpus["raw_event/file-open-unknown-abi.bin"] = with_bytes<std::uint8_t>(open, 102, 9);
  corpus["raw_event/file-open-unknown-flag.bin"] = with_bytes<std::uint32_t>(open, 28, 0x80);
  corpus["raw_event/file-open-path-length-out-of-range.bin"] =
      with_bytes<std::uint16_t>(open, 100, AF_RAW_PATH_BYTES);
  corpus["raw_event/file-open-unterminated-path.bin"] =
      open.substr(0, 104) + std::string(AF_RAW_PATH_BYTES, 'A');
  corpus["raw_event/file-rename-size-mismatch.bin"] = rename.substr(0, 360);

  corpus["raw_event/tcp-connect-valid.bin"] = connect;
  corpus["raw_event/tcp-connect-ipv6-valid.bin"] =
      bytes_of(sensor::mock::encode(tcp_connect_ipv6_event()));
  corpus["raw_event/tcp-established-valid.bin"] =
      bytes_of(sensor::mock::encode(tcp_event(sensor::wire::NetworkOperation::tcp_established,
                                              AF_RAW_TCP_SYN_SENT, AF_RAW_TCP_ESTABLISHED)));
  corpus["raw_event/tcp-close-valid.bin"] = bytes_of(sensor::mock::encode(tcp_event(
      sensor::wire::NetworkOperation::tcp_close, AF_RAW_TCP_FIN_WAIT2, AF_RAW_TCP_CLOSE)));
  corpus["raw_event/tcp-connect-unknown-family.bin"] = with_bytes<std::uint8_t>(connect, 116, 9);
  corpus["raw_event/tcp-connect-ipv4-nonzero-tail.bin"] = with_bytes<std::uint8_t>(connect, 95, 1);
  corpus["raw_event/tcp-connect-unknown-state.bin"] = with_bytes<std::uint8_t>(connect, 117, 14);
  corpus["raw_event/tcp-connect-unknown-attribution.bin"] =
      with_bytes<std::uint8_t>(connect, 119, 3);

  corpus["config/minimal.json"] =
      R"({"schema":"agentforge.sensor.config","schema_version":"1.0","config_version":"fuzz-1",)"
      R"("collector_id":"synthetic-collector-0001","profile":"development","source":{"kind":"mock"}})"
      "\n";
  corpus["config/full.json"] =
      R"({"schema":"agentforge.sensor.config","schema_version":"1.0","config_version":"fuzz-2",)"
      R"("collector_id":"synthetic-collector-0001","profile":"development","source":{"kind":"mock"},)"
      R"("queue":{"capacity":4096,"overflow_policy":"drop_oldest","block_timeout_ms":10},)"
      R"("pipeline":{"poll_batch":64,"poll_timeout_ms":50,"sink_batch":256,"drain_deadline_ms":2000,)"
      R"("health_interval_ms":1000,"initial_stream_epoch":"1"},"scope":{"cgroup_allowlist":["4242"]},)"
      R"("workloads":[{"cgroup_id":"4242","workload_id":"wl-synthetic-0001","synthetic":true}]})"
      "\n";
  corpus["config/production-mock.json"] =
      R"({"schema":"agentforge.sensor.config","schema_version":"1.0","config_version":"fuzz-3",)"
      R"("collector_id":"synthetic-collector-0001","profile":"production","source":{"kind":"mock"}})"
      "\n";
  corpus["config/v11-collection-and-policy.json"] =
      R"({"schema":"agentforge.sensor.config","schema_version":"1.1","config_version":"fuzz-4",)"
      R"("collector_id":"synthetic-collector-0001","profile":"development","source":{"kind":"mock"},)"
      R"("collection":{"file":"required","network":"optional","file_open_mode":"write_intent_only"},)"
      R"("redaction_policy":{"schema":"agentforge.sensor.redaction_policy","schema_version":"1.0",)"
      R"("policy_version":"fuzz-policy-1","rules":[{"prefix":"/srv/synthetic/work","action":"verbatim"},)"
      R"({"prefix":"/srv/synthetic","action":"prefix_only"}],"default_action":"prefix_only"}})"
      "\n";
  // The same harness also feeds its input to the stand-alone policy reader.
  corpus["config/redaction-policy.json"] =
      R"({"schema":"agentforge.sensor.redaction_policy","schema_version":"1.0",)"
      R"("policy_version":"fuzz-policy-2","rules":[{"prefix":"/srv/synthetic/private","action":"drop_event"},)"
      R"({"prefix":"/","action":"prefix_only"}],"default_action":"drop_event"})"
      "\n";
  corpus["config/redaction-policy-invalid.json"] =
      R"({"schema":"agentforge.sensor.redaction_policy","schema_version":"1.0","policy_version":"p",)"
      R"("rules":[{"prefix":"relative/../path/","action":"hash"}],"default_action":"verbatim"})"
      "\n";
  corpus["config/duplicate-key.json"] =
      R"({"schema":"agentforge.sensor.config","schema":"x","queue":{"capacity":-1,"extra":true}})"
      "\n";
  // 1.3 (Phase 1D): the delivery output, valid with every key, and with bounds that do not nest.
  corpus["config/v13-delivery-output.json"] =
      R"({"schema":"agentforge.sensor.config","schema_version":"1.3","config_version":"fuzz-5",)"
      R"("collector_id":"synthetic-collector-0001","profile":"development","source":{"kind":"mock"},)"
      R"("spool":{"directory":"/var/lib/agentforge/sensor","budget_bytes":67108864,)"
      R"("segment_bytes":4194304,"max_payload_bytes":1048576,"sync_mode":"interval",)"
      R"("sync_interval_ms":1000,"max_quarantine_bytes":1048576},)"
      R"("delivery":{"host":"receiver.synthetic.test","port":7443,)"
      R"("server_name":"receiver.synthetic.test","ca_file":"/etc/agentforge/sensor/ca.pem",)"
      R"("cert_file":"/etc/agentforge/sensor/collector.pem",)"
      R"("key_file":"/etc/agentforge/sensor/collector.key","batch_max_events":1000,)"
      R"("batch_max_bytes":524288,"batch_max_delay_ms":200,"in_flight_window":16,)"
      R"("backoff_base_ms":500,"backoff_factor":2,"backoff_cap_ms":30000,)"
      R"("connect_timeout_ms":5000,"handshake_timeout_ms":5000,"heartbeat_interval_ms":10000}})"
      "\n";
  corpus["config/v13-delivery-invalid.json"] =
      R"({"schema":"agentforge.sensor.config","schema_version":"1.3","config_version":"fuzz-6",)"
      R"("collector_id":"synthetic-collector-0001","profile":"production","source":{"kind":"mock"},)"
      R"("spool":{"directory":"/var/lib/../sensor","segment_bytes":8192,"sync_mode":"interval"},)"
      R"("delivery":{"host":"-receiver","port":0,"server_name":"receiver","ca_file":"ca.pem",)"
      R"("cert_file":"/c.pem","key_file":"/k.pem","batch_max_bytes":2097152,)"
      R"("backoff_base_ms":9000,"backoff_cap_ms":10}})"
      "\n";

  corpus["fixture/valid.jsonl"] =
      R"({"schema":"agentforge.sensor.process_event","schema_version":"1.0","event_type":"process_exec",)"
      R"("source_kind":"synthetic_fixture","collector_id":"synthetic-collector-0001",)"
      R"("boot_id":"00000000-0000-4000-8000-000000000001","stream_epoch":"1","sequence":"1",)"
      R"("monotonic_ns":"1000050000","observed_time_utc":"2026-01-01T00:00:01.000050000Z",)"
      R"("process":{"pid":4100,"start_time_ns":"1000000000","uid":1000,"comm":"syn-shell"},)"
      R"("parent":null,"cgroup_id":"4242","exit_code":null,"synthetic_workload_id":"wl-synthetic-0001"})"
      "\n";
  corpus["fixture/minor-version-unknown-field.jsonl"] =
      R"({"schema":"agentforge.sensor.process_event","schema_version":"1.1","event_type":"process_exit",)"
      R"("source_kind":"synthetic_fixture","collector_id":"c","boot_id":"00000000-0000-4000-8000-000000000001",)"
      R"("stream_epoch":"1","sequence":"2","monotonic_ns":"1","observed_time_utc":null,)"
      R"("process":{"pid":1,"start_time_ns":"0","uid":0,"comm":null},"parent":null,"cgroup_id":null,)"
      R"("exit_code":0,"synthetic_workload_id":null,"workload":{"id":null,"resolution_method":"none"}})"
      "\n";
  corpus["fixture/malformed.jsonl"] = "{\"schema\":\n\n[1,2\n";
  add_transport_seeds(corpus);
  return corpus;
}

// The raw_event seeds the parser must accept; it must reject every other one. This keeps a seed
// from silently changing sides when the layout or the parser changes.
constexpr std::array<std::string_view, 14> kAcceptedRawSeeds{
    "raw_event/exec-valid.bin",
    "raw_event/exit-valid.bin",
    "raw_event/exec-filename-truncated.bin",
    "raw_event/file-open-valid.bin",
    "raw_event/file-open-failed.bin",
    "raw_event/file-open-path-truncated.bin",
    "raw_event/file-open-path-read-failed.bin",
    "raw_event/file-open-how-read-failed.bin",
    "raw_event/file-unlink-valid.bin",
    "raw_event/file-rename-valid.bin",
    "raw_event/tcp-connect-valid.bin",
    "raw_event/tcp-connect-ipv6-valid.bin",
    "raw_event/tcp-established-valid.bin",
    "raw_event/tcp-close-valid.bin",
};

int verify_raw_seeds(const Corpus& corpus) {
  int status = 0;
  std::size_t accepted = 0;
  for (const auto& [relative, bytes] : corpus) {
    if (!relative.starts_with("raw_event/")) {
      continue;
    }
    const auto parsed = sensor::wire::parse_raw_event(
        std::as_bytes(std::span<const char>(bytes.data(), bytes.size())));
    const bool expected =
        std::ranges::find(kAcceptedRawSeeds, std::string_view{relative}) != kAcceptedRawSeeds.end();
    accepted += expected ? 1U : 0U;
    if (parsed.has_value() != expected) {
      std::cerr << relative << ": the parser " << (parsed.has_value() ? "accepts" : "rejects")
                << " this seed, expected the opposite\n";
      status = 1;
    }
  }
  if (accepted != kAcceptedRawSeeds.size()) {
    std::cerr << "an accepted seed is listed but not generated\n";
    status = 1;
  }
  return status;
}

std::string read_file(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

int write_corpus(const std::filesystem::path& root, const Corpus& corpus) {
  for (const auto& [relative, bytes] : corpus) {
    const auto path = root / relative;
    std::filesystem::create_directories(path.parent_path());
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
    output.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    if (!output) {
      std::cerr << "cannot write " << path << '\n';
      return 1;
    }
  }
  std::cout << "wrote " << corpus.size() << " corpus files\n";
  return 0;
}

int check_corpus(const std::filesystem::path& root, const Corpus& corpus) {
  int status = 0;
  std::set<std::string> present;
  std::error_code error;
  for (const auto& entry : std::filesystem::recursive_directory_iterator(root, error)) {
    if (entry.is_regular_file()) {
      present.insert(std::filesystem::relative(entry.path(), root).generic_string());
    }
  }
  for (const auto& [relative, bytes] : corpus) {
    if (!present.contains(relative)) {
      std::cerr << "missing: " << relative << '\n';
      status = 1;
    } else if (read_file(root / relative) != bytes) {
      std::cerr << "differs from the generator: " << relative << '\n';
      status = 1;
    }
    present.erase(relative);
  }
  for (const auto& extra : present) {
    std::cerr << "not produced by the generator: " << extra << '\n';
    status = 1;
  }
  if (status == 0) {
    std::cout << "corpus matches the generator (" << corpus.size() << " files)\n";
  } else {
    std::cerr << "regenerate with: forge_sensor_corpus_generator --write " << root << '\n';
  }
  return status;
}

int run(std::span<char*> arguments) {
  if (arguments.size() != 3) {
    std::cerr << "usage: forge_sensor_corpus_generator (--write|--check) <corpus-dir>\n";
    return 2;
  }
  const std::string_view mode = arguments[1];
  const std::filesystem::path root = arguments[2];
  const Corpus corpus = generate();
  if (verify_raw_seeds(corpus) != 0 || verify_transport_seeds(corpus) != 0) {
    return 1;
  }
  if (mode == "--write") {
    return write_corpus(root, corpus);
  }
  if (mode == "--check") {
    return check_corpus(root, corpus);
  }
  std::cerr << "unknown mode\n";
  return 2;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(std::span<char*>(argv, static_cast<std::size_t>(argc)));
  } catch (const std::exception& error) {
    std::cerr << "corpus generator failed: " << error.what() << '\n';
    return 1;
  } catch (...) {
    return 1;
  }
}
