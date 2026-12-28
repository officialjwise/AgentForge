#pragma once

#include <cstddef>
#include <cstdint>
#include <set>
#include <span>
#include <string>

#include "agentforge/evidence/verification.hpp"
#include "alteration/bundle_editor.hpp"

namespace agentforge::forensics::verifier::testing {

struct EditedBundle {
  bundle::Bundle bundle;
  /// At least one byte differs from the honest bundle.
  bool changed = false;
  /// The files as they are now were listed and signed again with the vault's export key.
  bool signed_again = false;
  /// The files that say something else than before. One whose lines only changed places, or are
  /// there twice, says the same.
  std::set<std::string> altered;
};

/// Reads bytes as a list of edits and applies them to a copy of an honest bundle. Every byte
/// string is a valid script, so random bytes give random attacks on a bundle that is real
/// everywhere else. The first byte says whether the result is signed again. Six bytes are one edit:
/// a file, a place in it (two bytes), a kind, and two bytes of data.
[[nodiscard]] EditedBundle apply_script(const bundle::Bundle& honest, const Keystore& keys,
                                        std::span<const std::uint8_t> script);

/// What has to hold for every edited bundle, whatever the edits: a changed bundle passes only when
/// the attacker had the vault's export key and what the evidence says is still the same. Empty when
/// it holds.
[[nodiscard]] std::string broken_promise(const EditedBundle& edited, evidence::Verdict verdict);

}  // namespace agentforge::forensics::verifier::testing
