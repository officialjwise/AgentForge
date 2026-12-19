#include "agentforge/sensor/receiver/receiver.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <system_error>
#include <thread>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "connection_io.hpp"

namespace agentforge::sensor::receiver {
namespace {

using Json = nlohmann::ordered_json;
using transport::ConnectionErrorCode;
using transport::ProtocolErrorCode;

constexpr std::chrono::milliseconds kMaxAcceptWait{std::chrono::hours(1)};
constexpr std::chrono::milliseconds kMaxRefusalWrite{1000};

Result<void> validate(const ReceiverOptions& options) {
  const auto bad = [](std::string message) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, std::move(message)});
  };
  if (options.max_sessions < 1 || options.max_sessions > kMaxSessionsLimit) {
    return bad("max_sessions must be 1 to 64");
  }
  if (options.accept_wait.count() < 1 || options.accept_wait > kMaxAcceptWait) {
    return bad("accept_wait must be 1 ms to 1 hour");
  }
  if (options.session_record_limit > kMaxSessionRecords) {
    return bad("session_record_limit must be at most 1024");
  }
  if (options.hooks.reject_reason.has_value() && options.hooks.reject_count == 0) {
    return bad("reject_count must be at least 1");
  }
  return validate(options.session);
}

template <typename Names, typename Read>
Json counters_by_name(const Names& names, const Read& read) {
  Json object = Json::object();
  for (std::size_t index = 0; index < names.size(); ++index) {
    object[std::string(names[index])] = read(index);
  }
  return object;
}

Json recovery_json(const StoreRecovery& recovery) {
  Json object = Json::object();
  object["collectors"] = recovery.collectors;
  object["segments"] = recovery.segments;
  object["entries"] = recovery.entries;
  object["bytes"] = recovery.bytes;
  object["torn_entries_truncated"] = recovery.torn_entries_truncated;
  object["empty_segments_removed"] = recovery.empty_segments_removed;
  object["temporary_files_removed"] = recovery.temporary_files_removed;
  object["duplicate_entries"] = recovery.duplicate_entries;
  object["replay_rejected_entries"] = recovery.replay_rejected_entries;
  return object;
}

Json stats_json(const StoreStats& stats) {
  Json object = Json::object();
  object["batches_stored"] = stats.batches_stored;
  object["bytes_written"] = stats.bytes_written;
  object["segments_created"] = stats.segments_created;
  object["storage_failures"] = stats.storage_failures;
  object["capacity_rejections"] = stats.capacity_rejections;
  return object;
}

Json sessions_json(const ReceiverCounters& counters, std::size_t active) {
  Json object = Json::object();
  object["connections_accepted"] = counters.connections_accepted.load();
  object["accept_failures"] = counters.accept_failures.load();
  object["refused_busy"] = counters.sessions_refused_busy.load();
  object["started"] = counters.sessions_started.load();
  object["established"] = counters.sessions_established.load();
  object["epoch_reused"] = counters.sessions_epoch_reused.load();
  object["active"] = active;
  object["hello_timeouts"] = counters.hello_timeouts.load();
  object["connection_failures"] = counters.connection_failures.load();
  object["ended"] = counters_by_name(kSessionEndReasonNames, [&counters](std::size_t index) {
    return counters.sessions_ended.at(index).load();
  });
  return object;
}

Json session_record_json(const SessionRecord& record) {
  const SessionEnd& end = record.end;
  const auto& stream = end.stream;
  Json object = Json::object();
  object["index"] = record.index;
  object["session_id"] = end.session_id.has_value() ? Json(end.session_id->to_hex()) : Json();
  object["collector_id"] = stream.has_value() ? Json(stream->collector_id) : Json();
  object["boot_id"] = stream.has_value() ? Json(stream->boot_id.to_string()) : Json();
  object["stream_epoch"] = stream.has_value() ? Json(to_decimal(stream->stream_epoch)) : Json();
  object["stream_nonce"] = stream.has_value() ? Json(stream->stream_nonce.to_hex()) : Json();
  object["hello_ack_sent"] = end.hello_ack_sent;
  object["end_reason"] = std::string(to_string(end.reason));
  object["error"] =
      end.error.has_value() ? Json(std::string(transport::to_string(*end.error))) : Json();
  Json batches = Json::object();
  batches["accepted"] = end.batches_accepted;
  batches["duplicate"] = end.batches_duplicate;
  batches["rejected"] = end.batches_rejected;
  object["batches"] = std::move(batches);
  return object;
}

Json batches_json(const ReceiverCounters& counters) {
  Json object = Json::object();
  object["accepted"] = counters.batches_accepted.load();
  object["duplicate"] = counters.batches_duplicate.load();
  object["rejected"] = counters_by_name(transport::kAckReasonNames, [&counters](std::size_t index) {
    return counters.batches_rejected.at(index).load();
  });
  object["bytes_stored"] = counters.bytes_stored.load();
  return object;
}

}  // namespace

struct Receiver::Worker {
  std::unique_ptr<transport::Connection> connection;
  std::thread thread;
  std::atomic<bool> done{false};
};

Result<std::unique_ptr<Receiver>> Receiver::create(ReceiverOptions options, Enrollment enrollment,
                                                   spool::SpoolFileSystem& file_system,
                                                   const Clock& clock) {
  using Created = Result<std::unique_ptr<Receiver>>;
  if (auto valid = validate(options); !valid) {
    return Created::failure(std::move(valid).error());
  }
  // Draw from OpenSSL's generator once, before any session thread exists. Its first use registers
  // algorithm names in a shared table; sessions that make that first use at the same moment were
  // reported by ThreadSanitizer, which cannot see OpenSSL's own synchronization. A generator that
  // does not work also fails the start here rather than every HELLO.
  if (auto warm = transport::RandomId::generate(); !warm) {
    return Created::failure(
        Error{ErrorCode::start_failed, "the random number generator is unavailable"});
  }
  auto store = BatchStore::open(options.store, file_system);
  if (!store) {
    return Created::failure(std::move(store).error());
  }
  return Created::success(std::make_unique<Receiver>(ConstructionKey{}, std::move(options),
                                                     std::move(enrollment),
                                                     std::move(store).value(), file_system, clock));
}

Receiver::Receiver(ConstructionKey /*key*/, ReceiverOptions options, Enrollment enrollment,
                   std::unique_ptr<BatchStore> store, spool::SpoolFileSystem& file_system,
                   const Clock& clock)
    : options_(std::move(options)),
      enrollment_(std::move(enrollment)),
      store_(std::move(store)),
      context_(std::make_unique<SessionContext>(enrollment_, *store_, clock, file_system,
                                                options_.session, options_.hooks)) {}

Receiver::~Receiver() {
  context_->request_stop();
  reap(true);
}

Result<void> Receiver::run(transport::Listener& listener) {
  if (ran_.exchange(true)) {
    return Result<void>::failure(Error{ErrorCode::invalid_state, "run() was already called"});
  }
  Result<void> outcome = Result<void>::success();
  while (!context_->stop_requested() && !context_->abort_requested()) {
    reap(false);
    auto accepted = listener.accept(options_.accept_wait);
    if (!accepted) {
      if (!serve_after_failed_accept(accepted.error(), outcome)) {
        break;
      }
      continue;
    }
    if (accepted.value() == nullptr) {
      continue;
    }
    context_->counters().connections_accepted.fetch_add(1);
    if (active_.load() >= options_.max_sessions) {
      refuse_busy(*accepted.value());
      continue;
    }
    start_session(std::move(accepted).value());
  }
  // After a listener failure or a closed listener, the open sessions end in an orderly way too.
  if (!context_->abort_requested()) {
    context_->request_stop();
  }
  reap(true);
  if (!context_->crash_point_reached()) {
    if (auto written = store_->write_stream_state(); !written && outcome) {
      outcome = std::move(written);
    }
  }
  store_->close();
  return outcome;
}

bool Receiver::serve_after_failed_accept(const transport::ConnectionError& error,
                                         Result<void>& outcome) {
  switch (error.code) {
    case ConnectionErrorCode::shut_down:
      return false;  // the listener was closed: serve no more
    case ConnectionErrorCode::tls:
    case ConnectionErrorCode::identity:
      // One peer failed its handshake or identity check; the listener stays usable.
      context_->counters().accept_failures.fetch_add(1);
      return true;
    case ConnectionErrorCode::closed:
    case ConnectionErrorCode::network:
    case ConnectionErrorCode::timed_out:
      // A peer that went away or stalled during its handshake, or a transient socket failure: the
      // same, and a pause keeps a persistent failure from spinning. A peer must not be able to end
      // the run by closing its connection early.
      context_->counters().accept_failures.fetch_add(1);
      context_->wait(options_.accept_wait);
      return true;
    case ConnectionErrorCode::configuration:
    case ConnectionErrorCode::internal:
      break;
  }
  outcome =
      Result<void>::failure(Error{ErrorCode::io_error, "the listener failed: " + error.message});
  return false;
}

void Receiver::stop() { context_->request_stop(); }

bool Receiver::crash_point_reached() const noexcept { return context_->crash_point_reached(); }

const ReceiverCounters& Receiver::counters() const noexcept { return context_->counters(); }

std::size_t Receiver::active_sessions() const noexcept { return active_.load(); }

const StoreRecovery& Receiver::recovery() const noexcept { return store_->recovery(); }

BatchStore& Receiver::store() noexcept { return *store_; }

void Receiver::refuse_busy(transport::Connection& connection) {
  const auto timeout = std::min(options_.session.write_timeout, kMaxRefusalWrite);
  if (detail::write_message(
          connection,
          transport::ErrorV1{ProtocolErrorCode::server_busy,
                             "the receiver serves its maximum number of sessions"},
          timeout)) {
    context_->counters().count_sent(ProtocolErrorCode::server_busy);
    detail::discard_input(connection, options_.session.error_linger);
  }
  context_->counters().sessions_refused_busy.fetch_add(1);
  connection.close();
}

void Receiver::start_session(std::unique_ptr<transport::Connection> connection) {
  auto worker = std::make_unique<Worker>();
  worker->connection = std::move(connection);
  Worker& running = *worker;
  const std::uint64_t index = next_index_ + 1;
  active_.fetch_add(1);
  try {
    worker->thread = std::thread([this, &running, index] {
      Session session(*running.connection, *context_);
      const SessionEnd end = session.run();
      record_session(index, end);
      active_.fetch_sub(1);
      running.done.store(true);
    });
  } catch (const std::system_error&) {
    // No thread for this session: refuse it as a busy receiver would.
    active_.fetch_sub(1);
    refuse_busy(*worker->connection);
    return;
  }
  next_index_ = index;
  workers_.push_back(std::move(worker));
}

void Receiver::record_session(std::uint64_t index, const SessionEnd& end) {
  // Recorded before the session counts as inactive, so that a summary taken once no session is
  // active lists every ended session. The first session_record_limit sessions in start order are
  // listed, whatever order they end in; the indices are unique, so the list never exceeds it.
  const std::lock_guard lock(records_mutex_);
  if (index <= options_.session_record_limit) {
    records_.push_back(SessionRecord{index, end});
  } else {
    ++records_overflow_;
  }
}

std::vector<SessionRecord> Receiver::session_records() const {
  std::vector<SessionRecord> records;
  {
    const std::lock_guard lock(records_mutex_);
    records = records_;
  }
  std::sort(records.begin(), records.end(),
            [](const SessionRecord& left, const SessionRecord& right) {
              return left.index < right.index;
            });
  return records;
}

std::uint64_t Receiver::session_records_overflow() const {
  const std::lock_guard lock(records_mutex_);
  return records_overflow_;
}

void Receiver::reap(bool wait_for_all) {
  std::erase_if(workers_, [wait_for_all](const std::unique_ptr<Worker>& worker) {
    if (!wait_for_all && !worker->done.load()) {
      return false;
    }
    if (worker->thread.joinable()) {
      worker->thread.join();
    }
    return true;
  });
}

std::string Receiver::summary_json() const {
  try {
    const ReceiverCounters& counters = context_->counters();
    Json summary = Json::object();
    summary["format"] = kSummaryFormat;
    summary["version"] = kSummaryVersion;
    summary["crash_point_reached"] = crash_point_reached();
    summary["sessions"] = sessions_json(counters, active_sessions());
    summary["batches"] = batches_json(counters);
    Json heartbeats = Json::object();
    heartbeats["sent"] = counters.heartbeats_sent.load();
    heartbeats["received"] = counters.heartbeats_received.load();
    heartbeats["timeouts"] = counters.heartbeat_timeouts.load();
    summary["heartbeats"] = std::move(heartbeats);
    summary["errors_sent"] = counters_by_name(
        transport::kProtocolErrorCodeNames,
        [&counters](std::size_t index) { return counters.errors_sent.at(index).load(); });
    summary["errors_received"] = counters_by_name(
        transport::kProtocolErrorCodeNames,
        [&counters](std::size_t index) { return counters.errors_received.at(index).load(); });
    Json store = Json::object();
    store["recovery"] = recovery_json(store_->recovery());
    store["run"] = stats_json(store_->stats());
    summary["store"] = std::move(store);
    Json state = Json::parse(store_->stream_state_json(), nullptr, false);
    summary["stream_state"] = state.is_discarded() ? Json() : std::move(state);
    Json records = Json::object();
    records["limit"] = options_.session_record_limit;
    Json listed = Json::array();
    for (const SessionRecord& record : session_records()) {
      listed.push_back(session_record_json(record));
    }
    records["listed"] = std::move(listed);
    records["overflow"] = session_records_overflow();
    summary["session_records"] = std::move(records);
    return summary.dump();
  } catch (const std::exception&) {
    return R"({"format":"agentforge.sensor.receiver_summary","version":2,"error":"the summary could not be built"})";
  }
}

}  // namespace agentforge::sensor::receiver
