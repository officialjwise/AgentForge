#include "agentforge/sensor/pipeline.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace agentforge::sensor {
namespace {

constexpr auto kRelaxed = std::memory_order_relaxed;
// Upper bound on one consumer wait, so stop requests and health intervals are noticed promptly.
constexpr std::chrono::milliseconds kConsumerWait{20};

bool is_identifier(std::string_view text) noexcept {
  return !text.empty() && text.size() <= kMaxIdentifierLength &&
         std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= 'A' && character <= 'Z') ||
                  (character >= 'a' && character <= 'z') ||
                  (character >= '0' && character <= '9') || character == '.' || character == '_' ||
                  character == '-';
         });
}

QueueCounters since(const QueueCounters& now, const QueueCounters& base) noexcept {
  QueueCounters delta = now;
  delta.pushed -= base.pushed;
  delta.popped -= base.popped;
  delta.dropped_newest -= base.dropped_newest;
  delta.dropped_oldest -= base.dropped_oldest;
  delta.block_timeouts -= base.block_timeouts;
  delta.rejected_closed -= base.rejected_closed;
  delta.cleared -= base.cleared;
  return delta;
}

SourceCounters since(const SourceCounters& now, const SourceCounters& base) noexcept {
  return SourceCounters{now.received - base.received,
                        now.dropped_at_source - base.dropped_at_source,
                        now.malformed - base.malformed};
}

// A delivery provider's cumulative count minus its value when the run started; nullopt when the
// provider has no such stage. A provider must not count down; if one does, this reports 0.
std::optional<std::uint64_t> increase_since(std::optional<std::uint64_t> now,
                                            std::optional<std::uint64_t> base) noexcept {
  if (!now.has_value()) {
    return std::nullopt;
  }
  const std::uint64_t start = base.value_or(0);
  return *now >= start ? *now - start : 0;
}

std::uint64_t nanoseconds_between(std::chrono::steady_clock::time_point from,
                                  std::chrono::steady_clock::time_point to) noexcept {
  const auto count = std::chrono::duration_cast<std::chrono::nanoseconds>(to - from).count();
  return count > 0 ? static_cast<std::uint64_t>(count) : 0;
}

std::uint64_t elapsed_ns(std::chrono::steady_clock::time_point from) noexcept {
  return nanoseconds_between(from, std::chrono::steady_clock::now());
}

// The reason a loss_marker names for a stage.
std::string_view loss_reason(LossStage stage) noexcept {
  switch (stage) {
    case LossStage::kernel:
      return "ring_buffer_full";
    case LossStage::staging:
      return "source_dropped";
    case LossStage::pipeline:
      return "pipeline_loss";
    case LossStage::spool:
      return "spool_loss";
    case LossStage::transport:
      return "transport_loss";
  }
  return "unknown";
}

// DEC-1C-04: before the source was asked to attach (the report written while starting), a hook
// that is not_attempted is expected, not unavailable.
std::vector<DegradedReason> degraded_reasons(const StageCounters& counters,
                                             const std::vector<HookReport>& hooks,
                                             bool attach_attempted) {
  std::vector<DegradedReason> reasons;
  if (std::any_of(hooks.begin(), hooks.end(), [attach_attempted](const HookReport& hook) {
        return hook.status != HookStatus::attached &&
               (attach_attempted || hook.status != HookStatus::not_attempted);
      })) {
    reasons.push_back(DegradedReason::hook_unavailable);
  }
  if (counters.source.dropped_at_source > 0) {
    reasons.push_back(DegradedReason::source_loss);
  }
  if (counters.source.malformed > 0 || counters.parser.rejected > 0) {
    reasons.push_back(DegradedReason::malformed_records);
  }
  if (counters.normalizer.failed > 0) {
    reasons.push_back(DegradedReason::normalization_failures);
  }
  const auto& queue = counters.queue;
  if (queue.dropped_newest + queue.dropped_oldest + queue.block_timeouts + queue.rejected_closed >
      0) {
    reasons.push_back(DegradedReason::queue_overflow);
  }
  if (counters.sink.rejected + counters.sink.failed_submissions + counters.sink.failed_flushes >
      0) {
    reasons.push_back(DegradedReason::sink_failures);
  }
  if (queue.cleared > 0) {
    reasons.push_back(DegradedReason::undrained_at_shutdown);
  }
  if (counters.sequence_exhausted_drops > 0) {
    reasons.push_back(DegradedReason::sequence_exhausted);
  }
  return reasons;
}

// The reported state. A running sensor with any reason is degraded, except that (health 1.4,
// DEC-1D-122 D5) a running sensor whose only reason is transport_not_started is still starting:
// its delivery has not started yet, which is no fault.
HealthState state_of(HealthState state, const HealthSnapshot& snapshot) {
  if (state != HealthState::running) {
    return state;
  }
  if (snapshot.degraded_reasons.empty() && snapshot.extended_degraded_reasons.size() == 1 &&
      snapshot.extended_degraded_reasons.front() == kTransportNotStartedReason) {
    return HealthState::starting;
  }
  const bool degraded =
      !snapshot.degraded_reasons.empty() || !snapshot.extended_degraded_reasons.empty();
  return degraded ? HealthState::degraded : HealthState::running;
}

}  // namespace

PipelineOptions PipelineOptions::from_config(const SensorConfig& config) {
  PipelineOptions options;
  options.collector_id = config.collector_id;
  options.config_version = config.config_version;
  options.initial_stream_epoch = config.pipeline.initial_stream_epoch;
  options.queue = config.queue;
  options.poll_batch = config.pipeline.poll_batch;
  options.poll_timeout = config.pipeline.poll_timeout;
  options.sink_batch = config.pipeline.sink_batch;
  options.drain_deadline = config.pipeline.drain_deadline;
  options.health_interval = config.pipeline.health_interval;
  options.lifecycle_events = config.pipeline.lifecycle_events;
  options.heartbeat_interval = config.pipeline.heartbeat_interval;
  if (config.cgroup_allowlist.has_value()) {
    options.source_options.cgroup_allowlist = *config.cgroup_allowlist;
  }
  return options;
}

Result<std::unique_ptr<SensorPipeline>> SensorPipeline::create(PipelineOptions options,
                                                               Parts parts) {
  using Created = std::unique_ptr<SensorPipeline>;
  if (!is_identifier(options.collector_id)) {
    return fail<Created>(ErrorCode::invalid_argument,
                         "collector_id must be 1 to 128 characters of [A-Za-z0-9._-]");
  }
  if (options.poll_batch == 0 || options.poll_batch > 1024 || options.sink_batch == 0 ||
      options.sink_batch > 4096) {
    return fail<Created>(ErrorCode::invalid_argument,
                         "poll_batch must be 1 to 1024 and sink_batch 1 to 4096");
  }
  if (options.poll_timeout.count() <= 0 || options.health_interval.count() <= 0 ||
      options.drain_deadline.count() < 0) {
    return fail<Created>(ErrorCode::invalid_argument,
                         "timeouts and intervals must be positive (drain deadline >= 0)");
  }
  if (options.heartbeat_interval < std::chrono::seconds{1} ||
      options.heartbeat_interval > std::chrono::seconds{60}) {
    return fail<Created>(ErrorCode::invalid_argument, "heartbeat_interval must be 1 to 60 seconds");
  }
  if (!is_valid_build_info(options.build)) {
    return fail<Created>(ErrorCode::invalid_argument,
                         "build: binary_digest must be sha256:<64 hex>; kernel_release and "
                         "architecture must be 1 to 128 of [A-Za-z0-9._+~-]");
  }
  if (options.initial_stream_epoch == 0) {
    return fail<Created>(ErrorCode::invalid_argument, "stream epochs start at 1");
  }
  auto queue = BoundedQueue<NormalizedEvent>::create(
      options.queue.capacity, options.queue.overflow_policy, options.queue.block_timeout);
  if (!queue.has_value()) {
    return Result<Created>::failure(std::move(queue).error());
  }
  return Result<Created>::success(std::make_unique<SensorPipeline>(
      ConstructionKey{}, std::move(options), parts, std::move(queue).value()));
}

SensorPipeline::SensorPipeline(ConstructionKey /*key*/, PipelineOptions options, Parts parts,
                               std::unique_ptr<BoundedQueue<NormalizedEvent>> queue)
    : options_(std::move(options)),
      parts_(parts),
      queue_(std::move(queue)),
      counters_(std::make_unique<AtomicCounters>()) {}

SensorPipeline::~SensorPipeline() { stop(); }

Result<void> SensorPipeline::start() {
  std::uint64_t epoch = options_.initial_stream_epoch;
  {
    const std::lock_guard lock(mutex_);
    if (run_state_ == RunState::running) {
      return Result<void>::failure(Error{ErrorCode::invalid_state, "pipeline already running"});
    }
    if (run_state_ != RunState::idle) {
      if (stream_.stream_epoch == std::numeric_limits<std::uint64_t>::max()) {
        return Result<void>::failure(
            Error{ErrorCode::sequence_exhausted, "stream epochs exhausted"});
      }
      epoch = stream_.stream_epoch + 1;
    }
  }
  // S-8: the epoch is durable before anything is emitted under it. Nothing changes on a failure,
  // so a retry uses the same epoch (nothing was emitted under it). Only this thread changes the
  // stream while no run is active, so the state read above still holds below.
  if (options_.reserve_stream_epoch) {
    if (auto reserved = options_.reserve_stream_epoch(epoch); !reserved.has_value()) {
      Error error{reserved.error().code, "stream epoch " + std::to_string(epoch) +
                                             " could not be reserved: " + reserved.error().message};
      {
        const std::lock_guard lock(mutex_);
        health_state_ = HealthState::failed;
        failure_ = error;
      }
      report(HealthState::failed);
      return Result<void>::failure(std::move(error));
    }
  }
  const DeliveryLoss delivery_baseline = delivery_loss();
  {
    const std::lock_guard lock(mutex_);
    if (run_state_ != RunState::idle) {
      previous_epoch_last_sequence_ = sequencer_.has_value() ? sequencer_->last() : std::nullopt;
    }
    delivery_baseline_ = delivery_baseline;
    stream_ = StreamKey{options_.collector_id, parts_.clock.boot_id(), epoch};
    sequencer_.emplace(stream_);
    last_sequence_.store(0, kRelaxed);
    counters_ = std::make_unique<AtomicCounters>();
    queue_baseline_ = queue_->counters();
    source_baseline_ = parts_.source.counters();
    queue_->reopen();
    failure_.reset();
    producer_done_ = false;
    drain_deadline_.reset();
    sealed_ = false;
    stop_drain_timed_out_ = false;
    drain_outcome_.reset();
    seal_requested_.store(false);
    run_started_monotonic_ns_ = parts_.clock.monotonic_ns();
    health_state_ = HealthState::starting;
    attach_attempted_ = false;
  }
  report(HealthState::starting);
  {
    const std::lock_guard lock(mutex_);
    attach_attempted_ = true;
  }

  auto started = parts_.source.start(options_.source_options);
  if (!started.has_value()) {
    {
      const std::lock_guard lock(mutex_);
      run_state_ = RunState::failed;
      health_state_ = HealthState::failed;
      failure_ = Error{ErrorCode::start_failed, started.error().message};
    }
    report(HealthState::failed);
    idle_changed_.notify_all();
    return Result<void>::failure(Error{ErrorCode::start_failed, started.error().message});
  }
  {
    const std::lock_guard lock(mutex_);
    run_state_ = RunState::running;
    health_state_ = HealthState::running;
  }
  try {
    stop_producer_.store(false);
    stop_consumer_.store(false);
    consumer_ = std::thread([this] {
      announce_thread(options_.on_thread_start, kConsumerThreadRole);
      consume();
    });
    producer_ = std::thread([this] {
      announce_thread(options_.on_thread_start, kProducerThreadRole);
      produce();
    });
  } catch (const std::exception& error) {
    // Thread creation failed: stop whatever started and report the failure.
    stop();
    const std::lock_guard lock(mutex_);
    run_state_ = RunState::failed;
    health_state_ = HealthState::failed;
    failure_ = Error{ErrorCode::start_failed, error.what()};
    return Result<void>::failure(*failure_);
  }
  report(current_health_state());
  return Result<void>::success();
}

void SensorPipeline::produce() {
  std::vector<RawRecord> batch(options_.poll_batch);
  Staging staging;
  staging.parsed.resize(options_.poll_batch);
  staging.normalized.resize(options_.poll_batch);
  NormalizationContext context;
  {
    const std::lock_guard lock(mutex_);
    context.boot_id = stream_.boot_id;
    context.stream_epoch = stream_.stream_epoch;
  }
  context.collector_id = options_.collector_id;
  context.source_kind = parts_.source.kind();

  LifecycleState lifecycle;
  auto next_heartbeat = std::chrono::steady_clock::now() + options_.heartbeat_interval;
  if (options_.lifecycle_events) {
    emit_start(context, lifecycle);
  }
  while (!stop_producer_.load()) {
    if (parts_.source.exhausted()) {
      break;
    }
    const auto poll_started = std::chrono::steady_clock::now();
    auto polled = parts_.source.poll(batch, options_.poll_timeout);
    counters_->poll_wait_ns.fetch_add(elapsed_ns(poll_started), kRelaxed);
    if (!polled.has_value()) {
      counters_->source_poll_errors.fetch_add(1, kRelaxed);
      std::this_thread::sleep_for(std::min(options_.poll_timeout, std::chrono::milliseconds{10}));
      continue;
    }
    // A reboot (new boot ID) ends the stream: the next stream gets the next epoch.
    if (const BootId boot = parts_.clock.boot_id(); boot != context.boot_id) {
      if (!begin_boot_stream(boot, context)) {
        break;  // the producer stops and health reports the error
      }
    }
    const std::size_t count = std::min(polled.value(), batch.size());
    if (count > 0) {
      process_batch(std::span<const RawRecord>(batch.data(), count), staging, context);
    }
    if (options_.lifecycle_events && std::chrono::steady_clock::now() >= next_heartbeat) {
      emit_heartbeat(LifecycleType::heartbeat, context, lifecycle);
      next_heartbeat = std::chrono::steady_clock::now() + options_.heartbeat_interval;
    }
  }
  // DC-SEN-036: the stop record's loss counts every event issued before it, so the queue is drained
  // and the sink sealed first, within the drain deadline. If that does not finish in time, the run
  // writes no stop record rather than one whose loss is incomplete: the stream then ends as after
  // a crash, and health reports stop_drain_timeout.
  if (options_.lifecycle_events && seal_before_stop()) {
    emit_heartbeat(LifecycleType::sensor_stop, context, lifecycle);
  }
  {
    const std::lock_guard lock(mutex_);
    producer_done_ = true;
  }
  idle_changed_.notify_all();
}

bool SensorPipeline::seal_before_stop() {
  std::unique_lock lock(mutex_);
  const auto deadline = std::chrono::steady_clock::now() + options_.drain_deadline;
  drain_deadline_ = deadline;
  seal_requested_.store(true);
  if (idle_changed_.wait_until(lock, deadline, [this] { return sealed_; })) {
    return true;
  }
  stop_drain_timed_out_ = true;
  return false;
}

void SensorPipeline::seal_if_requested(bool& sealed) {
  // The producer requests the seal after its last push, so an empty queue then means every event
  // issued before the stop record reached the sink.
  if (sealed || !seal_requested_.load() || queue_->size() != 0) {
    return;
  }
  std::optional<std::chrono::steady_clock::time_point> deadline;
  {
    const std::lock_guard lock(mutex_);
    deadline = drain_deadline_;
  }
  if (!parts_.sink.seal(deadline.value_or(std::chrono::steady_clock::now())).has_value()) {
    counters_->sink_failed_flushes.fetch_add(1, kRelaxed);
  }
  sealed = true;
  {
    const std::lock_guard lock(mutex_);
    sealed_ = true;
  }
  idle_changed_.notify_all();
}

bool SensorPipeline::begin_boot_stream(const BootId& boot, NormalizationContext& context) {
  std::uint64_t epoch = 0;
  {
    const std::lock_guard lock(mutex_);
    if (stream_.stream_epoch == std::numeric_limits<std::uint64_t>::max()) {
      failure_ = Error{ErrorCode::sequence_exhausted, "stream epochs exhausted"};
      return false;  // epochs never wrap
    }
    epoch = stream_.stream_epoch + 1;
  }
  // S-8, as in start(). The producer is the only writer of the stream while it runs.
  if (options_.reserve_stream_epoch) {
    if (auto reserved = options_.reserve_stream_epoch(epoch); !reserved.has_value()) {
      const std::lock_guard lock(mutex_);
      failure_ =
          Error{reserved.error().code, "stream epoch " + std::to_string(epoch) +
                                           " could not be reserved: " + reserved.error().message};
      return false;
    }
  }
  const std::lock_guard lock(mutex_);
  previous_epoch_last_sequence_ = sequencer_.has_value() ? sequencer_->last() : std::nullopt;
  stream_ = StreamKey{options_.collector_id, boot, epoch};
  sequencer_.emplace(stream_);
  last_sequence_.store(0, kRelaxed);
  context.boot_id = boot;
  context.stream_epoch = epoch;
  return true;
}

SensorPipeline::DeliveryLoss SensorPipeline::delivery_loss() const {
  if (parts_.delivery == nullptr) {
    return {};
  }
  return DeliveryLoss{parts_.delivery->spool_loss(), parts_.delivery->transport_loss()};
}

// Each stage runs over the whole batch before the next starts, so that the stage is timed once
// per batch (health `profile`, DC-SEN-023). Records keep their order: a record's sequence number
// is assigned in polling order and the queue receives the records in that order.
void SensorPipeline::process_batch(std::span<const RawRecord> records, Staging& staging,
                                   const NormalizationContext& context) {
  auto& counters = *counters_;
  auto mark = std::chrono::steady_clock::now();
  const auto lap = [&mark](std::atomic<std::uint64_t>& total) {
    const auto now = std::chrono::steady_clock::now();
    total.fetch_add(nanoseconds_between(mark, now), kRelaxed);
    mark = now;
  };
  for (std::size_t index = 0; index < records.size(); ++index) {
    auto parsed = wire::parse_raw_event(records[index].view());
    if (!parsed.has_value()) {
      counters.parser_rejected.fetch_add(1, kRelaxed);
      counters.rejected_by_code[static_cast<std::size_t>(parsed.error())].fetch_add(1, kRelaxed);
      staging.parsed[index].reset();
      continue;
    }
    counters.parser_accepted.fetch_add(1, kRelaxed);
    staging.parsed[index] = parsed.value();
  }
  lap(counters.parse_ns);
  for (std::size_t index = 0; index < records.size(); ++index) {
    staging.normalized[index].reset();
    const std::optional<wire::ParsedEvent>& parsed = staging.parsed[index];
    if (!parsed.has_value()) {
      continue;
    }
    auto normalized = parts_.normalizer.normalize(*parsed, context);
    if (!normalized.has_value()) {
      if (normalized.error().code == ErrorCode::out_of_scope) {
        counters.filtered.fetch_add(1, kRelaxed);
      } else if (normalized.error().code == ErrorCode::dropped_by_policy) {
        counters.dropped_by_policy.fetch_add(1, kRelaxed);
      } else {
        counters.normalize_failed.fetch_add(1, kRelaxed);
      }
      continue;
    }
    counters.normalized.fetch_add(1, kRelaxed);
    staging.normalized[index] = std::move(normalized).value();
  }
  lap(counters.normalize_ns);
  for (std::size_t index = 0; index < records.size(); ++index) {
    auto& event = staging.normalized[index];
    if (!event.has_value()) {
      continue;
    }
    // The producer is the only user of the sequencer while running; start() and stop() touch it
    // only when the producer is not running.
    const auto sequence = sequencer_.has_value() ? sequencer_->next()
                                                 : fail<std::uint64_t>(ErrorCode::invalid_state,
                                                                       "no stream sequencer");
    if (!sequence.has_value()) {
      counters.sequence_exhausted_drops.fetch_add(1, kRelaxed);
      event.reset();
      continue;
    }
    event->event.sequence = sequence.value();
    counters.sequenced.fetch_add(1, kRelaxed);
    last_sequence_.store(sequence.value(), kRelaxed);
  }
  lap(counters.sequence_ns);
  for (std::size_t index = 0; index < records.size(); ++index) {
    auto& event = staging.normalized[index];
    if (event.has_value()) {
      // The queue counts every outcome (stored, dropped, timed out, closed).
      static_cast<void>(queue_->push(std::move(*event)));
      event.reset();
    }
  }
  lap(counters.queue_push_ns);
  counters.producer_batches.fetch_add(1, kRelaxed);
  counters.producer_records.fetch_add(records.size(), kRelaxed);
}

void SensorPipeline::sequence_and_push(NormalizedEvent event) {
  auto& counters = *counters_;
  const auto sequence = sequencer_.has_value()
                            ? sequencer_->next()
                            : fail<std::uint64_t>(ErrorCode::invalid_state, "no stream sequencer");
  if (!sequence.has_value()) {
    counters.sequence_exhausted_drops.fetch_add(1, kRelaxed);
    return;
  }
  event.event.sequence = sequence.value();
  counters.sequenced.fetch_add(1, kRelaxed);
  last_sequence_.store(sequence.value(), kRelaxed);
  static_cast<void>(queue_->push(std::move(event)));
}

void SensorPipeline::emit_lifecycle(LifecycleDetail detail, const NormalizationContext& context) {
  NormalizedEvent event;
  event.event.source_kind = context.source_kind;
  event.event.collector_id = std::string(context.collector_id);
  event.event.boot_id = context.boot_id;
  event.event.stream_epoch = context.stream_epoch;
  event.event.monotonic_ns = parts_.clock.monotonic_ns();
  if (const auto utc = parts_.clock.utc_now()) {
    event.event.observed_time_utc = format_rfc3339_utc(*utc);
  }
  event.config_version = options_.config_version;
  event.detail = std::move(detail);
  counters_->lifecycle_generated.fetch_add(1, kRelaxed);
  sequence_and_push(std::move(event));
}

void SensorPipeline::emit_start(const NormalizationContext& context, LifecycleState& state) {
  state.hooks = parts_.source.capabilities().hooks;
  LifecycleDetail start;
  start.type = LifecycleType::sensor_start;
  start.build = options_.build;
  start.hooks = state.hooks;
  emit_lifecycle(std::move(start), context);
  LifecycleDetail loaded;
  loaded.type = LifecycleType::config_loaded;
  loaded.build = options_.build;
  emit_lifecycle(std::move(loaded), context);
}

// hook_status_change for every hook whose status changed and loss_marker for every stage whose
// cumulative loss grew since the previous heartbeat.
void SensorPipeline::emit_changes(const HealthSnapshot& snapshot,
                                  const NormalizationContext& context, LifecycleState& state) {
  for (const HookReport& hook : snapshot.hooks) {
    const auto previous =
        std::find_if(state.hooks.begin(), state.hooks.end(),
                     [&hook](const HookReport& known) { return known.name == hook.name; });
    const HookStatus before =
        previous == state.hooks.end() ? HookStatus::not_attempted : previous->status;
    if (previous != state.hooks.end() && before == hook.status) {
      continue;
    }
    if (previous == state.hooks.end() && hook.status == HookStatus::not_attempted) {
      continue;
    }
    LifecycleDetail change;
    change.type = LifecycleType::hook_status_change;
    change.hook_change = HookStatusChange{hook.name, before, hook.status};
    emit_lifecycle(std::move(change), context);
  }
  state.hooks = snapshot.hooks;
  for (std::size_t index = 0; index < kLossStageNames.size(); ++index) {
    const auto stage = static_cast<LossStage>(index);
    const std::uint64_t now = snapshot.loss.at(stage).value_or(0);
    const std::uint64_t before = state.loss.at(stage).value_or(0);
    if (now <= before) {
      continue;
    }
    LifecycleDetail marker;
    marker.type = LifecycleType::loss_marker;
    marker.loss_marker = LossMarker{stage, std::nullopt, std::nullopt, now - before,
                                    std::string(loss_reason(stage))};
    emit_lifecycle(std::move(marker), context);
  }
  state.loss = snapshot.loss;
}

void SensorPipeline::emit_heartbeat(LifecycleType type, const NormalizationContext& context,
                                    LifecycleState& state) {
  const HealthSnapshot snapshot = build_snapshot(HealthState::running);
  emit_changes(snapshot, context, state);
  LifecycleDetail beat;
  beat.type = type;
  beat.loss = snapshot.loss;
  beat.uptime_ns = snapshot.uptime_ns;
  emit_lifecycle(std::move(beat), context);
}

void SensorPipeline::consume() {
  std::vector<NormalizedEvent> batch(options_.sink_batch);
  bool sealed = false;
  auto next_health = std::chrono::steady_clock::now() + options_.health_interval;
  const auto wait = std::min(kConsumerWait, options_.health_interval);
  while (true) {
    const std::size_t count = queue_->pop_batch(batch, wait);
    if (count > 0) {
      auto& counters = *counters_;
      const std::span<const NormalizedEvent> events(batch.data(), count);
      const auto submit_started = std::chrono::steady_clock::now();
      const auto ack = parts_.sink.submit(events);
      counters.sink_submit_ns.fetch_add(elapsed_ns(submit_started), kRelaxed);
      counters.consumer_batches.fetch_add(1, kRelaxed);
      counters.consumer_events.fetch_add(count, kRelaxed);
      if (ack.has_value()) {
        const std::size_t accepted = std::min(ack.value().accepted, count);
        counters.sink_accepted.fetch_add(accepted, kRelaxed);
        counters.sink_rejected.fetch_add(count - accepted, kRelaxed);
      } else {
        counters.sink_failed_submissions.fetch_add(1, kRelaxed);
        counters.sink_rejected.fetch_add(count, kRelaxed);
      }
      // Counted last, so that wait_until_idle() sees every popped event as submitted only after
      // the sink returned. The update happens under mutex_, which wait_until_idle() holds while it
      // evaluates its predicate: without it, this notification could fall between that check and
      // the wait, and the waiter would sleep until its timeout (a lost wake-up).
      {
        const std::lock_guard lock(mutex_);
        counters.sink_submitted.fetch_add(count, std::memory_order_release);
      }
      idle_changed_.notify_all();
    }
    // Phase 1D: time-based sink work (a batch that reached its age limit), events or not.
    static_cast<void>(parts_.sink.poll(std::chrono::steady_clock::now() + wait));
    seal_if_requested(sealed);
    if (stop_consumer_.load()) {
      if (queue_->size() == 0) {
        break;
      }
      std::optional<std::chrono::steady_clock::time_point> deadline;
      {
        const std::lock_guard lock(mutex_);
        deadline = drain_deadline_;
      }
      if (deadline.has_value() && std::chrono::steady_clock::now() >= *deadline) {
        break;
      }
    }
    if (const auto now = std::chrono::steady_clock::now(); now >= next_health) {
      report(current_health_state());
      next_health = now + options_.health_interval;
    }
  }
}

void SensorPipeline::stop() noexcept {
  {
    const std::lock_guard lock(mutex_);
    if (run_state_ != RunState::running) {
      return;
    }
    health_state_ = HealthState::stopping;
  }
  report(HealthState::stopping);
  try {
    stop_producer_.store(true);
    parts_.source.stop();
    if (producer_.joinable()) {
      producer_.join();
    }
    {
      const std::lock_guard lock(mutex_);
      // DC-SEN-036: after a sealed stop the final records get a drain deadline of their own; a
      // producer whose drain timed out keeps its deadline, so stopping stays bounded by one.
      if (!stop_drain_timed_out_ || !drain_deadline_.has_value()) {
        drain_deadline_ = std::chrono::steady_clock::now() + options_.drain_deadline;
      }
    }
    queue_->close();
    if (consumer_.joinable()) {
      stop_consumer_.store(true);
      consumer_.join();
    }
    // Whatever is still queued missed the drain deadline: counted as cleared (undrained).
    static_cast<void>(queue_->clear());
    std::optional<std::chrono::steady_clock::time_point> deadline;
    StreamKey stream;
    std::optional<std::uint64_t> last_issued;
    {
      const std::lock_guard lock(mutex_);
      deadline = drain_deadline_;
      stream = stream_;
      last_issued = sequencer_.has_value() ? sequencer_->last() : std::nullopt;
    }
    // Phase 1D: the sink learns where the stream ended, so that a sink that accounts for every
    // number can cover the numbers after the last event it received. Its failure is its own to
    // report, as with poll().
    if (last_issued.has_value()) {
      static_cast<void>(parts_.sink.end_stream(stream, *last_issued));
    }
    const auto flushed = parts_.sink.flush(deadline.value_or(std::chrono::steady_clock::now()));
    if (!flushed.has_value()) {
      counters_->sink_failed_flushes.fetch_add(1, kRelaxed);
    }
    // Health 1.4 (D4): the delivery drains before the stopped record, which then describes the
    // run after the drain. Outside the mutex: the drain waits on the delivery's own threads.
    if (options_.stop_drain) {
      std::optional<DrainOutcome> outcome = options_.stop_drain();
      const std::lock_guard lock(mutex_);
      drain_outcome_ = outcome;
    }
  } catch (...) {
    // join() can only throw for an invalid thread state, which the checks above exclude; the
    // pipeline still ends in a defined state.
    const std::lock_guard lock(mutex_);
    failure_ = Error{ErrorCode::internal_error, "unexpected error while stopping"};
  }
  {
    const std::lock_guard lock(mutex_);
    run_state_ = RunState::stopped;
    health_state_ = HealthState::stopped;
    producer_done_ = true;
  }
  idle_changed_.notify_all();
  report(HealthState::stopped);
}

bool SensorPipeline::wait_until_idle(std::chrono::milliseconds timeout) {
  std::unique_lock lock(mutex_);
  return idle_changed_.wait_for(lock, timeout, [this] {
    if (run_state_ != RunState::running) {
      return true;
    }
    if (!producer_done_) {
      return false;
    }
    const auto queue = since(queue_->counters(), queue_baseline_);
    return queue.depth == 0 &&
           counters_->sink_submitted.load(std::memory_order_acquire) == queue.popped;
  });
}

HealthState SensorPipeline::current_health_state() const {
  const std::lock_guard lock(mutex_);
  return health_state_;
}

HealthSnapshot SensorPipeline::snapshot() const { return build_snapshot(current_health_state()); }

HealthSnapshot SensorPipeline::build_snapshot(HealthState state) const {
  HealthSnapshot snapshot;
  bool attach_attempted = true;
  DeliveryLoss delivery_baseline;
  {
    const std::lock_guard lock(mutex_);
    attach_attempted = attach_attempted_;
    delivery_baseline = delivery_baseline_;
    snapshot.collector_id =
        stream_.collector_id.empty() ? options_.collector_id : stream_.collector_id;
    snapshot.boot_id = stream_.boot_id;
    snapshot.stream_epoch = stream_.stream_epoch;
    snapshot.previous_epoch_last_sequence = previous_epoch_last_sequence_;
    snapshot.error = failure_;
    const std::uint64_t now = parts_.clock.monotonic_ns();
    snapshot.uptime_ns = now >= run_started_monotonic_ns_ ? now - run_started_monotonic_ns_ : 0;
    const auto& counters = *counters_;
    StageCounters& stages = snapshot.counters;
    stages.parser.accepted = counters.parser_accepted.load(kRelaxed);
    stages.parser.rejected = counters.parser_rejected.load(kRelaxed);
    for (std::size_t index = 0; index < stages.parser.rejected_by_code.size(); ++index) {
      stages.parser.rejected_by_code[index] = counters.rejected_by_code[index].load(kRelaxed);
    }
    stages.normalizer.normalized = counters.normalized.load(kRelaxed);
    stages.normalizer.filtered = counters.filtered.load(kRelaxed);
    stages.normalizer.failed = counters.normalize_failed.load(kRelaxed);
    stages.normalizer.dropped_by_policy = counters.dropped_by_policy.load(kRelaxed);
    stages.sequenced = counters.sequenced.load(kRelaxed);
    stages.sequence_exhausted_drops = counters.sequence_exhausted_drops.load(kRelaxed);
    stages.sink.submitted = counters.sink_submitted.load(kRelaxed);
    stages.sink.accepted = counters.sink_accepted.load(kRelaxed);
    stages.sink.rejected = counters.sink_rejected.load(kRelaxed);
    stages.sink.failed_submissions = counters.sink_failed_submissions.load(kRelaxed);
    stages.sink.failed_flushes = counters.sink_failed_flushes.load(kRelaxed);
    stages.source_poll_errors = counters.source_poll_errors.load(kRelaxed);
    stages.lifecycle_generated = counters.lifecycle_generated.load(kRelaxed);
    PipelineProfile profile;
    profile.producer_batches = counters.producer_batches.load(kRelaxed);
    profile.producer_records = counters.producer_records.load(kRelaxed);
    profile.poll_wait_ns = counters.poll_wait_ns.load(kRelaxed);
    profile.parse_ns = counters.parse_ns.load(kRelaxed);
    profile.normalize_ns = counters.normalize_ns.load(kRelaxed);
    profile.sequence_ns = counters.sequence_ns.load(kRelaxed);
    profile.queue_push_ns = counters.queue_push_ns.load(kRelaxed);
    profile.consumer_batches = counters.consumer_batches.load(kRelaxed);
    profile.consumer_events = counters.consumer_events.load(kRelaxed);
    profile.sink_submit_ns = counters.sink_submit_ns.load(kRelaxed);
    snapshot.profile = profile;
    stages.queue = since(queue_->counters(), queue_baseline_);
    stages.source = since(parts_.source.counters(), source_baseline_);
  }
  const std::uint64_t last = last_sequence_.load(kRelaxed);
  if (last != 0) {
    snapshot.last_sequence = last;
  }
  snapshot.source_kind = parts_.source.kind();
  snapshot.config_version = options_.config_version;
  snapshot.hooks = parts_.source.capabilities().hooks;
  snapshot.kernel_counters = parts_.source.kernel_counters();
  snapshot.kernel_groups = parts_.source.kernel_group_counters();
  snapshot.coverage = parts_.source.coverage();
  snapshot.attach_attempted = attach_attempted;
  snapshot.build = options_.build;
  snapshot.loss = loss_by_stage(snapshot);
  {
    const std::lock_guard lock(mutex_);
    if (stop_drain_timed_out_) {
      snapshot.extended_degraded_reasons.emplace_back(kStopDrainTimeoutReason);
    }
  }
  if (parts_.delivery != nullptr) {
    snapshot.spool = parts_.delivery->spool_usage();
    snapshot.delivery = parts_.delivery->delivery_metrics();
    if (snapshot.delivery.has_value()) {
      // Only the stopped record carries the drain outcome; a provider's value is never trusted.
      snapshot.delivery->drain_outcome.reset();
      if (state == HealthState::stopped) {
        const std::lock_guard lock(mutex_);
        snapshot.delivery->drain_outcome = drain_outcome_;
      }
    }
    // The provider counts since it was created; health counts since this run started.
    snapshot.loss.spool = increase_since(parts_.delivery->spool_loss(), delivery_baseline.spool);
    snapshot.loss.transport =
        increase_since(parts_.delivery->transport_loss(), delivery_baseline.transport);
    for (auto& reason : parts_.delivery->degraded_reasons()) {
      // Only well-formed names, each once, so that the record stays valid whatever the provider
      // returns.
      if (is_reason_name(reason) && std::find(snapshot.extended_degraded_reasons.begin(),
                                              snapshot.extended_degraded_reasons.end(),
                                              reason) == snapshot.extended_degraded_reasons.end()) {
        snapshot.extended_degraded_reasons.push_back(std::move(reason));
      }
    }
  }
  snapshot.degraded_reasons =
      degraded_reasons(snapshot.counters, snapshot.hooks, snapshot.attach_attempted);
  snapshot.state = state_of(state, snapshot);
  return snapshot;
}

void SensorPipeline::report(HealthState state) noexcept {
  try {
    parts_.reporter.report(build_snapshot(state));
  } catch (...) {
    // Building a snapshot allocates; if that fails, the report is lost but the pipeline goes on.
    lost_reports_.fetch_add(1, kRelaxed);
  }
}

}  // namespace agentforge::sensor
