#include "agentforge/sensor/signing/signed_file_sink.hpp"

#include <algorithm>
#include <string_view>
#include <variant>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/sensor/normalized_event.hpp"

namespace agentforge::sensor::signing {
namespace {

constexpr std::size_t kMostEvents = 100'000;
constexpr std::size_t kNonceDigits = 32;
constexpr std::size_t kNumberDigits = 20;
constexpr std::string_view kExtension = ".jsonl";
constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;

[[nodiscard]] std::string_view event_type_of(const NormalizedEvent& event) {
  struct Name {
    std::string_view operator()(const std::monostate& /*detail*/) const { return "sensor.process"; }
    std::string_view operator()(const FileDetail& /*detail*/) const { return "sensor.file"; }
    std::string_view operator()(const NetworkDetail& /*detail*/) const { return "sensor.network"; }
    std::string_view operator()(const LifecycleDetail& /*detail*/) const {
      return "sensor.lifecycle";
    }
  };
  return std::visit(Name{}, event.detail);
}

/// With leading zeros, so that the names sort as the numbers do.
[[nodiscard]] std::string padded(std::uint64_t number) {
  const auto digits = evidence::to_decimal(number);
  return std::string(kNumberDigits - digits.size(), '0') + digits;
}

[[nodiscard]] bool is_nonce(std::string_view text) {
  return text.size() == kNonceDigits && std::ranges::all_of(text, [](char c) {
           return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
         });
}

}  // namespace

Result<std::unique_ptr<SignedFileSink>> SignedFileSink::create(SignedFileSinkOptions options,
                                                               BatchSigner& signer,
                                                               spool::SpoolFileSystem& files,
                                                               const Clock& clock) {
  using Created = Result<std::unique_ptr<SignedFileSink>>;
  if (options.directory.empty() || !is_nonce(options.stream_nonce) || options.max_events == 0 ||
      options.max_events > kMostEvents || options.max_delay < std::chrono::milliseconds{1} ||
      options.max_bytes == 0) {
    return fail<std::unique_ptr<SignedFileSink>>(ErrorCode::invalid_argument,
                                                 "signed output: an option is out of range");
  }
  if (auto made = files.create_private_directory(options.directory); !made) {
    return Created::failure(std::move(made).error());
  }
  return Created::success(std::unique_ptr<SignedFileSink>(
      new SignedFileSink(std::move(options), signer, files, clock)));
}

Result<SinkAck> SignedFileSink::submit(std::span<const NormalizedEvent> events) {
  std::size_t accepted = 0;
  // While a signed batch waits, taking more events would mean to keep them where nothing bounds
  // them. The pipeline counts what is not taken as loss, which is what it is.
  while (accepted < events.size() && write_waiting() && add(events[accepted])) {
    ++accepted;
  }
  if (accepted < events.size()) {
    const std::lock_guard lock(counters_mutex_);
    counters_.events_refused += events.size() - accepted;
    counters_.degraded = true;
  }
  return Result<SinkAck>::success({.accepted = accepted});
}

bool SignedFileSink::add(const NormalizedEvent& normalized) {
  const auto& event = normalized.event;
  if (epoch_ != event.stream_epoch) {
    sign_open_batch();
    if (!write_waiting() || !signer_->begin({.boot_id = event.boot_id.to_string(),
                                             .stream_epoch = event.stream_epoch,
                                             .stream_nonce = options_.stream_nonce})) {
      return false;
    }
    epoch_ = event.stream_epoch;
  }
  auto value = evidence::parse_json(to_json_line(normalized));
  if (!value) {
    return false;
  }
  if (open_.empty()) {
    opened_ns_ = clock_->monotonic_ns();
  }
  open_.push_back({.sequence = event.sequence,
                   .event_type = std::string(event_type_of(normalized)),
                   .event = std::move(value).value()});
  if (open_.size() >= options_.max_events) {
    sign_open_batch();
    // What waits now is tried again before the next event is taken.
    static_cast<void>(write_waiting());
  }
  return true;
}

void SignedFileSink::sign_open_batch() {
  if (open_.empty()) {
    return;
  }
  auto batch = signer_->sign(open_);
  const auto count = open_.size();
  open_.clear();
  const std::lock_guard lock(counters_mutex_);
  if (!batch) {
    ++counters_.signing_failures;
    counters_.events_failed += count;
    counters_.degraded = true;
    return;
  }
  counters_.events_signed += count;
  unwritten_ = std::move(batch).value();
}

bool SignedFileSink::write_waiting() {
  if (!unwritten_.has_value()) {
    return true;
  }
  const auto written = write_file(*unwritten_);
  const std::lock_guard lock(counters_mutex_);
  if (!written) {
    ++counters_.write_failures;
    counters_.degraded = true;
    return false;
  }
  ++counters_.batches_written;
  counters_.degraded = false;
  unwritten_.reset();
  return true;
}

Result<std::uint64_t> SignedFileSink::bytes_waiting() const {
  using Counted = Result<std::uint64_t>;
  const auto names = files_->list(options_.directory);
  if (!names) {
    return Counted::failure(names.error());
  }
  std::uint64_t bytes = 0;
  for (const auto& name : names.value()) {
    const auto status = files_->status(options_.directory + "/" + name);
    if (!status) {
      return Counted::failure(status.error());
    }
    bytes += status.value().size;
  }
  return Counted::success(bytes);
}

Result<void> SignedFileSink::write_file(const SignedBatch& batch) {
  const auto path = options_.directory + "/batch-" + padded(batch.stream_epoch) + "-" +
                    padded(batch.first_sequence) + std::string(kExtension);
  const auto temporary = path + ".tmp";
  const auto waiting = bytes_waiting();
  if (!waiting) {
    return Result<void>::failure(waiting.error());
  }
  if (waiting.value() + batch.document.size() > options_.max_bytes) {
    return fail<void>(ErrorCode::capacity_exceeded, "signed output: the directory is full");
  }
  auto file = files_->create_file(temporary, spool::CreateMode::truncate);
  if (!file) {
    return Result<void>::failure(file.error());
  }
  if (auto written = file.value()->append(evidence::as_bytes(batch.document)); !written) {
    return written;
  }
  if (auto synced = file.value()->sync(); !synced) {
    return synced;
  }
  if (auto closed = file.value()->close(); !closed) {
    return closed;
  }
  if (auto renamed = files_->rename(temporary, path); !renamed) {
    return renamed;
  }
  return files_->sync_directory(options_.directory);
}

Result<void> SignedFileSink::poll(Deadline deadline) {
  const auto limit =
      static_cast<std::uint64_t>(options_.max_delay.count()) * kNanosecondsPerMillisecond;
  const auto now = clock_->monotonic_ns();
  if (!open_.empty() && now >= opened_ns_ && now - opened_ns_ >= limit) {
    return flush(deadline);
  }
  return write_waiting() ? Result<void>::success()
                         : fail<void>(ErrorCode::io_error, "signed output: a batch still waits");
}

Result<void> SignedFileSink::flush(Deadline /*deadline*/) {
  // The one that waits first: files are written in the order of their numbers.
  if (write_waiting()) {
    sign_open_batch();
  }
  return write_waiting() ? Result<void>::success()
                         : fail<void>(ErrorCode::io_error, "signed output: a batch still waits");
}

SigningCounters SignedFileSink::counters() const {
  const std::lock_guard lock(counters_mutex_);
  return counters_;
}

}  // namespace agentforge::sensor::signing
