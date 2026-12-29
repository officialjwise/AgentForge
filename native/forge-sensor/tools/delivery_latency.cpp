#include "delivery_latency.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <variant>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/lifecycle.hpp"
#include "agentforge/sensor/spool/spool.hpp"

namespace agentforge::sensor::lab {
namespace {

std::string_view answer_name(const std::optional<spool::AckOutcome>& answer) {
  if (!answer.has_value()) {
    return "failed";
  }
  switch (*answer) {
    case spool::AckOutcome::applied:
      return "applied";
    case spool::AckOutcome::already_settled:
      return "already_settled";
    case spool::AckOutcome::unknown_record:
      return "unknown_record";
  }
  return "unknown";
}

// The lifecycle records with a number in the sample's range, by binary search.
std::uint32_t lifecycle_in(const sender::DeliverySample& sample,
                           std::span<const LifecycleNumber> lifecycle) {
  const auto before = [](const LifecycleNumber& left, const LifecycleNumber& right) {
    return left.stream_epoch != right.stream_epoch ? left.stream_epoch < right.stream_epoch
                                                   : left.sequence < right.sequence;
  };
  const auto first =
      std::lower_bound(lifecycle.begin(), lifecycle.end(),
                       LifecycleNumber{sample.stream_epoch, sample.first_sequence}, before);
  const auto last = std::upper_bound(
      first, lifecycle.end(), LifecycleNumber{sample.stream_epoch, sample.last_sequence}, before);
  return static_cast<std::uint32_t>(last - first);
}

}  // namespace

LifecycleNotingSink::LifecycleNotingSink(EventSink& inner) : inner_(inner) {
  numbers_.reserve(kMaxNumbers);
}

Result<SinkAck> LifecycleNotingSink::submit(std::span<const NormalizedEvent> events) {
  for (const NormalizedEvent& event : events) {
    if (!std::holds_alternative<LifecycleDetail>(event.detail)) {
      continue;
    }
    if (numbers_.size() < kMaxNumbers) {
      numbers_.push_back(LifecycleNumber{event.event.stream_epoch, event.event.sequence});
    } else {
      ++not_kept_;
    }
  }
  return inner_.submit(events);
}

std::string delivery_latency_lines(const sender::DeliverySamples& samples,
                                   std::span<const LifecycleNumber> lifecycle) {
  std::string lines;
  for (const sender::DeliverySample& sample : samples.samples) {
    const std::uint32_t records = sample.loss_marker ? 0 : lifecycle_in(sample, lifecycle);
    const std::uint32_t events = sample.loss_marker ? 0 : sample.event_count;
    const nlohmann::ordered_json line{{"schema", kDeliveryLatencySchema},
                                      {"schema_version", "1.0"},
                                      {"batch_id", sample.id.hex()},
                                      {"stream_epoch", to_decimal(sample.stream_epoch)},
                                      {"first_sequence", to_decimal(sample.first_sequence)},
                                      {"last_sequence", to_decimal(sample.last_sequence)},
                                      {"data_events", events - std::min(events, records)},
                                      {"lifecycle_records", records},
                                      {"loss_marker", sample.loss_marker},
                                      {"events_lost", sample.loss_marker ? sample.event_count : 0},
                                      {"duplicate", sample.duplicate},
                                      {"current_boot", sample.current_boot},
                                      {"created_monotonic_ns", to_decimal(sample.created_ns)},
                                      {"send_start_monotonic_ns", to_decimal(sample.send_start_ns)},
                                      {"sent_monotonic_ns", to_decimal(sample.sent_ns)},
                                      {"acked_monotonic_ns", to_decimal(sample.acked_ns)},
                                      {"spool_answer", answer_name(sample.spool_answer)}};
    lines += line.dump();
    lines += '\n';
  }
  return lines;
}

}  // namespace agentforge::sensor::lab
