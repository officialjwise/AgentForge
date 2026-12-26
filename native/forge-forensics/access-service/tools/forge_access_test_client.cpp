// A synthetic control plane for trials and measurements: it signs access requests with a test key
// that everybody can derive, so a vault takes them only when it allows test keys and the service
// was enrolled with them. It talks to nothing. What it prints goes to `forge-evidence access` or
// to `forge-accessd call`.

#include <cstdint>
#include <exception>
#include <fstream>
#include <iostream>
#include <iterator>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/ids.hpp"
#include "arguments.hpp"
#include "opened_vault.hpp"

namespace {

namespace access = agentforge::evidence::access;
namespace evidence = agentforge::evidence;
namespace forensics = agentforge::forensics;
using evidence::JsonValue;

constexpr std::string_view kName = "forge-access-test-client";
constexpr int kOk = 0;
constexpr int kUsage = 2;
constexpr int kFailed = 3;
constexpr std::uint64_t kLongestLifetime = 300;
constexpr std::size_t kNonceBytes = 16;

constexpr std::string_view kUsageText =
    R"(forge-access-test-client: signs synthetic access requests with a test key. For trials only.

  forge-access-test-client public-key [--key-label LABEL]
      The public key for `forge-evidence service enroll --signing-key ... --test-keys`.

  forge-access-test-client request --vault-id ID --service ID --scope-file FILE --operation NAME
                                   [--query JSON] [--key-label LABEL] [--lifetime-seconds N]
      One signed request on standard output. FILE holds the scope of the case as JSON, as
      `forge-evidence case create` prints it under "case_scope". Without --query, evidence.list
      asks for one record, case_scope.register registers the scope of FILE, and every other
      operation gets an empty query. N is 1 to 300 (default 10).
)";

class Failure final : public std::runtime_error {
 public:
  Failure(int status, const std::string& what) : std::runtime_error(what), status_(status) {}
  [[nodiscard]] int status() const noexcept { return status_; }

 private:
  int status_;
};

[[nodiscard]] std::string read_file(const std::string& path) {
  std::ifstream file(path, std::ios::binary);
  if (!file.good()) {
    throw Failure(kUsage, "cannot read " + path);
  }
  return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

template <typename Result>
[[nodiscard]] auto must(Result result, std::string_view what) {
  if (!result) {
    throw Failure(kFailed, std::string(what) + ": " + result.error().detail);
  }
  return std::move(result).value();
}

[[nodiscard]] JsonValue default_query(std::string_view operation, const access::CaseScope& scope) {
  if (operation == "evidence.list") {
    return JsonValue::object({{"limit", 1},
                              {"cursor", nullptr},
                              {"source_ids", nullptr},
                              {"event_types", nullptr},
                              {"ingest_from_utc", nullptr},
                              {"ingest_until_utc", nullptr}});
  }
  if (operation == "case_scope.register") {
    return JsonValue::object(
        {{"case_scope", access::case_scope_to_json(scope)}, {"resolution", nullptr}});
  }
  return JsonValue::object({});
}

[[nodiscard]] int sign_request(const forensics::Arguments& given) {
  const auto vault_id = must(given.required("--vault-id"), "--vault-id");
  const auto service = must(given.required("--service"), "--service");
  const auto operation = must(given.required("--operation"), "--operation");
  const auto scope_file = must(given.required("--scope-file"), "--scope-file");
  const auto lifetime =
      must(given.number("--lifetime-seconds", 10, 1, kLongestLifetime), "--lifetime-seconds");
  const auto key = evidence::testing::test_key(given.text("--key-label", "control-plane-a"));
  const auto scope = must(
      access::decode_case_scope(must(evidence::parse_json(read_file(scope_file)), "the scope")),
      "the scope");
  auto query = given.has("--query") ? must(evidence::parse_json(given.text("--query")), "--query")
                                    : default_query(operation, scope);

  forensics::SystemSources system;
  const auto sources = system.get();
  access::AccessRequest request;
  request.audience = vault_id;
  request.service_id = service;
  request.operation = operation;
  request.tenant_id = scope.tenant_id;
  request.case_id = scope.case_id;
  request.scope_version = scope.scope_version;
  request.scope_digest = must(access::case_scope_digest(scope), "the scope digest");
  request.principal = {.type = access::PrincipalType::service,
                       .id = service,
                       .session_ref = std::nullopt,
                       .client_id = "forge-control-plane",
                       .auth_time_utc = std::nullopt,
                       .mfa = std::nullopt};
  request.decision = {.decision_id = must(forensics::new_id(*sources.ids, "pdc"), "an identifier"),
                      .policy_version = "synthetic-policy-1",
                      .approval_id = std::nullopt};
  request.purpose = scope.purpose;
  request.correlation_id = must(forensics::new_id(*sources.ids, "req"), "an identifier");
  request.access_id = must(forensics::new_id(*sources.ids, "acc"), "an identifier");
  request.idempotency_key = request.access_id;
  request.attempt = 1;
  request.query_hash = must(access::access_query_hash(query), "the query hash");
  request.query = std::move(query);
  request.issued_at_utc = sources.clock->now_utc();
  request.expires_at_utc =
      evidence::add_seconds(request.issued_at_utc, static_cast<std::int64_t>(lifetime));
  evidence::Bytes nonce(kNonceBytes);
  if (const auto filled = sources.random->fill(nonce); !filled) {
    throw Failure(kFailed, "randomness: " + filled.error().detail);
  }
  request.nonce = evidence::to_base64url(nonce);
  const auto public_key = must(key.public_key(), "the key");
  request.key_id = must(evidence::derive_key_id("ed25519", public_key), "the key identifier");
  request.alg = "ed25519";
  const auto signed_request = must(access::sign_access_request(std::move(request), key), "sign");
  std::cout << must(evidence::canonicalize(access::signed_access_request_to_json(signed_request)),
                    "encode");
  std::cout.flush();
  return std::cout.good() ? kOk : kFailed;
}

[[nodiscard]] int run(std::span<const std::string_view> arguments) {
  if (arguments.empty() || arguments.front() == "--help") {
    (arguments.empty() ? std::cerr : std::cout) << kUsageText;
    return arguments.empty() ? kUsage : kOk;
  }
  const auto command = arguments.front();
  const auto given = forensics::Arguments::parse(
      arguments.subspan(1), {.options = {"--vault-id", "--service", "--scope-file", "--operation",
                                         "--query", "--key-label", "--lifetime-seconds"},
                             .repeated = {},
                             .flags = {}});
  if (!given || !given.value().words().empty()) {
    throw Failure(kUsage, given ? "a value stands without an option" : given.error().detail);
  }
  if (command == "public-key") {
    const auto key =
        evidence::testing::test_key(given.value().text("--key-label", "control-plane-a"));
    std::cout << evidence::to_base64url(must(key.public_key(), "the key").raw()) << '\n';
    return kOk;
  }
  if (command == "request") {
    return sign_request(given.value());
  }
  throw Failure(kUsage, "no such command");
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(agentforge::forensics::arguments_of(argc, argv));
  } catch (const Failure& failure) {
    std::cerr << kName << ": " << failure.what() << '\n';
    if (failure.status() == kUsage) {
      std::cerr << '\n' << kUsageText;
    }
    return failure.status();
  } catch (const std::exception& error) {
    std::cerr << kName << ": " << error.what() << '\n';
  }
  return kFailed;
}
