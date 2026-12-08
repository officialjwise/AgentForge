#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/result.hpp"

/// Path redaction policy v1 (Phase 1C).
///
/// Mirrors packages/contracts/schemas/sensor/redaction-policy.v1.schema.json. A requested path is
/// metadata, but metadata can be sensitive: a file event leaves the sensor only after the policy
/// decided what of its path may be written. The policy is applied in the normalizer, so an
/// unredacted path never reaches a queue, a sink, a log or a health snapshot. Paths are never
/// hashed: a hash of a guessable name is not redaction.
namespace agentforge::sensor {

inline constexpr std::string_view kRedactionPolicySchemaId = "agentforge.sensor.redaction_policy";
inline constexpr std::size_t kMaxRedactionRules = 64;
inline constexpr std::size_t kMaxRedactionPrefixBytes = 255;
/// What replaces the part of a path that is not written.
inline constexpr std::string_view kRedactedMarker = "<redacted>";

/// What a rule does with a path it matches.
enum class RedactionAction : std::uint8_t {
  /// Write the requested path as it is.
  verbatim,
  /// Write the rule's prefix and replace the rest with kRedactedMarker.
  prefix_only,
  /// Do not emit the event at all (counted as dropped_by_policy).
  drop_event,
};

inline constexpr std::array<std::string_view, 3> kRedactionActionNames{"verbatim", "prefix_only",
                                                                       "drop_event"};

[[nodiscard]] std::string_view to_string(RedactionAction action) noexcept;
[[nodiscard]] std::optional<RedactionAction> parse_redaction_action(std::string_view text) noexcept;

struct RedactionRule {
  /// An absolute directory or file path without "." or ".." components, without a trailing slash
  /// (except "/" itself). It matches a path equal to it or below it at a component boundary.
  std::string prefix;
  RedactionAction action{RedactionAction::prefix_only};

  friend bool operator==(const RedactionRule&, const RedactionRule&) = default;
};

struct RedactionPolicy {
  /// Carried on every file event as redaction_policy_version.
  std::string policy_version;
  /// Checked in order; the first rule that matches decides.
  std::vector<RedactionRule> rules;
  /// For a path no rule matches: prefix_only (the whole path becomes kRedactedMarker) or
  /// drop_event. verbatim is not allowed here: nothing is written in full unless a rule names it.
  RedactionAction default_action{RedactionAction::prefix_only};

  friend bool operator==(const RedactionPolicy&, const RedactionPolicy&) = default;
};

/// The policy used when none is configured: no rules, every path becomes kRedactedMarker.
[[nodiscard]] RedactionPolicy redact_everything_policy();

/// Checks a policy: identifier-shaped version, at most kMaxRedactionRules rules, well-formed and
/// distinct prefixes, a permitted default action. Error code: invalid_argument.
[[nodiscard]] Result<void> validate(const RedactionPolicy& policy);

/// What was done to a path that an emitted event carries. Contract spelling in
/// kPathRedactionNames.
enum class PathRedaction : std::uint8_t {
  /// The requested path, complete (or as far as the kernel program captured it).
  verbatim,
  /// A rule's prefix followed by "/" and kRedactedMarker, or the prefix alone when the path is
  /// the prefix.
  prefix_only,
  /// No rule matched: the whole path was replaced with kRedactedMarker.
  redacted,
  /// There is no path text: the kernel program could not read it, or it is not valid UTF-8.
  unavailable,
};

inline constexpr std::array<std::string_view, 4> kPathRedactionNames{"verbatim", "prefix_only",
                                                                     "redacted", "unavailable"};

[[nodiscard]] std::string_view to_string(PathRedaction redaction) noexcept;

/// The decision for one path.
struct RedactedPath {
  /// True: the event must not be emitted; `text` is empty.
  bool drop_event{false};
  /// The text to write; nullopt when unavailable.
  std::optional<std::string> text;
  PathRedaction applied{PathRedaction::redacted};

  friend bool operator==(const RedactedPath&, const RedactedPath&) = default;
};

/// Applies one validated policy. Immutable after construction; apply() is safe from any thread.
class PathRedactor {
 public:
  /// `policy` must have passed validate(); a policy that has not is replaced with
  /// redact_everything_policy() under the same version, so a programming error cannot widen what
  /// is written.
  explicit PathRedactor(RedactionPolicy policy);

  /// Decides what to write for `requested_path`, the bytes a system call was given.
  ///
  /// - A relative path, or one with a ".." component, matches no rule (its target cannot be told
  ///   from the text), so the default action applies.
  /// - `truncated`: the kernel program cut the path. An incomplete UTF-8 sequence at the cut is
  ///   removed before the path is written.
  /// - `available` false (the path could not be read) yields PathRedaction::unavailable under a
  ///   prefix_only default and a drop under a drop_event default: an unknown path is never
  ///   assumed to be harmless.
  /// - A path that is not valid UTF-8 is matched as bytes; when the decision would write any of
  ///   its non-prefix bytes it becomes unavailable instead.
  [[nodiscard]] RedactedPath apply(std::string_view requested_path, bool truncated,
                                   bool available = true) const;

  [[nodiscard]] const std::string& policy_version() const noexcept {
    return policy_.policy_version;
  }
  [[nodiscard]] const RedactionPolicy& policy() const noexcept { return policy_; }

 private:
  RedactionPolicy policy_;
};

}  // namespace agentforge::sensor
