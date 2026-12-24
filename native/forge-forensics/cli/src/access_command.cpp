// The process boundary for a service that signs its requests: evidence-access-v1 section 7.

#include <chrono>
#include <cstdint>
#include <iterator>

#include "agentforge/forensics/access_door.hpp"
#include "command.hpp"
#include "release_to.hpp"

namespace agentforge::forensics::cli {
namespace {

using evidence::access::AccessErrorCode;
using evidence::access::AccessRefusal;

constexpr std::string_view kDeadlineExceeded = "call_deadline_exceeded";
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
  auto opened = open_root(run);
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
  const auto document = read_request(*run.in);
  // The limit counts from the receipt of the request, and the wait for a lock is part of it.
  vault.wait_for_locks_until(std::chrono::steady_clock::now() +
                             std::chrono::seconds(limit.value()));
  const auto received = receive_request(vault, document);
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
                             ? refuse_unknown_tenant(vault, call.context)
                             : refusal_of(store.error());
    return ended(write_refusal(call.context, {.refusal = refusal}, *run.out, *run.err));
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

ToolStatus serve_to(EvidenceAccess& access, const AccessCall& call, evidence::Clock& clock,
                    std::ostream& out, std::ostream& err) {
  auto answer = access.serve(call);
  if (answer.operator_alert) {
    warn_of_foreign_case(err);
  }
  if (answer.refusal.has_value()) {
    return write_refusal(call.context, answer, out, err);
  }
  const auto text = encode_access_response(call.context, answer);
  const bool late = answer.release_until.has_value() && clock.now_utc() >= *answer.release_until;
  if (!text || late) {
    // Nothing has left yet, so the caller gets a refusal. The custody ledger already holds
    // release_attempted, so what follows it there is release_failed and not release_refused.
    static_cast<void>(access.finish(call.context, answer, late ? kDeadlineExceeded : kWriteFailed));
    answer.refusal = AccessRefusal{
        .code = late ? AccessErrorCode::limit_exceeded : AccessErrorCode::internal_error,
        .detail = late ? "the call took too long" : text.error().detail,
        .registered_scope_version = std::nullopt};
    answer.result = evidence::JsonValue(nullptr);
    return write_refusal(call.context, answer, out, err);
  }
  const bool written = write_all(text.value(), out);
  const auto finished = access.finish(call.context, answer, written ? "" : kWriteFailed);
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
