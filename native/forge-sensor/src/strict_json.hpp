#pragma once

// Internal: strict JSON parsing helpers shared by the fixture and configuration readers.

#include <functional>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace agentforge::sensor::detail {

using Json = nlohmann::json;

// Duplicate keys: nlohmann-json keeps the last value silently, so they are tracked while parsing.

class DuplicateKeyTracker {
 public:
  bool on_event(Json::parse_event_t event, const Json& parsed) {
    switch (event) {
      case Json::parse_event_t::object_start:
        frames_.push_back(Frame{true, {}, {}});
        break;
      case Json::parse_event_t::array_start:
        frames_.push_back(Frame{false, {}, {}});
        break;
      case Json::parse_event_t::object_end:
      case Json::parse_event_t::array_end:
        if (!frames_.empty()) {
          frames_.pop_back();
        }
        break;
      case Json::parse_event_t::key:
        on_key(parsed);
        break;
      case Json::parse_event_t::value:
        break;
    }
    return true;
  }

  [[nodiscard]] const std::optional<std::string>& duplicate() const noexcept { return duplicate_; }

 private:
  struct Frame {
    bool is_object;
    std::set<std::string, std::less<>> keys;
    std::string current_key;
  };

  void on_key(const Json& parsed) {
    const auto* key = parsed.get_ptr<const Json::string_t*>();
    if (key == nullptr || frames_.empty() || !frames_.back().is_object) {
      return;
    }
    auto& frame = frames_.back();
    if (!frame.keys.insert(*key).second && !duplicate_.has_value()) {
      duplicate_ = path_to(*key);
    }
    frame.current_key = *key;
  }

  // Dotted path of the key; array levels are written as "[]".
  [[nodiscard]] std::string path_to(const std::string& leaf) const {
    std::string path;
    for (std::size_t index = 0; index + 1 < frames_.size(); ++index) {
      path += frames_[index].is_object ? frames_[index].current_key : std::string{"[]"};
      path += '.';
    }
    return path + leaf;
  }

  std::vector<Frame> frames_;
  std::optional<std::string> duplicate_;
};

}  // namespace agentforge::sensor::detail
