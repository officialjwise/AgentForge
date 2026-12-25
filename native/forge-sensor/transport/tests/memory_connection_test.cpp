#include "agentforge/sensor/transport/testing/memory_connection.hpp"

#include <array>
#include <chrono>
#include <cstdint>
#include <string>
#include <thread>
#include <vector>

#include <gtest/gtest.h>

namespace agentforge::sensor::transport::testing {
namespace {

using std::chrono::milliseconds;

std::vector<std::uint8_t> bytes_of(const std::string& text) { return {text.begin(), text.end()}; }

std::string read_text(Connection& connection, std::size_t count) {
  std::string text;
  std::array<std::uint8_t, 64> buffer{};
  while (text.size() < count) {
    auto read = connection.read_some(buffer, milliseconds(1000));
    if (!read || read.value() == 0) {
      break;
    }
    text.append(buffer.begin(), buffer.begin() + static_cast<std::ptrdiff_t>(read.value()));
  }
  return text;
}

TEST(MemoryConnection, CarriesBytesBothWaysAndReportsIdentities) {
  auto pair = make_memory_connection_pair("collector-1", "receiver.test");
  EXPECT_EQ(pair.server->peer_identity(), "collector-1");
  EXPECT_EQ(pair.client->peer_identity(), "receiver.test");
  ASSERT_TRUE(pair.client->write_all(bytes_of("hello"), milliseconds(100)));
  EXPECT_EQ(read_text(*pair.server, 5), "hello");
  ASSERT_TRUE(pair.server->write_all(bytes_of("ack"), milliseconds(100)));
  EXPECT_EQ(read_text(*pair.client, 3), "ack");
}

TEST(MemoryConnection, AReadTimeoutReturnsNothing) {
  auto pair = make_memory_connection_pair("collector-1");
  std::array<std::uint8_t, 8> buffer{};
  auto read = pair.server->read_some(buffer, milliseconds(5));
  ASSERT_TRUE(read);
  EXPECT_EQ(read.value(), 0U);
}

TEST(MemoryConnection, ThePeerSeesClosedAfterTheLastByte) {
  auto pair = make_memory_connection_pair("collector-1");
  ASSERT_TRUE(pair.client->write_all(bytes_of("bye"), milliseconds(100)));
  pair.client->close();
  EXPECT_EQ(read_text(*pair.server, 3), "bye");
  std::array<std::uint8_t, 8> buffer{};
  auto read = pair.server->read_some(buffer, milliseconds(5));
  ASSERT_FALSE(read);
  EXPECT_EQ(read.error().code, ConnectionErrorCode::closed);
  auto write = pair.server->write_all(bytes_of("late"), milliseconds(5));
  ASSERT_FALSE(write);
  EXPECT_EQ(write.error().code, ConnectionErrorCode::network);
}

TEST(MemoryConnection, ASeveredLinkFailsBothEnds) {
  auto pair = make_memory_connection_pair("collector-1");
  pair.link->sever();
  std::array<std::uint8_t, 8> buffer{};
  auto read = pair.server->read_some(buffer, milliseconds(5));
  ASSERT_FALSE(read);
  EXPECT_EQ(read.error().code, ConnectionErrorCode::network);
  auto write = pair.client->write_all(bytes_of("x"), milliseconds(5));
  ASSERT_FALSE(write);
  EXPECT_EQ(write.error().code, ConnectionErrorCode::network);
}

TEST(MemoryConnection, AWriterWaitsForASlowReaderAndTimesOut) {
  auto pair = make_memory_connection_pair("collector-1", "receiver.test", 4);
  auto write = pair.client->write_all(bytes_of("12345678"), milliseconds(20));
  ASSERT_FALSE(write);
  EXPECT_EQ(write.error().code, ConnectionErrorCode::timed_out);
  EXPECT_EQ(pair.link->client_to_server_bytes(), 4U);

  auto fresh = make_memory_connection_pair("collector-1", "receiver.test", 4);
  std::thread reader([&fresh] { EXPECT_EQ(read_text(*fresh.server, 8), "12345678"); });
  EXPECT_TRUE(fresh.client->write_all(bytes_of("12345678"), milliseconds(1000)));
  reader.join();
}

TEST(MemoryConnection, CloseWakesABlockedReader) {
  auto pair = make_memory_connection_pair("collector-1");
  std::thread closer([&pair] {
    std::this_thread::sleep_for(milliseconds(10));
    pair.server->close();
  });
  std::array<std::uint8_t, 8> buffer{};
  auto read = pair.server->read_some(buffer, milliseconds(5000));
  closer.join();
  ASSERT_FALSE(read);
  EXPECT_EQ(read.error().code, ConnectionErrorCode::shut_down);
}

TEST(MemoryNetwork, ConnectsRefusesAndChangesIdentity) {
  MemoryNetwork network("collector-1");
  auto connector = network.connector();
  auto listener = network.listener();
  auto none = listener->accept(milliseconds(1));
  ASSERT_TRUE(none);
  EXPECT_EQ(none.value(), nullptr);

  auto client = connector->connect(milliseconds(100));
  ASSERT_TRUE(client);
  auto server = listener->accept(milliseconds(100));
  ASSERT_TRUE(server);
  ASSERT_NE(server.value(), nullptr);
  EXPECT_EQ(server.value()->peer_identity(), "collector-1");
  EXPECT_EQ(network.connections(), 1U);

  network.refuse_connections(true);
  auto refused = connector->connect(milliseconds(100));
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, ConnectionErrorCode::network);
  network.refuse_connections(false);

  network.set_collector_identity("collector-2");
  ASSERT_TRUE(connector->connect(milliseconds(100)));
  auto second = listener->accept(milliseconds(100));
  ASSERT_TRUE(second);
  EXPECT_EQ(second.value()->peer_identity(), "collector-2");
  EXPECT_EQ(second.value()->peer_key_sha256(), "");

  network.set_collector_key("key-2");
  ASSERT_TRUE(connector->connect(milliseconds(100)));
  auto third = listener->accept(milliseconds(100));
  ASSERT_TRUE(third);
  EXPECT_EQ(third.value()->peer_key_sha256(), "key-2");

  listener->close();
  auto closed = listener->accept(milliseconds(1));
  ASSERT_FALSE(closed);
  EXPECT_EQ(closed.error().code, ConnectionErrorCode::shut_down);
}

TEST(ConnectionErrorCode, NamesAreStable) {
  EXPECT_EQ(to_string(ConnectionErrorCode::closed), "closed");
  EXPECT_EQ(to_string(ConnectionErrorCode::identity), "identity");
  EXPECT_EQ(to_string(ConnectionErrorCode::shut_down), "shut_down");
}

}  // namespace
}  // namespace agentforge::sensor::transport::testing
