#include "agentforge/sensor/receiver/enrollment.hpp"

#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "strict_reader.hpp"

namespace agentforge::sensor::receiver {
namespace {

Result<Enrollment> invalid(std::string message) {
  return fail<Enrollment>(ErrorCode::invalid_argument, "enrollment: " + std::move(message));
}

}  // namespace

Result<Enrollment> Enrollment::parse(std::string_view text) {
  if (text.size() > kMaxFileBytes) {
    return invalid("the file is larger than 2 MiB");
  }
  auto parsed = transport::detail::parse_object(text);
  if (!parsed) {
    return invalid(parsed.error().message);
  }
  transport::detail::Fields fields(parsed.value(), "");
  const std::string format = fields.string("format", transport::detail::any_string);
  if (fields.ok() && format != kFormat) {
    fields.fail("format is not " + std::string(kFormat));
  }
  fields.integer("version", kVersion, kVersion);
  std::vector<std::string> ids;
  if (const auto* collectors = fields.member("collectors"); collectors != nullptr && fields.ok()) {
    if (!collectors->is_array() || collectors->size() > kMaxCollectors) {
      fields.fail("collectors must be an array of at most 10000 collector IDs");
    } else {
      for (const auto& item : *collectors) {
        const auto* id = item.get_ptr<const transport::detail::Json::string_t*>();
        if (id == nullptr) {
          fields.fail("collectors[] is not a string");
          break;
        }
        ids.push_back(*id);
      }
    }
  }
  fields.finish();
  if (!fields.ok()) {
    return invalid(fields.error().message);
  }
  return from_ids(ids);
}

Result<Enrollment> Enrollment::from_ids(const std::vector<std::string>& ids) {
  if (ids.size() > kMaxCollectors) {
    return invalid("more than 10000 collector IDs");
  }
  Enrollment enrollment;
  for (std::size_t index = 0; index < ids.size(); ++index) {
    const std::string& id = ids[index];
    // An invalid ID is not echoed: it could hold control characters.
    if (!transport::detail::valid_identifier(id)) {
      return invalid("collectors[" + std::to_string(index) +
                     "] does not match ^[A-Za-z0-9._-]{1,128}$");
    }
    if (!enrollment.ids_.insert(id).second) {
      return invalid("collector ID '" + id + "' is listed twice");
    }
  }
  return Result<Enrollment>::success(std::move(enrollment));
}

bool Enrollment::contains(std::string_view collector_id) const {
  return ids_.find(collector_id) != ids_.end();
}

}  // namespace agentforge::sensor::receiver
