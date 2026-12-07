#include <chrono>
#include <sstream>
#include <streambuf>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/normalized_event.hpp"

namespace agentforge::sensor {
namespace {

std::vector<NormalizedEvent> events(std::size_t count) {
  std::vector<NormalizedEvent> result(count);
  for (std::size_t index = 0; index < count; ++index) {
    result[index].event.process.pid = static_cast<std::uint32_t>(index + 1);
    result[index].event.sequence = index + 1;
    result[index].event.schema_minor = 1;
  }
  return result;
}

Deadline soon() { return std::chrono::steady_clock::now() + std::chrono::milliseconds{100}; }

TEST(InMemorySink, StoresUpToItsLimit) {
  InMemorySink sink(3);
  const auto batch = events(2);
  ASSERT_TRUE(sink.submit(batch).has_value());
  const auto second = sink.submit(batch);
  ASSERT_TRUE(second.has_value());
  EXPECT_EQ(second.value().accepted, 1U);
  EXPECT_EQ(sink.size(), 3U);
  EXPECT_EQ(sink.events().back().event.process.pid, 1U);
  EXPECT_TRUE(sink.flush(soon()).has_value());
}

TEST(JsonLinesSink, WritesOneLinePerEvent) {
  std::ostringstream output;
  JsonLinesSink sink(output);
  const auto batch = events(3);
  const auto ack = sink.submit(batch);
  ASSERT_TRUE(ack.has_value());
  EXPECT_EQ(ack.value().accepted, 3U);
  ASSERT_TRUE(sink.flush(soon()).has_value());
  const std::string text = output.str();
  EXPECT_EQ(std::count(text.begin(), text.end(), '\n'), 3);
  EXPECT_EQ(text.substr(0, text.find('\n')), to_json_line(batch.front()));
}

// A stream buffer that accepts `room` bytes and then fails.
class LimitedBuffer : public std::streambuf {
 public:
  explicit LimitedBuffer(std::size_t room) : room_(room) {}

 protected:
  int_type overflow(int_type character) override {
    if (room_ == 0) {
      return traits_type::eof();
    }
    --room_;
    return traits_type::not_eof(character);
  }

 private:
  std::size_t room_;
};

TEST(JsonLinesSink, ReportsPartialAndFailedWrites) {
  const auto batch = events(3);
  const std::size_t one_line = to_json_line(batch.front()).size() + 1;

  LimitedBuffer partial_buffer(one_line + 5);
  std::ostream partial_stream(&partial_buffer);
  JsonLinesSink partial(partial_stream);
  const auto ack = partial.submit(batch);
  ASSERT_TRUE(ack.has_value());
  EXPECT_EQ(ack.value().accepted, 1U);

  LimitedBuffer full_buffer(0);
  std::ostream failed_stream(&full_buffer);
  JsonLinesSink failed(failed_stream);
  const auto error = failed.submit(batch);
  ASSERT_FALSE(error.has_value());
  EXPECT_EQ(error.error().code, ErrorCode::io_error);
  EXPECT_FALSE(failed.flush(soon()).has_value());
}

TEST(CountingSink, Counts) {
  CountingSink sink;
  const auto batch = events(5);
  ASSERT_TRUE(sink.submit(batch).has_value());
  ASSERT_TRUE(sink.submit(std::span(batch).first(2)).has_value());
  EXPECT_EQ(sink.count(), 7U);
}

}  // namespace
}  // namespace agentforge::sensor
