#pragma once

#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/forensics/bundle/bundle.hpp"
#include "agentforge/forensics/keystore.hpp"

/// Changes a copy of a bundle, as somebody would who wants to deceive its reader. Only for tests:
/// no product links it.
namespace agentforge::forensics::verifier::testing {

class BundleEditor {
 public:
  using Manifest = evidence::exports::ExportManifest;
  using Lines = std::vector<evidence::JsonValue>;

  /// `keys` are the vault's own: with them its strongest attacker is tried, the vault itself.
  BundleEditor(bundle::Bundle bundle, const Keystore& keys)
      : bundle_(std::move(bundle)), keys_(&keys) {}

  [[nodiscard]] const bundle::Bundle& bundle() const { return bundle_; }
  [[nodiscard]] std::string& file(const std::string& path) { return bundle_.files.at(path); }
  void remove(const std::string& path) { bundle_.files.erase(path); }

  [[nodiscard]] Lines lines(const std::string& path) const;
  /// Writes canonical lines. A file without any is removed.
  void set_lines(const std::string& path, const Lines& lines);
  void edit(const std::string& path, const std::function<void(Lines&)>& change);

  [[nodiscard]] Manifest manifest() const;
  /// Lists and counts what is there now and signs with the vault's export key, or with another one.
  /// An acquired object moves to the path of its new hash.
  void sign(const std::function<void(Manifest&)>& change = nullptr,
            const evidence::Ed25519PrivateKey* key = nullptr);

  /// Lists the files again, with nothing else in the manifest changed, and signs. False when what
  /// is there cannot be listed: a manifest that breaks its own contract is never signed.
  [[nodiscard]] bool list_and_sign();

  /// Leaves the content of these entries of a log out, as an excerpt does for other cases.
  void elide(const std::string& path, const std::function<bool(const evidence::JsonValue&)>& which);

  /// Gives the entries of the evidence ledger new bodies and makes everything after them agree:
  /// hashes, checkpoints, receipts and the excerpt. `change` returns false for an entry to leave
  /// out. The ledger has to be there from its start. Needs sign() afterwards.
  void rewrite_ledger(const std::function<bool(evidence::JsonValue&)>& change);

  /// The same for the custody ledger, signed with the vault's custody key or with another one. The
  /// evidence ledger recorded heads of this one: a rewrite_ledger() after this takes over the new
  /// ones, and without it the old ones stay.
  void rewrite_custody(const std::function<bool(evidence::JsonValue&)>& change,
                       const evidence::Ed25519PrivateKey* key = nullptr);

  /// One more custody record at the end, signed as the vault signs. Needs sign() afterwards.
  void add_custody(evidence::JsonValue body);

  /// Ends the evidence ledger after this position and changes nothing else. Needs sign()
  /// afterwards.
  void end_ledger_at(std::uint64_t position);

  /// The path of the only acquired object that holds this text.
  [[nodiscard]] std::string original_with(std::string_view text) const;

 private:
  bundle::Bundle bundle_;
  const Keystore* keys_;
  /// Of the evidence ledger, after rewrite_ledger().
  std::optional<evidence::ledger::LogHead> new_end_;
  std::optional<evidence::ledger::LogHead> new_custody_end_;
  /// After rewrite_custody(): what became of the head at each old position.
  std::map<std::string, evidence::ledger::LogHead> new_custody_heads_;
};

[[nodiscard]] std::string text_in(const evidence::JsonValue& value, std::string_view name);

}  // namespace agentforge::forensics::verifier::testing
