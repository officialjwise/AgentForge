# ForgeSensor transport (Phase 1D, ADR-0023): framing, protocol v1 messages, batching, reconnect
# backoff, receiver-side stream tracking and the connection interfaces. Portable: no sockets, TLS
# sessions or OS headers here; OpenSSL is used only for random identifiers in this library.

find_package(OpenSSL REQUIRED)

add_library(
  agentforge_sensor_transport STATIC
  src/backoff.cpp
  src/batcher.cpp
  src/connection.cpp
  src/frame.cpp
  src/protocol_v1.cpp
  src/stream_tracker.cpp)
add_library(agentforge::sensor_transport ALIAS agentforge_sensor_transport)
target_include_directories(
  agentforge_sensor_transport
  PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>"
  # json_text.hpp (deterministic JSON writer) is internal to the sensor library.
  PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../src")
target_compile_features(agentforge_sensor_transport PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor_transport
  PUBLIC agentforge::sensor OpenSSL::SSL OpenSSL::Crypto
  PRIVATE nlohmann_json::nlohmann_json agentforge::warnings agentforge::sanitizers)

# In-memory connections with fault controls, for the sender and receiver session tests.
add_library(agentforge_sensor_transport_testing STATIC testing/src/memory_connection.cpp)
add_library(agentforge::sensor_transport_testing ALIAS agentforge_sensor_transport_testing)
target_include_directories(agentforge_sensor_transport_testing
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/testing/include>")
target_link_libraries(
  agentforge_sensor_transport_testing
  PUBLIC agentforge::sensor_transport
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(
  forge_sensor_transport_tests
  tests/backoff_test.cpp
  tests/batcher_test.cpp
  tests/contract_fixtures_test.cpp
  tests/frame_test.cpp
  tests/memory_connection_test.cpp
  tests/protocol_v1_test.cpp
  tests/stream_tracker_test.cpp)
target_link_libraries(
  forge_sensor_transport_tests
  PRIVATE agentforge::sensor_transport_testing
          nlohmann_json::nlohmann_json
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(forge_sensor_transport_tests
                           PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_transport_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
