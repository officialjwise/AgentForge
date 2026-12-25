// What happens to the evidence as a whole: ingest, ledger verify, custody verify, dispose and
// retained remove.

#include <algorithm>
#include <array>
#include <variant>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/disposition.hpp"
#include "agentforge/forensics/envelope_builder.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/forensics/submission.hpp"
#include "agentforge/forensics/verification.hpp"
#include "command.hpp"

namespace agentforge::forensics::cli {
namespace {

using evidence::JsonArray;
using evidence::JsonValue;
using evidence::to_decimal;
using evidence::Verdict;

constexpr std::size_t kSessionIdBytes = 16;

// ---- ingest ---------------------------------------------------------------------------------

[[nodiscard]] JsonValue describe_ingested(const std::string& file, const IngestOutcome& outcome) {
  return JsonValue::object({
      {"file", file},
      {"status", to_string(outcome.status)},
      {"reason", text_or_null(outcome.reason)},
      {"detail", text_or_null(outcome.detail)},
      {"tenant_id", text_or_null(outcome.tenant_id)},
      {"batch_id", text_or_null(outcome.batch_id)},
      {"ledger_position", outcome.ledger_position == 0
                              ? JsonValue(nullptr)
                              : JsonValue(to_decimal(outcome.ledger_position))},
      {"first_evidence_id", text_or_null(outcome.first_evidence_id)},
      {"last_evidence_id", text_or_null(outcome.last_evidence_id)},
  });
}

[[nodiscard]] VaultResult<IngestOutcome> ingest_file(Ingestor& ingestor, const Submitter& submitter,
                                                     const std::string& path) {
  auto content = read_input(path, kMaxSignedBatchBytes);
  if (!content) {
    return VaultResult<IngestOutcome>::failure(content.error());
  }
  auto received = std::move(content).value();
  auto read = read_signed_batch(received);
  if (auto* submission = std::get_if<Submission>(&read); submission != nullptr) {
    return ingestor.ingest(submitter, std::move(*submission));
  }
  return ingestor.refuse(submitter, std::move(std::get<Refused>(read)), received);
}

[[nodiscard]] Outcome ingest(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto collector = arguments.required("--collector");
  const auto files = arguments.all("--file");
  if (!collector) {
    return fail(collector);
  }
  if (files.empty()) {
    return refuse_usage("--file is required");
  }
  const auto session = random_hex(*run.sources.random, kSessionIdBytes);
  if (!session) {
    return fail(session);
  }
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  const auto ingestor = Ingestor::open(*vault.value().vault);
  if (!ingestor) {
    return fail(ingestor);
  }
  // Nobody checked who runs this program. What counts is the signature of each batch.
  const Submitter submitter{.collector_id = collector.value(),
                            .session_id = session.value(),
                            .authentication = std::string(kNotAuthenticated),
                            .certificate_spki_sha256 = {}};
  auto status = ToolStatus::ok;
  JsonArray batches;
  std::size_t answered = 0;
  for (const auto& file : files) {
    const auto outcome = ingest_file(*ingestor.value(), submitter, file);
    if (!outcome) {
      // Not accepted and not refused. The files after this one are not looked at.
      batches.push_back(JsonValue::object(
          {{"file", file}, {"status", "not_ingested"}, {"error", describe(outcome.error())}}));
      status = status_of(outcome.error().code);
      break;
    }
    ++answered;
    batches.push_back(describe_ingested(file, outcome.value()));
    if (outcome.value().status == IngestStatus::refused && status != ToolStatus::internal) {
      status =
          outcome.value().reason == "internal_error" ? ToolStatus::internal : ToolStatus::refused;
    }
  }
  JsonValue unfinished(nullptr);
  for (const auto& closed :
       {ingestor.value()->summarize(true), ingestor.value()->checkpoint(true)}) {
    if (!closed && unfinished.is_null()) {
      unfinished = describe(closed.error());
      status = status == ToolStatus::ok ? ToolStatus::vault : status;
    }
  }
  return done(JsonValue::object({{"batches", std::move(batches)},
                                 {"files_without_an_answer", to_decimal(files.size() - answered)},
                                 {"closing_error", std::move(unfinished)}}),
              status);
}

// ---- ledger verify, custody verify ----------------------------------------------------------

[[nodiscard]] Outcome verify(const Invocation& run, VerificationScope scope) {
  const auto vault = open_root_as_it_is(run);
  if (!vault) {
    return fail(vault);
  }
  auto& opened = *vault.value().vault;
  auto tenants = opened.registry().state().tenants();
  if (run.arguments->has("--tenant")) {
    tenants = {run.arguments->text("--tenant")};
  }
  auto status = ToolStatus::ok;
  JsonArray results;
  for (const auto& tenant_id : tenants) {
    const auto verified = verify_tenant(opened, tenant_id, scope, opened.tool_user());
    if (!verified) {
      return fail(verified);
    }
    auto report = parse_input(verified.value().report, "the report");
    if (!report) {
      return fail(report);
    }
    if (verified.value().verdict != Verdict::pass) {
      status = ToolStatus::refused;
    }
    results.push_back(JsonValue::object({{"tenant_id", tenant_id},
                                         {"verdict", to_string(verified.value().verdict)},
                                         {"custody_id", text_or_null(verified.value().custody_id)},
                                         {"report", std::move(report).value()}}));
  }
  return done(
      JsonValue::object({{"verified", status == ToolStatus::ok}, {"tenants", std::move(results)}}),
      status);
}

[[nodiscard]] Outcome ledger_verify(const Invocation& run) {
  return verify(run, VerificationScope::logs_and_objects);
}
[[nodiscard]] Outcome custody_verify(const Invocation& run) {
  return verify(run, VerificationScope::logs);
}

// ---- dispose, retained remove ---------------------------------------------------------------

[[nodiscard]] Outcome dispose(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto batch = arguments.required("--batch");
  const auto reason = arguments.required("--reason");
  for (const auto* value : {&batch, &reason}) {
    if (!*value) {
      return fail(*value);
    }
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    return fail(opened);
  }
  auto& store = *opened.value().store;
  const auto outcome = dispose_original(store,
                                        {.batch_id = batch.value(),
                                         .reason = reason.value(),
                                         .approval_id = arguments.text("--approval")},
                                        store.vault().tool_user());
  if (!outcome) {
    return fail(outcome);
  }
  const auto& result = outcome.value();
  if (!result.refusal.empty()) {
    return done(JsonValue::object({{"disposed", false},
                                   {"refusal", result.refusal},
                                   {"custody_id", text_or_null(result.custody_id)}}),
                ToolStatus::refused);
  }
  return done(JsonValue::object(
      {{"disposed", true},
       {"custody_id", result.custody_id},
       {"original", result.object.to_string()},
       {"tombstone_position", to_decimal(result.tombstone_position)},
       {"still_held", JsonValue::object({{"envelopes", to_decimal(result.remaining_envelopes)},
                                         {"exports", strings(result.remaining_exports)}})}}));
}

[[nodiscard]] Outcome retained_remove(const Invocation& run) {
  constexpr std::array kKinds{RetainedCopy::quarantine_copy, RetainedCopy::recovered_bytes,
                              RetainedCopy::orphan_object};
  const auto& arguments = *run.arguments;
  const auto* const kind = std::ranges::find(kKinds, arguments.text("--kind"),
                                             [](RetainedCopy one) { return to_string(one); });
  if (kind == kKinds.end()) {
    return refuse_usage("--kind must be quarantine_copy, recovered_bytes or orphan_object");
  }
  const auto hash = digest_option(arguments, "--hash");
  if (!hash) {
    return fail(hash);
  }
  const auto reason = arguments.required("--reason");
  if (!reason) {
    return fail(reason);
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    return fail(opened);
  }
  auto& store = *opened.value().store;
  const auto custody_id =
      remove_retained_copy(store, *kind, hash.value(), reason.value(), store.vault().tool_user());
  return custody_id ? done(JsonValue::object({{"custody_id", custody_id.value()}}))
                    : fail(custody_id);
}

}  // namespace

std::vector<Command> evidence_commands() {
  return {
      {.name = "ingest",
       .known = {.options = {"--collector"}, .repeated = {"--file"}, .flags = {}},
       .run = ingest,
       .options = "--collector ID --file FILE [--file FILE ...]",
       .purpose = "Submits signed batches from files, with every check the service makes."},
      {.name = "ledger verify",
       .known = {.options = {"--tenant"}, .repeated = {}, .flags = {}},
       .run = ledger_verify,
       .options = "[--tenant tnt_ID]",
       .purpose = "Verifies every log entry and reads every stored object. Repairs nothing."},
      {.name = "custody verify",
       .known = {.options = {"--tenant"}, .repeated = {}, .flags = {}},
       .run = custody_verify,
       .options = "[--tenant tnt_ID]",
       .purpose = "Verifies every log entry, without reading the objects. Repairs nothing."},
      {.name = "dispose",
       .known = {.options = {"--tenant", "--batch", "--approval", "--reason"},
                 .repeated = {},
                 .flags = {}},
       .run = dispose,
       .options = "--tenant tnt_ID --batch ID --approval apr_ID --reason TEXT",
       .purpose = "Removes the original of one batch, when retention and holds allow it. The "
                  "envelopes stay."},
      {.name = "retained remove",
       .known = {.options = {"--tenant", "--kind", "--hash", "--reason"},
                 .repeated = {},
                 .flags = {}},
       .run = retained_remove,
       .options = "--tenant tnt_ID --kind quarantine_copy|recovered_bytes|orphan_object\n"
                  "      --hash sha256:HEX --reason TEXT",
       .purpose = "Removes a copy the vault keeps beside the evidence."},
  };
}

}  // namespace agentforge::forensics::cli
