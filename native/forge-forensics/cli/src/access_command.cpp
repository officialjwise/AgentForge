// The process boundary for a service that signs its requests: evidence-access-v1 section 7.

#include <chrono>
#include <cstdint>
#include <iterator>
#include <memory>
#include <optional>
#include <utility>

#include "agentforge/forensics/access_door.hpp"
#include "agentforge/forensics/deadline_file_system.hpp"
#include "command.hpp"
#include "release_to.hpp"

namespace agentforge::forensics::cli {
namespace {

using evidence::access::AccessErrorCode;
using evidence::access::AccessRefusal;

constexpr std::string_view kWriteFailed = "response_write_failed";
constexpr std::string_view kTimeLimit = "--time-limit-seconds";
/// A call may not be allowed longer than the time after which a release without an outcome counts
/// as not known.
constexpr auto kLongestTimeLimitSeconds = static_cast<std::uint64_t>(kReleaseDeadlineSeconds);

void explain(const AccessRefusal& refusal, std::ostream& err) {
  err << kEvidenceToolName << ": " << to_string(refusal.code) << ": " << refusal.detail << '\n';
}

[[nodiscard]] bool write_all(std::string_view text, std::ostream& out) {
  out.write(text.data(), static_cast<std::streamsize>(text.size()));
  out.flush();
  return out.good();
}

[[nodiscard]] ToolStatus write_refusal(const AccessContext& context, const AccessAnswer& answer,
                                       std::ostream& out, std::ostream& err) {
  explain(*answer.refusal, err);  // NOLINT(bugprone-unchecked-optional-access)
  const auto text = encode_access_response(context, answer);
  return text && write_all(text.value(), out)
             ? status_of(answer.refusal->code)  // NOLINT(bugprone-unchecked-optional-access)
             : ToolStatus::release_unfinished;
}

/// The document stays although its attempt is on record. Nothing of it has left, so the caller gets
/// a refusal. The custody ledger already holds release_attempted, so what follows it there is
/// release_failed with this outcome code and not release_refused.
[[nodiscard]] ToolStatus withhold(EvidenceAccess& access, const AccessCall& call,
                                  AccessAnswer answer, std::string_view outcome,
                                  AccessRefusal refusal, std::ostream& out, std::ostream& err) {
  static_cast<void>(access.finish(call.context, answer, outcome));
  answer.refusal = std::move(refusal);
  answer.result = evidence::JsonValue(nullptr);
  return write_refusal(call.context, answer, out, err);
}

/// Up to one byte more than a request may have, so that a longer one is seen as such.
[[nodiscard]] std::string read_request(std::istream& in) {
  std::string document(kMaxRequestBytes + 1, '\0');
  in.read(document.data(), static_cast<std::streamsize>(document.size()));
  document.resize(static_cast<std::size_t>(in.gcount()));
  return document;
}

/// Does the caller's --keystore name the vault's own? The path is part of the fixed command line
/// of the caller, so a mistake there shows at the first call.
[[nodiscard]] VaultResult<void> check_keystore(const Vault& vault, const std::string& stated) {
  const auto resolved = vault.files().resolve(stated);
  if (!resolved || resolved.value() != vault.config().keystore_directory) {
    return vault_fail<void>(VaultErrorCode::invalid_argument,
                            "--keystore is not the keystore of this vault");
  }
  return VaultResult<void>::success();
}

[[nodiscard]] Outcome ended(ToolStatus status) {
  return Outcome::success({.status = status, .document = std::nullopt});
}

/// Wrong arguments give no response document. A vault that cannot serve does.
[[nodiscard]] bool is_wrong_usage(const VaultError& error) {
  return error.code == VaultErrorCode::invalid_argument ||
         error.code == VaultErrorCode::not_found || error.code == VaultErrorCode::unsafe_path;
}

[[nodiscard]] Outcome access_run(const Invocation& run) {
  const auto keystore = run.arguments->required("--keystore");
  if (!keystore) {
    return fail(keystore);
  }
  // A value outside the range is refused before anything is read. It is never adjusted.
  const auto limit =
      run.arguments->number(kTimeLimit, kLongestTimeLimitSeconds, 1, kLongestTimeLimitSeconds);
  if (!limit) {
    return fail(limit);
  }
  // The request is read before the vault is opened. The limit counts from its receipt, and
  // everything after it lies inside the limit: the wait for every lock, the registry's included,
  // and the reading of the logs while the vault and the tenant are opened.
  const auto document = read_request(*run.in);
  const auto received_at = run.sources.clock->now_utc();
  const auto until = (run.now ? run.now() : std::chrono::steady_clock::now()) +
                     std::chrono::seconds(limit.value());
  DeadlineFileSystem* limited = nullptr;
  auto opened = open_root(run, [&](std::unique_ptr<VaultFileSystem> files) {
    auto within = std::make_unique<DeadlineFileSystem>(std::move(files), run.now);
    within->wait_for_locks_until(until);
    within->read_until(until);
    limited = within.get();
    return within;
  });
  if (!opened) {
    if (is_wrong_usage(opened.error())) {
      return refuse_usage(opened.error().detail);
    }
    return ended(refuse_to(refusal_of(opened.error()), *run.out, *run.err));
  }
  auto& vault = *opened.value().vault;
  if (const auto checked = check_keystore(vault, keystore.value()); !checked) {
    return fail(checked);
  }
  vault.wait_for_locks_until(until);
  const auto received = receive_request(vault, document, received_at);
  if (received.refusal.has_value()) {
    return ended(refuse_to(*received.refusal, *run.out, *run.err));
  }
  if (!received.call.has_value()) {
    return vault_fail<CommandResult>(VaultErrorCode::internal_error, "a request without a call");
  }
  const auto& call = *received.call;
  auto store = recover_and_open(run, vault, received.tenant_id);
  if (!store) {
    const auto refusal = store.error().code == VaultErrorCode::not_registered ||
                                 store.error().code == VaultErrorCode::not_found
                             ? refuse_unknown_tenant(vault, call.context).refusal
                             : refusal_of(store.error());
    return ended(write_refusal(call.context, {.refusal = refusal}, *run.out, *run.err));
  }
  // The store is open. From here its own deadline decides, which records what it refuses; a read
  // that failed now would end the call without that record.
  if (limited != nullptr) {
    limited->read_until(std::nullopt);
  }
  EvidenceAccess access(*store.value(),
                        {.deadline_seconds = static_cast<std::int64_t>(limit.value())});
  return ended(serve_to(access, call, *run.sources.clock, *run.out, *run.err));
}

}  // namespace

ToolStatus status_of(AccessErrorCode code) noexcept {
  switch (code) {
    case AccessErrorCode::limit_exceeded:
    case AccessErrorCode::vault_format_unsupported:
    case AccessErrorCode::vault_unverified:
    case AccessErrorCode::custody_unavailable:
    case AccessErrorCode::lock_timeout:
      return ToolStatus::vault;
    case AccessErrorCode::internal_error:
      return ToolStatus::internal;
    default:
      return ToolStatus::refused;
  }
}

void warn_of_foreign_case(std::ostream& err) {
  err << kEvidenceToolName
      << ": OPERATOR: a case identifier of another tenant was used. The rejection log has the "
         "request.\n";
}

ToolStatus refuse_to(const AccessRefusal& refusal, std::ostream& out, std::ostream& err) {
  explain(refusal, err);
  const auto text = encode_unauthenticated(refusal);
  return text && write_all(text.value(), out) ? status_of(refusal.code)
                                              : ToolStatus::release_unfinished;
}

ToolStatus refuse_to(const AccessContext& context, const AccessAnswer& answer, std::ostream& out,
                     std::ostream& err) {
  return write_refusal(context, answer, out, err);
}

ToolStatus serve_to(EvidenceAccess& access, const AccessCall& call, evidence::Clock& clock,
                    std::ostream& out, std::ostream& err, const ReleaseHooks& hooks) {
  const auto done = [&hooks](std::string_view step) {
    if (hooks.done) {
      hooks.done(step);
    }
  };
  auto answer = access.serve(call);
  done("answered_and_recorded");
  if (answer.operator_alert) {
    warn_of_foreign_case(err);
  }
  if (answer.refusal.has_value()) {
    if (hooks.refused) {
      hooks.refused(answer.refusal->code);
    }
    return write_refusal(call.context, answer, out, err);
  }
  const auto text = encode_access_response(call.context, answer);
  if (!text) {
    return withhold(access, call, std::move(answer), kWriteFailed,
                    {.code = AccessErrorCode::internal_error,
                     .detail = text.error().detail,
                     .registered_scope_version = std::nullopt},
                    out, err);
  }
  // The last look at the files, when there is one: the document is ready and nothing has left.
  bool lock_late = false;
  if (answer.release_until.has_value() && hooks.before_release) {
    const auto intact = hooks.before_release();
    done("checked_before_release");
    lock_late = !intact && intact.error().code == VaultErrorCode::lock_timeout;
    if (!intact && !lock_late) {
      return withhold(access, call, std::move(answer), kNotShownIntact, refusal_of(intact.error()),
                      out, err);
    }
  }
  if (lock_late || (answer.release_until.has_value() && clock.now_utc() >= *answer.release_until)) {
    return withhold(access, call, std::move(answer), kDeadlineExceeded,
                    {.code = AccessErrorCode::limit_exceeded,
                     .detail = "the call took too long",
                     .registered_scope_version = std::nullopt},
                    out, err);
  }
  if (answer.release_until.has_value() && hooks.releasing) {
    hooks.releasing();
  }
  const bool written = write_all(text.value(), out);
  done("released");
  const auto finished = access.finish(call.context, answer, written ? "" : kWriteFailed);
  done("outcome_recorded");
  if (!finished) {
    err << kEvidenceToolName
        << ": the outcome could not be recorded: " << to_string(finished.error().code) << '\n';
  }
  return written && finished && finished.value() ? ToolStatus::ok : ToolStatus::release_unfinished;
}

Command access_command() {
  return {.name = "access",
          .known = {.options = {"--keystore", "--time-limit-seconds"}, .repeated = {}, .flags = {}},
          .run = access_run,
          .options = "--keystore DIR [--time-limit-seconds 1..30]",
          .purpose =
              "Serves one signed access request from standard input "
              "(evidence-access-v1). For a service,\n      not for a person: see query."};
}

}  // namespace agentforge::forensics::cli
