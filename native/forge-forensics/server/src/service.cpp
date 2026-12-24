#include "service.hpp"

#include <algorithm>
#include <string>
#include <system_error>
#include <utility>

#include "agentforge/transport/protocol_v1.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using sensor::transport::Connection;
using sensor::transport::ConnectionErrorCode;
using std::chrono::milliseconds;
using transport::ProtocolErrorCode;

constexpr milliseconds kLongestRefusalWrite{1000};

/// One peer failed. The listener stays usable.
[[nodiscard]] bool is_about_one_peer(ConnectionErrorCode code) noexcept {
  switch (code) {
    case ConnectionErrorCode::tls:
    case ConnectionErrorCode::identity:
    case ConnectionErrorCode::closed:
    case ConnectionErrorCode::network:
    case ConnectionErrorCode::timed_out:
      return true;
    case ConnectionErrorCode::shut_down:
    case ConnectionErrorCode::configuration:
    case ConnectionErrorCode::internal:
      break;
  }
  return false;
}

}  // namespace

VaultResult<std::unique_ptr<Service>> Service::create(std::unique_ptr<Ingestor> ingestor,
                                                      const ServiceSettings& settings,
                                                      ServiceLog& log) {
  using Created = VaultResult<std::unique_ptr<Service>>;
  const auto refuse = [](std::string_view what) {
    return vault_fail<std::unique_ptr<Service>>(VaultErrorCode::config_invalid, std::string(what));
  };
  const auto& config = ingestor->vault().config();
  auto usable = settings;
  usable.session.accepts_unsigned = config.accept_unsigned;
  usable.session.batches_waiting =
      std::max<std::size_t>(1, config.writer_queue_batches / config.max_sessions);
  if (auto valid = validate(usable.session); !valid) {
    return Created::failure(valid.error());
  }
  if (usable.accept_wait.count() <= 0 || usable.upkeep_interval.count() <= 0) {
    return refuse("a service interval");
  }
  if (!config.accept_unsigned && usable.session.answers == AnswerRules::published) {
    return refuse("the vault takes signed batches only, and transport 1.0 carries no signature");
  }
  // Draws from OpenSSL's generator before any other thread exists: its first use fills shared
  // tables. A generator that does not work is noticed here and not at the first HELLO.
  if (!transport::RandomId::generate()) {
    return vault_fail<std::unique_ptr<Service>>(VaultErrorCode::internal_error,
                                                "the random number generator");
  }
  // One writer thread for every tenant: it must not wait long for the lock of one of them.
  ingestor->store_for_many_tenants();
  return Created::success(
      std::unique_ptr<Service>(new Service(std::move(ingestor), usable, config.max_sessions, log)));
}

Service::Service(std::unique_ptr<Ingestor> ingestor, const ServiceSettings& settings,
                 std::size_t max_sessions, ServiceLog& log)
    : settings_(settings),
      max_sessions_(max_sessions),
      log_(&log),
      writer_(std::move(ingestor), log, settings.upkeep_interval) {}

Service::~Service() {
  stop();
  reap(true);
}

VaultResult<void> Service::run(sensor::transport::Listener& listener) {
  try {
    writer_.start();
  } catch (const std::system_error&) {
    return vault_fail<void>(VaultErrorCode::internal_error, "no thread for the vault's writer");
  }
  auto outcome = accept_until_stopped(listener);
  stop();
  reap(true);
  writer_.stop();
  return outcome;
}

VaultResult<void> Service::accept_until_stopped(sensor::transport::Listener& listener) {
  while (!stopping_.load()) {
    reap(false);
    auto accepted = listener.accept(settings_.accept_wait);
    if (!accepted) {
      const auto code = accepted.error().code;
      if (code == ConnectionErrorCode::shut_down) {
        break;
      }
      if (!is_about_one_peer(code)) {
        return vault_fail<void>(VaultErrorCode::io_error, "the listener failed");
      }
      status_.count("connections_failed");
      if (code != ConnectionErrorCode::tls && code != ConnectionErrorCode::identity) {
        // It may be the socket and not the peer. A pause keeps this loop from spinning.
        std::this_thread::sleep_for(settings_.accept_wait);
      }
    } else if (accepted.value() != nullptr) {
      status_.count("connections_accepted");
      if (active_.load() >= max_sessions_) {
        refuse_busy(*accepted.value());
      } else {
        start_session(std::move(accepted).value());
      }
    }
  }
  return VaultResult<void>::success();
}

void Service::start_session(std::unique_ptr<Connection> connection) {
  auto worker = std::make_unique<Worker>();
  worker->connection = std::move(connection);
  active_.fetch_add(1);
  try {
    worker->thread = std::thread([this, &running = *worker] { serve(running); });
  } catch (const std::system_error&) {
    active_.fetch_sub(1);
    refuse_busy(*worker->connection);
    return;
  }
  workers_.push_back(std::move(worker));
}

void Service::serve(Worker& worker) {
  Session session(*worker.connection, writer_, settings_.session, status_, stopping_);
  const auto end = session.run();
  status_.count_end(end);
  const auto error = session.error_sent();
  log_->write("session_ended",
              JsonValue::object({
                  {"collector_id", worker.connection->peer_identity()},
                  {"end", to_string(end)},
                  {"error", error.has_value() ? JsonValue(transport::to_string(*error))
                                              : JsonValue(nullptr)},
              }));
  active_.fetch_sub(1);
  worker.done.store(true);
}

void Service::refuse_busy(Connection& connection) {
  const auto timeout = std::min(settings_.session.write_timeout, kLongestRefusalWrite);
  if (write_message(connection,
                    transport::ErrorV1{ProtocolErrorCode::server_busy,
                                       "the vault serves no more sessions now"},
                    timeout)) {
    discard_input(connection, settings_.session.error_linger);
  }
  connection.close();
  status_.count("connections_refused_busy");
}

void Service::reap(bool all) {
  std::erase_if(workers_, [all](const std::unique_ptr<Worker>& worker) {
    if (!all && !worker->done.load()) {
      return false;
    }
    if (worker->thread.joinable()) {
      worker->thread.join();
    }
    return true;
  });
}

}  // namespace agentforge::forensics
