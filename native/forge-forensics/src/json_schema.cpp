#include "json_schema.hpp"

#include <algorithm>
#include <array>
#include <iterator>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::forensics::detail {
namespace {

using evidence::JsonArray;
using evidence::JsonObject;
using evidence::JsonValue;

// The strict parser allows 32 levels; a schema follows its value, plus its own references.
constexpr std::size_t kMaxDepth = 128;
// std::regex backtracks and may recurse once per character. No contract text with a pattern is
// longer than a path.
constexpr std::size_t kMaxPatternSubject = 8'192;

// The patterns behind which the contracts put a number, from 1 and from 0, and a time. A number is
// the whole text: a name that ends in one, as a scope of a report does, is no number. The pattern
// of a time is only its beginning: the schemas differ in how they write the fraction.
constexpr std::array<std::string_view, 2> kDecimalPatterns{"^[1-9][0-9]{0,19}$",
                                                           "^(0|[1-9][0-9]{0,19})$"};
constexpr std::string_view kTimePattern = "^[0-9]{4}-[0-9]{2}-[0-9]{2}T";

constexpr std::array<std::string_view, 7> kAnnotations{"$schema",     "$id",   "$comment", "title",
                                                       "description", "$defs", "examples"};

constexpr std::array<std::string_view, 7> kTypes{"null",   "boolean", "integer", "number",
                                                 "string", "array",   "object"};

// A number is always an integer: the profile of evidence-integrity has no other.
[[nodiscard]] std::string_view kind_name(const JsonValue& value) {
  switch (value.kind()) {
    case JsonValue::Kind::null:
      return "null";
    case JsonValue::Kind::boolean:
      return "boolean";
    case JsonValue::Kind::integer:
      return "integer";
    case JsonValue::Kind::string:
      return "string";
    case JsonValue::Kind::array:
      return "array";
    case JsonValue::Kind::object:
      return "object";
  }
  return "";
}

// JSON Schema counts characters. The parser accepts only valid UTF-8.
[[nodiscard]] std::int64_t character_count(std::string_view text) {
  return std::ranges::count_if(
      text, [](char byte) { return (static_cast<unsigned char>(byte) & 0xC0U) != 0x80U; });
}

}  // namespace

class JsonSchema::Compiler {
 public:
  explicit Compiler(const JsonValue& document) : document_(&document) {}

  [[nodiscard]] VaultResult<JsonSchema> run() {
    static_cast<void>(compile(*document_, 0));
    if (!problem_.empty()) {
      return vault_fail<JsonSchema>(VaultErrorCode::internal_error, "schema: " + problem_);
    }
    JsonSchema schema;
    schema.nodes_ = std::move(nodes_);
    return VaultResult<JsonSchema>::success(std::move(schema));
  }

 private:
  void fail(std::string_view what) {
    if (problem_.empty()) {
      problem_ = what;
    }
  }

  [[nodiscard]] Index compile(const JsonValue& schema, std::size_t depth) {
    const Index index = nodes_.size();
    nodes_.emplace_back();
    if (depth > kMaxDepth) {
      fail("too deep");
      return index;
    }
    if (const auto* allowed = schema.if_bool(); allowed != nullptr) {
      nodes_[index].never = !*allowed;
      return index;
    }
    const auto* members = schema.if_object();
    if (members == nullptr) {
      fail("a schema that is not an object");
      return index;
    }
    for (const auto& [name, value] : *members) {
      // Built apart: compiling a part grows nodes_, which moves the others.
      Node node = std::move(nodes_[index]);
      if (!keyword(node, name, value, depth + 1)) {
        fail("unsupported keyword " + name);
      }
      nodes_[index] = std::move(node);
    }
    return index;
  }

  [[nodiscard]] bool keyword(Node& node, std::string_view name, const JsonValue& value,
                             std::size_t depth) {
    return std::ranges::find(kAnnotations, name) != kAnnotations.end() ||
           value_keyword(node, name, value) || number_keyword(node, name, value) ||
           list_keyword(node, name, value, depth) || schema_keyword(node, name, value, depth);
  }

  [[nodiscard]] bool value_keyword(Node& node, std::string_view name, const JsonValue& value) {
    if (name == "type") {
      if (const auto* one = value.if_string(); one != nullptr) {
        node.types = {*one};
      } else {
        node.types = strings(value);
      }
      for (const auto& type : node.types) {
        if (std::ranges::find(kTypes, type) == kTypes.end()) {
          fail("type " + type);
        }
      }
    } else if (name == "const") {
      node.constant = value;
    } else if (name == "enum") {
      if (const auto* items = value.if_array(); items != nullptr) {
        node.enumeration = *items;
      } else {
        fail("enum");
      }
    } else if (name == "pattern") {
      compile_pattern(node, value);
    } else if (name == "required") {
      node.required = strings(value);
    } else if (name == "uniqueItems") {
      node.unique_items = value.if_bool() != nullptr && *value.if_bool();
    } else {
      return false;
    }
    return true;
  }

  [[nodiscard]] bool number_keyword(Node& node, std::string_view name, const JsonValue& value) {
    const std::array<std::pair<std::string_view, std::optional<std::int64_t>*>, 6> targets{{
        {"minLength", &node.min_length},
        {"maxLength", &node.max_length},
        {"minimum", &node.minimum},
        {"maximum", &node.maximum},
        {"minItems", &node.min_items},
        {"maxItems", &node.max_items},
    }};
    const auto* target = std::ranges::find(
        targets, name, &std::pair<std::string_view, std::optional<std::int64_t>*>::first);
    if (target == targets.end()) {
      return false;
    }
    if (const auto* number = value.if_integer(); number != nullptr) {
      *target->second = *number;
    } else {
      fail(name);
    }
    return true;
  }

  [[nodiscard]] bool list_keyword(Node& node, std::string_view name, const JsonValue& value,
                                  std::size_t depth) {
    std::vector<Index>* target = nullptr;
    if (name == "allOf") {
      target = &node.all_of;
    } else if (name == "anyOf") {
      target = &node.any_of;
    } else if (name == "oneOf") {
      target = &node.one_of;
    } else {
      return false;
    }
    const auto* items = value.if_array();
    if (items == nullptr || items->empty()) {
      fail(name);
      return true;
    }
    for (const auto& item : *items) {
      target->push_back(compile(item, depth));
    }
    return true;
  }

  [[nodiscard]] bool schema_keyword(Node& node, std::string_view name, const JsonValue& value,
                                    std::size_t depth) {
    if (name == "properties") {
      const auto* members = value.if_object();
      if (members == nullptr) {
        fail(name);
        return true;
      }
      for (const auto& member : *members) {
        node.properties.emplace(member.name, compile(member.value, depth));
      }
      return true;
    }
    if (name == "$ref") {
      node.reference = refer(value, depth);
      return true;
    }
    const std::array<std::pair<std::string_view, std::optional<Index>*>, 7> targets{{
        {"additionalProperties", &node.additional},
        {"propertyNames", &node.property_names},
        {"items", &node.items},
        {"not", &node.negated},
        {"if", &node.condition},
        {"then", &node.then_schema},
        {"else", &node.else_schema},
    }};
    const auto* target = std::ranges::find(
        targets, name, &std::pair<std::string_view, std::optional<Index>*>::first);
    if (target == targets.end()) {
      return false;
    }
    *target->second = compile(value, depth);
    return true;
  }

  // "#/$defs/<name>" only, compiled once, so a definition may refer to itself.
  [[nodiscard]] Index refer(const JsonValue& value, std::size_t depth) {
    constexpr std::string_view kPrefix = "#/$defs/";
    const auto* text = value.if_string();
    const auto* definitions = document_->find("$defs");
    if (text == nullptr || !text->starts_with(kPrefix) || definitions == nullptr) {
      fail("$ref");
      return 0;
    }
    const std::string name = text->substr(kPrefix.size());
    if (const auto known = definitions_.find(name); known != definitions_.end()) {
      return known->second;
    }
    const auto* definition = definitions->find(name);
    if (definition == nullptr) {
      fail("$ref to a definition that does not exist");
      return 0;
    }
    // compile() gives the definition the next index; a reference inside it finds it here.
    definitions_.emplace(name, nodes_.size());
    return compile(*definition, depth);
  }

  void compile_pattern(Node& node, const JsonValue& value) {
    const auto* text = value.if_string();
    if (text == nullptr) {
      fail("pattern");
      return;
    }
    try {
      node.pattern.emplace(*text, std::regex::ECMAScript | std::regex::optimize);
    } catch (const std::regex_error&) {
      fail("pattern");
    }
    if (std::ranges::find(kDecimalPatterns, *text) != kDecimalPatterns.end()) {
      node.meaning = Meaning::decimal_u64;
    } else if (text->starts_with(kTimePattern)) {
      node.meaning = Meaning::utc_time;
    }
  }

  [[nodiscard]] std::vector<std::string> strings(const JsonValue& value) {
    std::vector<std::string> result;
    const auto* items = value.if_array();
    if (items == nullptr) {
      fail("a list of texts");
      return result;
    }
    for (const auto& item : *items) {
      if (const auto* text = item.if_string(); text != nullptr) {
        result.push_back(*text);
      } else {
        fail("a list of texts");
      }
    }
    return result;
  }

  const JsonValue* document_;
  std::vector<Node> nodes_;
  std::map<std::string, Index, std::less<>> definitions_;
  std::string problem_;
};

class JsonSchema::Checker {
 public:
  Checker(const std::vector<Node>& nodes, UnknownMembers unknown)
      : nodes_(&nodes), unknown_(unknown) {}

  // The first problem below `place`, or nullopt.
  [[nodiscard]] std::optional<std::string> check(Index index, const JsonValue& value,
                                                 const std::string& place, std::size_t depth) {
    const Node& node = (*nodes_)[index];
    if (depth > kMaxDepth) {
      return at(place, "too deep");
    }
    if (node.never) {
      return at(place, "not allowed");
    }
    if (const auto problem = check_value(node, value); !problem.empty()) {
      return at(place, problem);
    }
    if (node.reference.has_value()) {
      if (auto problem = check(*node.reference, value, place, depth + 1); problem.has_value()) {
        return problem;
      }
    }
    if (auto problem = check_combined(node, value, place, depth + 1); problem.has_value()) {
      return problem;
    }
    if (const auto* object = value.if_object(); object != nullptr) {
      return check_object(node, *object, place, depth + 1);
    }
    if (const auto* array = value.if_array(); array != nullptr) {
      return check_array(node, *array, place, depth + 1);
    }
    return std::nullopt;
  }

 private:
  [[nodiscard]] static std::string at(const std::string& place, std::string_view what) {
    std::string text = place.empty() ? "the document" : place;
    text.append(": ").append(what);
    return text;
  }
  [[nodiscard]] static std::string below(const std::string& place, std::string_view name) {
    std::string text = place;
    if (!text.empty()) {
      text += '.';
    }
    return text.append(name);
  }

  [[nodiscard]] static std::string_view check_value(const Node& node, const JsonValue& value) {
    const auto matches = [kind = kind_name(value)](const std::string& type) {
      return type == kind || (type == "number" && kind == "integer");
    };
    if (!node.types.empty() && std::ranges::none_of(node.types, matches)) {
      return "type";
    }
    if (node.constant.has_value() && !(*node.constant == value)) {
      return "const";
    }
    if (!node.enumeration.empty() &&
        std::ranges::find(node.enumeration, value) == node.enumeration.end()) {
      return "enum";
    }
    if (const auto* number = value.if_integer(); number != nullptr) {
      if (node.minimum.has_value() && *number < *node.minimum) {
        return "minimum";
      }
      if (node.maximum.has_value() && *number > *node.maximum) {
        return "maximum";
      }
    }
    if (const auto* text = value.if_string(); text != nullptr) {
      return check_text(node, *text);
    }
    return {};
  }

  [[nodiscard]] static std::string_view check_text(const Node& node, const std::string& text) {
    if (node.min_length.has_value() || node.max_length.has_value()) {
      const auto length = character_count(text);
      if (length < node.min_length.value_or(0)) {
        return "minLength";
      }
      if (length > node.max_length.value_or(length)) {
        return "maxLength";
      }
    }
    if (node.pattern.has_value()) {
      if (text.size() > kMaxPatternSubject) {
        return "too long for its pattern";
      }
      if (!std::regex_search(text, *node.pattern)) {
        return "pattern";
      }
      if (node.meaning == Meaning::decimal_u64 && !evidence::parse_decimal_u64(text)) {
        return "more than 64 bits";
      }
      if (node.meaning == Meaning::utc_time && !evidence::parse_utc(text)) {
        return "no such time";
      }
    }
    return {};
  }

  [[nodiscard]] bool passes(Index index, const JsonValue& value, std::size_t depth) {
    return !check(index, value, "", depth).has_value();
  }

  [[nodiscard]] std::optional<std::string> check_combined(const Node& node, const JsonValue& value,
                                                          const std::string& place,
                                                          std::size_t depth) {
    for (const auto part : node.all_of) {
      if (auto problem = check(part, value, place, depth); problem.has_value()) {
        return problem;
      }
    }
    const auto valid = [&](Index part) { return passes(part, value, depth); };
    if (!node.any_of.empty() && std::ranges::none_of(node.any_of, valid)) {
      return at(place, "anyOf");
    }
    if (!node.one_of.empty() && std::ranges::count_if(node.one_of, valid) != 1) {
      return at(place, "oneOf");
    }
    if (node.negated.has_value() && valid(*node.negated)) {
      return at(place, "not");
    }
    if (node.condition.has_value()) {
      const auto& branch = valid(*node.condition) ? node.then_schema : node.else_schema;
      if (branch.has_value()) {
        return check(*branch, value, place, depth);
      }
    }
    return std::nullopt;
  }

  [[nodiscard]] std::optional<std::string> check_object(const Node& node, const JsonObject& object,
                                                        const std::string& place,
                                                        std::size_t depth) {
    for (const auto& name : node.required) {
      if (std::ranges::find(object, name, &evidence::JsonMember::name) == object.end()) {
        return at(below(place, name), "required");
      }
    }
    for (const auto& [name, value] : object) {
      if (node.property_names.has_value() && !passes(*node.property_names, name, depth)) {
        return at(place, "propertyNames");
      }
      const auto known = node.properties.find(name);
      if (known != node.properties.end()) {
        if (auto problem = check(known->second, value, below(place, name), depth);
            problem.has_value()) {
          return problem;
        }
        continue;
      }
      if (!node.additional.has_value()) {
        continue;
      }
      const bool closed = (*nodes_)[*node.additional].never;
      if (closed && unknown_ == UnknownMembers::tolerated) {
        continue;
      }
      // The name of an unknown member is part of the value and is not repeated.
      if (closed) {
        return at(place, "unknown member");
      }
      if (auto problem = check(*node.additional, value, below(place, "*"), depth);
          problem.has_value()) {
        return problem;
      }
    }
    return std::nullopt;
  }

  [[nodiscard]] std::optional<std::string> check_array(const Node& node, const JsonArray& array,
                                                       const std::string& place,
                                                       std::size_t depth) {
    const auto size = static_cast<std::int64_t>(array.size());
    if (size < node.min_items.value_or(0)) {
      return at(place, "minItems");
    }
    if (size > node.max_items.value_or(size)) {
      return at(place, "maxItems");
    }
    if (node.unique_items) {
      for (auto item = array.begin(); item != array.end(); ++item) {
        if (std::find(std::next(item), array.end(), *item) != array.end()) {
          return at(place, "uniqueItems");
        }
      }
    }
    if (node.items.has_value()) {
      for (const auto& item : array) {
        if (auto problem = check(*node.items, item, below(place, "[]"), depth);
            problem.has_value()) {
          return problem;
        }
      }
    }
    return std::nullopt;
  }

  const std::vector<Node>* nodes_;
  UnknownMembers unknown_;
};

VaultResult<JsonSchema> JsonSchema::compile(std::string_view document) {
  const auto parsed = evidence::parse_json(document);
  if (!parsed) {
    return VaultResult<JsonSchema>::failure(
        vault_error(VaultErrorCode::internal_error, "schema", parsed.error()));
  }
  return Compiler(parsed.value()).run();
}

std::optional<std::string> JsonSchema::check(const JsonValue& value, UnknownMembers unknown) const {
  return nodes_.empty() ? std::optional<std::string>("no schema")
                        : Checker(nodes_, unknown).check(0, value, "", 0);
}

}  // namespace agentforge::forensics::detail
