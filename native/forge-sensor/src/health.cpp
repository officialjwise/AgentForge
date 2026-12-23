#include "agentforge/sensor/health.hpp"

#include <cstddef>
#include <exception>
#include <iostream>
#include <mutex>
#include <optional>
#include <ostream>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/health_reporter.hpp"
#include "json_text.hpp"

namespace agentforge::sensor {
namespace {

template <typename Enum, std::size_t Size>
std::string_view name_of(Enum value, const std::array<std::string_view, Size>& names) noexcept {
  const auto index = static_cast<std::size_t>(value);
  return index < names.size() ? names[index] : std::string_view{"unknown"};
}

void write_queue(detail::JsonObjectWriter& counters, const QueueCounters& queue) {
  detail::JsonObjectWriter writer(counters.key("queue"));
  writer.decimal("capacity", queue.capacity);
  writer.decimal("depth", queue.depth);
  writer.decimal("high_watermark", queue.high_watermark);
  writer.decimal("pushed", queue.pushed);
  writer.decimal("popped", queue.popped);
  writer.decimal("dropped_newest", queue.dropped_newest);
  writer.decimal("dropped_oldest", queue.dropped_oldest);
  writer.decimal("block_timeouts", queue.block_timeouts);
  writer.decimal("rejected_closed", queue.rejected_closed);
  writer.decimal("cleared", queue.cleared);
  writer.finish();
}

void write_counters(detail::JsonObjectWriter& record, const StageCounters& counters) {
  detail::JsonObjectWriter stages(record.key("counters"));
  {
    detail::JsonObjectWriter source(stages.key("source"));
    source.decimal("received", counters.source.received);
    source.decimal("dropped_at_source", counters.source.dropped_at_source);
    source.decimal("malformed", counters.source.malformed);
    source.decimal("poll_errors", counters.source_poll_errors);
    source.finish();
  }
  {
    detail::JsonObjectWriter parser(stages.key("parser"));
    parser.decimal("accepted", counters.parser.accepted);
    parser.decimal("rejected", counters.parser.rejected);
    detail::JsonObjectWriter by_code(parser.key("rejected_by_code"));
    for (std::size_t index = 0; index < wire::kParseErrorCodeNames.size(); ++index) {
      by_code.decimal(wire::kParseErrorCodeNames[index], counters.parser.rejected_by_code[index]);
    }
    by_code.finish();
    parser.finish();
  }
  {
    detail::JsonObjectWriter normalizer(stages.key("normalizer"));
    normalizer.decimal("normalized", counters.normalizer.normalized);
    normalizer.decimal("filtered", counters.normalizer.filtered);
    normalizer.decimal("failed", counters.normalizer.failed);
    normalizer.decimal("dropped_by_policy", counters.normalizer.dropped_by_policy);
    normalizer.finish();
  }
  {
    detail::JsonObjectWriter sequencer(stages.key("sequencer"));
    sequencer.decimal("sequenced", counters.sequenced);
    sequencer.decimal("exhausted_drops", counters.sequence_exhausted_drops);
    sequencer.finish();
  }
  write_queue(stages, counters.queue);
  {
    detail::JsonObjectWriter sink(stages.key("sink"));
    sink.decimal("submitted", counters.sink.submitted);
    sink.decimal("accepted", counters.sink.accepted);
    sink.decimal("rejected", counters.sink.rejected);
    sink.decimal("failed_submissions", counters.sink.failed_submissions);
    sink.decimal("failed_flushes", counters.sink.failed_flushes);
    sink.finish();
  }
  {
    detail::JsonObjectWriter lifecycle(stages.key("lifecycle"));
    lifecycle.decimal("generated", counters.lifecycle_generated);
    lifecycle.finish();
  }
  stages.finish();
}

void write_latency(detail::JsonObjectWriter& delivery, std::string_view name,
                   const LatencySummary& latency) {
  detail::JsonObjectWriter writer(delivery.key(name));
  writer.decimal("window_ms", latency.window_ms);
  writer.decimal("samples", latency.samples);
  writer.optional_decimal("p50_ms", latency.p50_ms);
  writer.optional_decimal("p95_ms", latency.p95_ms);
  writer.optional_decimal("p99_ms", latency.p99_ms);
  writer.finish();
}

// The 1.4 hook members (DEC-1D-122 D3), after detail.
void write_hook_state(detail::JsonObjectWriter& hook, const HookReport& report) {
  hook.string("attachment_result", to_string(report.status));
  hook.string("current_state", to_string(current_state(report)));
  hook.boolean("monitoring_active", monitoring_active(report));
  if (report.detach_reason.has_value()) {
    hook.string("detach_reason", to_string(*report.detach_reason));
  } else {
    hook.null("detach_reason");
  }
}

// The 1.4 delivery member drain_outcome (D4): an object in the stopped record, null otherwise.
void write_drain_outcome(detail::JsonObjectWriter& delivery,
                         const std::optional<DrainOutcome>& outcome) {
  if (!outcome.has_value()) {
    delivery.null("drain_outcome");
    return;
  }
  detail::JsonObjectWriter writer(delivery.key("drain_outcome"));
  writer.string("result", to_string(outcome->result));
  writer.decimal("records_pending", outcome->records_pending);
  writer.decimal("batches_acknowledged", outcome->batches_acknowledged);
  writer.finish();
}

// The 1.3 members, after coverage.
void write_v13(detail::JsonObjectWriter& record, const HealthSnapshot& snapshot) {
  record.boolean("attach_attempted", snapshot.attach_attempted);
  {
    detail::JsonObjectWriter loss(record.key("loss"));
    loss.optional_decimal("kernel", snapshot.loss.kernel);
    loss.decimal("staging", snapshot.loss.staging);
    loss.decimal("pipeline", snapshot.loss.pipeline);
    loss.optional_decimal("spool", snapshot.loss.spool);
    loss.optional_decimal("transport", snapshot.loss.transport);
    loss.finish();
  }
  if (snapshot.spool.has_value()) {
    detail::JsonObjectWriter spool(record.key("spool"));
    spool.decimal("bytes_used", snapshot.spool->bytes_used);
    spool.decimal("bytes_limit", snapshot.spool->bytes_limit);
    spool.decimal("records", snapshot.spool->records);
    spool.optional_decimal("oldest_record_age_ms", snapshot.spool->oldest_record_age_ms);
    spool.boolean("previous_run_unclean", snapshot.spool->previous_run_unclean);
    spool.finish();
  } else {
    record.null("spool");
  }
  if (snapshot.delivery.has_value()) {
    const DeliveryMetrics& metrics = *snapshot.delivery;
    detail::JsonObjectWriter delivery(record.key("delivery"));
    delivery.decimal("batches_sent", metrics.batches_sent);
    delivery.decimal("batches_acked", metrics.batches_acked);
    delivery.decimal("retries", metrics.retries);
    delivery.decimal("reconnects", metrics.reconnects);
    delivery.optional_decimal("oldest_unacked_age_ms", metrics.oldest_unacked_age_ms);
    write_latency(delivery, "ack_latency", metrics.ack_latency);
    write_latency(delivery, "end_to_end_latency", metrics.end_to_end_latency);
    write_drain_outcome(delivery, metrics.drain_outcome);
    delivery.finish();
  } else {
    record.null("delivery");
  }
  {
    std::string& reasons = record.key("extended_degraded_reasons");
    reasons.push_back('[');
    for (std::size_t index = 0; index < snapshot.extended_degraded_reasons.size(); ++index) {
      if (index > 0) {
        reasons.push_back(',');
      }
      detail::append_json_string(reasons, snapshot.extended_degraded_reasons[index]);
    }
    reasons.push_back(']');
  }
  record.optional_string("binary_digest", snapshot.build.binary_digest);
  record.optional_string("kernel_release", snapshot.build.kernel_release);
  record.optional_string("architecture", snapshot.build.architecture);
  if (snapshot.profile.has_value()) {
    const PipelineProfile& profile = *snapshot.profile;
    detail::JsonObjectWriter writer(record.key("profile"));
    writer.string("clock", "steady");
    {
      detail::JsonObjectWriter producer(writer.key("producer"));
      producer.decimal("batches", profile.producer_batches);
      producer.decimal("records", profile.producer_records);
      producer.decimal("poll_wait_ns", profile.poll_wait_ns);
      producer.decimal("parse_ns", profile.parse_ns);
      producer.decimal("normalize_ns", profile.normalize_ns);
      producer.decimal("sequence_ns", profile.sequence_ns);
      producer.decimal("queue_push_ns", profile.queue_push_ns);
      producer.finish();
    }
    {
      detail::JsonObjectWriter consumer(writer.key("consumer"));
      consumer.decimal("batches", profile.consumer_batches);
      consumer.decimal("events", profile.consumer_events);
      consumer.decimal("sink_submit_ns", profile.sink_submit_ns);
      consumer.finish();
    }
    writer.finish();
  } else {
    record.null("profile");
  }
}

void write_map(detail::JsonObjectWriter& groups, std::string_view name,
               const std::optional<MapOccupancy>& map) {
  if (!map.has_value()) {
    groups.null(name);
    return;
  }
  detail::JsonObjectWriter writer(groups.key(name));
  writer.decimal("entries", map->entries);
  writer.decimal("capacity", map->capacity);
  writer.finish();
}

void write_kernel_groups(detail::JsonObjectWriter& record, const KernelGroupCounters& kernel) {
  detail::JsonObjectWriter groups(record.key("kernel_groups"));
  groups.decimal("seq_allocated", kernel.seq_allocated);
  groups.decimal("recursion_misses", kernel.recursion_misses);
  if (kernel.file.has_value()) {
    const FileKernelCounters& file = *kernel.file;
    detail::JsonObjectWriter writer(groups.key("file"));
    writer.decimal("enter_seen", file.enter_seen);
    writer.decimal("enter_filtered", file.enter_filtered);
    writer.decimal("stored", file.stored);
    writer.decimal("store_failed", file.store_failed);
    writer.decimal("exit_seen", file.exit_seen);
    writer.decimal("exit_filtered", file.exit_filtered);
    writer.decimal("exit_without_enter", file.exit_without_enter);
    writer.decimal("skipped_by_mode", file.skipped_by_mode);
    writer.decimal("emitted", file.emitted);
    writer.decimal("rb_reserve_failed", file.rb_reserve_failed);
    writer.decimal("read_errors", file.read_errors);
    writer.decimal("compat_ignored", file.compat_ignored);
    writer.finish();
  } else {
    groups.null("file");
  }
  if (kernel.network.has_value()) {
    const NetworkKernelCounters& network = *kernel.network;
    detail::JsonObjectWriter writer(groups.key("network"));
    writer.decimal("seen", network.seen);
    writer.decimal("filtered", network.filtered);
    writer.decimal("unattributed_transitions", network.unattributed_transitions);
    writer.decimal("intermediate", network.intermediate);
    writer.decimal("emitted", network.emitted);
    writer.decimal("rb_reserve_failed", network.rb_reserve_failed);
    writer.decimal("track_failed", network.track_failed);
    writer.decimal("read_errors", network.read_errors);
    writer.finish();
  } else {
    groups.null("network");
  }
  write_map(groups, "file_calls_map", kernel.file_calls_map);
  write_map(groups, "sockets_map", kernel.sockets_map);
  groups.finish();
}

}  // namespace

std::string_view to_string(HealthState state) noexcept { return name_of(state, kHealthStateNames); }

std::string_view to_string(DegradedReason reason) noexcept {
  return name_of(reason, kDegradedReasonNames);
}

std::string_view to_string(HookStatus status) noexcept { return name_of(status, kHookStatusNames); }

std::string_view to_string(DrainResult result) noexcept {
  return name_of(result, kDrainResultNames);
}

std::string_view to_string(HookDetachReason reason) noexcept {
  return name_of(reason, kHookDetachReasonNames);
}

std::string_view to_string(HookCurrentState state) noexcept {
  return name_of(state, kHookCurrentStateNames);
}

HookCurrentState current_state(const HookReport& hook) noexcept {
  if (hook.detach_reason.has_value()) {
    return HookCurrentState::detached;
  }
  return hook.status == HookStatus::attached ? HookCurrentState::active
                                             : HookCurrentState::never_attached;
}

bool monitoring_active(const HookReport& hook) noexcept {
  return current_state(hook) == HookCurrentState::active;
}

LossByStage loss_by_stage(const HealthSnapshot& snapshot) {
  LossByStage loss;
  if (snapshot.kernel_counters.has_value() || snapshot.kernel_groups.has_value()) {
    std::uint64_t kernel = 0;
    if (snapshot.kernel_counters.has_value()) {
      kernel += snapshot.kernel_counters->rb_reserve_failed;
    }
    if (snapshot.kernel_groups.has_value()) {
      if (snapshot.kernel_groups->file.has_value()) {
        kernel += snapshot.kernel_groups->file->rb_reserve_failed;
      }
      if (snapshot.kernel_groups->network.has_value()) {
        kernel += snapshot.kernel_groups->network->rb_reserve_failed;
      }
    }
    loss.kernel = kernel;
  }
  const StageCounters& counters = snapshot.counters;
  loss.staging = counters.source.dropped_at_source;
  const QueueCounters& queue = counters.queue;
  loss.pipeline = counters.parser.rejected + counters.normalizer.failed +
                  counters.sequence_exhausted_drops + queue.dropped_newest + queue.dropped_oldest +
                  queue.block_timeouts + queue.rejected_closed + queue.cleared +
                  counters.sink.rejected;
  return loss;
}

std::string to_json_line(const HealthSnapshot& snapshot) {
  std::string out;
  out.reserve(2048);
  detail::JsonObjectWriter record(out);
  record.string("schema", kHealthSchemaId);
  record.string("schema_version",
                std::to_string(kHealthSchemaMajor) + "." + std::to_string(kHealthSchemaMinor));
  record.string("collector_id", snapshot.collector_id);
  record.string("boot_id", snapshot.boot_id.to_string());
  record.decimal("stream_epoch", snapshot.stream_epoch);
  record.string("source_kind", to_string(snapshot.source_kind));
  record.string("state", to_string(snapshot.state));
  {
    std::string& reasons = record.key("degraded_reasons");
    reasons.push_back('[');
    for (std::size_t index = 0; index < snapshot.degraded_reasons.size(); ++index) {
      if (index > 0) {
        reasons.push_back(',');
      }
      detail::append_json_string(reasons, to_string(snapshot.degraded_reasons[index]));
    }
    reasons.push_back(']');
  }
  {
    std::string& hooks = record.key("hooks");
    hooks.push_back('[');
    for (std::size_t index = 0; index < snapshot.hooks.size(); ++index) {
      if (index > 0) {
        hooks.push_back(',');
      }
      detail::JsonObjectWriter hook(hooks);
      hook.string("name", snapshot.hooks[index].name);
      hook.string("status", to_string(snapshot.hooks[index].status));
      hook.string("detail", snapshot.hooks[index].detail);
      write_hook_state(hook, snapshot.hooks[index]);
      hook.finish();
    }
    hooks.push_back(']');
  }
  write_counters(record, snapshot.counters);
  record.optional_decimal("last_sequence", snapshot.last_sequence);
  record.optional_decimal("previous_epoch_last_sequence", snapshot.previous_epoch_last_sequence);
  record.optional_string("config_version", snapshot.config_version);
  record.decimal("uptime_ns", snapshot.uptime_ns);
  if (snapshot.error.has_value()) {
    detail::JsonObjectWriter error(record.key("error"));
    error.string("code", to_string(snapshot.error->code));
    error.string("message", snapshot.error->message);
    error.finish();
  } else {
    record.null("error");
  }
  if (snapshot.kernel_counters.has_value()) {
    const KernelCounters& kernel = *snapshot.kernel_counters;
    detail::JsonObjectWriter counters(record.key("kernel_counters"));
    counters.decimal("seen", kernel.seen);
    counters.decimal("filtered", kernel.filtered);
    counters.decimal("thread_exits_ignored", kernel.thread_exits_ignored);
    counters.decimal("emitted", kernel.emitted);
    counters.decimal("rb_reserve_failed", kernel.rb_reserve_failed);
    counters.decimal("read_errors", kernel.read_errors);
    counters.finish();
  } else {
    record.null("kernel_counters");
  }
  if (snapshot.kernel_groups.has_value()) {
    write_kernel_groups(record, *snapshot.kernel_groups);
  } else {
    record.null("kernel_groups");
  }
  if (snapshot.coverage.has_value()) {
    record.key("coverage") += to_json(*snapshot.coverage);
  } else {
    record.null("coverage");
  }
  write_v13(record, snapshot);
  record.finish();
  return out;
}

void RecordingHealthReporter::report(const HealthSnapshot& snapshot) noexcept {
  try {
    const std::lock_guard lock(mutex_);
    if (snapshots_.size() < max_snapshots_) {
      snapshots_.push_back(snapshot);
    } else {
      ++discarded_;
    }
  } catch (...) {
    // Out of memory while recording: the snapshot is lost; report() must not throw.
    const std::lock_guard lock(mutex_);
    ++discarded_;
  }
}

std::vector<HealthSnapshot> RecordingHealthReporter::snapshots() const {
  const std::lock_guard lock(mutex_);
  return snapshots_;
}

std::size_t RecordingHealthReporter::discarded() const {
  const std::lock_guard lock(mutex_);
  return discarded_;
}

void LogHealthReporter::report(const HealthSnapshot& snapshot) noexcept {
  const std::lock_guard lock(mutex_);
  try {
    output_ << to_json_line(snapshot) << '\n';
    output_.flush();
    if (!output_) {
      ++write_failures_;
      output_.clear();
    }
  } catch (...) {
    ++write_failures_;
  }
}

std::size_t LogHealthReporter::write_failures() const {
  const std::lock_guard lock(mutex_);
  return write_failures_;
}

}  // namespace agentforge::sensor
