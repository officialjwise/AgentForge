#pragma once

#include <string>
#include <string_view>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence {

/// Identifier of the canonicalization profile: RFC 8785 (JCS) restricted to the data model of
/// json.hpp (integers within plus or minus (2^53 - 1), no floating point). Recorded in contracts
/// and ADR-0024; any change in meaning needs a new identifier.
inline constexpr std::string_view kCanonicalProfileId = "agentforge-jcs-1";

/// Serializes a value in canonical form (RFC 8785 section 3.2): no insignificant whitespace,
/// object members sorted by the UTF-16 code units of their names (recursively; array order kept),
/// strings escaped as section 3.2.2.2 requires (only `"`, `\` and U+0000 to U+001F are escaped;
/// \b \t \n \f \r use their short forms, others \u00hh in lowercase hex), integers in plain
/// decimal, literals as null, true and false.
///
/// Validates every value it serializes, so values built in code get the same guarantees as parsed
/// ones: strings and names must be valid UTF-8 (invalid -> json_invalid_utf8) within the string
/// limit (json_string_too_long); integers within the safe range (json_number_out_of_range);
/// member names unique (json_duplicate_key); nesting within kMaxNestingDepth
/// (json_depth_exceeded); the canonical form within kMaxDocumentBytes (json_document_too_large),
/// so that everything hashed or signed can be parsed again by the strict parser. Pure and
/// deterministic; the output is the exact byte sequence hashed and signed.
[[nodiscard]] Result<std::string> canonicalize(const JsonValue& value);

/// The same serialization and validation without the document size limit. Only for output
/// documents that are never hashed or signed under an evidence tag: verification reports, which
/// grow with the number of items. A reader of such a document needs a parser without the profile
/// size limit.
[[nodiscard]] Result<std::string> canonicalize_unbounded(const JsonValue& value);

/// parse_json() followed by canonicalize().
[[nodiscard]] Result<std::string> canonicalize_json_text(std::string_view text,
                                                         const ParseLimits& limits = {});

}  // namespace agentforge::evidence
