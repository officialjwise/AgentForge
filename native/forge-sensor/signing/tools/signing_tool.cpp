#include "signing_tool.hpp"

#include <algorithm>
#include <string>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/sensor/signing/signing_store.hpp"

namespace agentforge::sensor::signing {
namespace {

using evidence::JsonValue;

constexpr std::string_view kUsage =
    "forge-sensor-signing - the key a collector signs its evidence with.\n"
    "\n"
    "Usage: forge-sensor-signing keygen --state DIR [--state-lost]\n"
    "       forge-sensor-signing rotate --state DIR\n"
    "       forge-sensor-signing show --state DIR\n"
    "\n"
    "keygen  makes the key; there must be none yet. The end of the last chain stays when DIR has "
    "it.\n"
    "        --state-lost: this source has signed before and DIR has no record of it. The next\n"
    "        epoch then says so and does not claim to be the first one.\n"
    "rotate  replaces the key. Stop the collector first, start it again, and retire the old key "
    "in the vault\n"
    "        when its last batch has arrived there. After an error the new key can already be in "
    "place:\n"
    "        show says which one is.\n"
    "show    prints the public part.\n"
    "\n"
    "DIR is absolute and belongs to this user alone. The private key never leaves it.\n"
    "Exit status: 0 done, 1 refused, 64 usage.\n";

[[nodiscard]] JsonValue to_json(const PublicSigningKey& key) {
  return JsonValue::object({{"key_id", key.key_id},
                            {"alg", "ed25519"},
                            {"public_key", key.public_key},
                            {"purpose", "batch_signing"},
                            {"created_utc", key.created_utc}});
}

[[nodiscard]] Result<JsonValue> run(std::string_view command, SourceHistory history,
                                    SigningStore& store, const ToolParts& parts) {
  using Ran = Result<JsonValue>;
  if (command == "keygen") {
    const auto key = store.create_key(*parts.random, parts.clock->now_utc(), history);
    return key ? Ran::success(JsonValue::object({{"active", to_json(key.value())}}))
               : Ran::failure(key.error());
  }
  if (command == "rotate") {
    const auto rotation = store.rotate_key(*parts.random, parts.clock->now_utc());
    return rotation
               ? Ran::success(JsonValue::object({{"active", to_json(rotation.value().active)},
                                                 {"retired", to_json(rotation.value().retired)}}))
               : Ran::failure(rotation.error());
  }
  const auto key = store.load_key();
  return key ? Ran::success(JsonValue::object({{"active", to_json(key.value().published)}}))
             : Ran::failure(key.error());
}

}  // namespace

ToolStatus signing_tool_main(std::span<const std::string_view> given, const ToolParts& parts,
                             std::ostream& out, std::ostream& err) {
  if (std::ranges::find(given, "--help") != given.end()) {
    out << kUsage;
    return ToolStatus::ok;
  }
  const bool is_lost = given.size() == 4 && given[0] == "keygen" && given[3] == "--state-lost";
  const bool known = (given.size() == 3 || is_lost) &&
                     (given[0] == "keygen" || given[0] == "rotate" || given[0] == "show") &&
                     given[1] == "--state" && given[2].starts_with('/');
  if (!known) {
    err << kUsage;
    return ToolStatus::usage;
  }
  SigningStore store{std::string(given[2]), *parts.files};
  const auto result =
      run(given[0], is_lost ? SourceHistory::lost : SourceHistory::none_or_recorded, store, parts);
  if (!result) {
    err << "forge-sensor-signing: " << to_string(result.error().code) << ": "
        << result.error().message << '\n';
    return ToolStatus::refused;
  }
  const auto text = evidence::canonicalize(result.value());
  out << (text ? text.value() : "{}") << '\n';
  return ToolStatus::ok;
}

}  // namespace agentforge::sensor::signing
