# Development (loopback test) receiver of the ForgeSensor transport protocol v1 (Phase 1D,
# ADR-0023 decisions 4, 5 and 13): session handler, durable batch log, enrollment file, server loop
# and the forge-sensor-test-receiver command line as library code. Portable: written against
# transport::Listener and transport::Connection, tested with the in-memory connections. The
# executable adds only the TLS listener (tools/). Not an ingestion endpoint (2B).

add_library(
  agentforge_sensor_receiver STATIC
  src/batch_store.cpp
  src/connection_io.cpp
  src/enrollment.cpp
  src/files.cpp
  src/log_export.cpp
  src/receiver.cpp
  src/session.cpp
  src/tool.cpp)
add_library(agentforge::sensor_receiver ALIAS agentforge_sensor_receiver)
target_include_directories(
  agentforge_sensor_receiver
  PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>"
  # strict_reader.hpp (strict JSON reading and identifier rules) is internal to the transport
  # library; the receiver reads its enrollment file with the same rules.
  PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../transport/src")
target_compile_features(agentforge_sensor_receiver PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor_receiver
  PUBLIC agentforge::sensor_transport agentforge::sensor_spool agentforge::sensor
  PRIVATE OpenSSL::Crypto nlohmann_json::nlohmann_json agentforge::warnings agentforge::sanitizers)

# The executable: the library's tool_main() with the TLS 1.3 listener (tools/).
add_executable(forge_sensor_test_receiver tools/forge_sensor_test_receiver.cpp)
set_target_properties(forge_sensor_test_receiver PROPERTIES OUTPUT_NAME forge-sensor-test-receiver)
target_link_libraries(forge_sensor_test_receiver PRIVATE agentforge::sensor_receiver
                                                         agentforge::sensor_tls agentforge::warnings
                                                         agentforge::sanitizers)

# Reads a stopped receiver's batch log back for the lab checker (receiver/log_export.hpp).
add_executable(forge_sensor_receiver_export tools/forge_sensor_receiver_export.cpp)
set_target_properties(forge_sensor_receiver_export PROPERTIES OUTPUT_NAME
                                                              forge-sensor-receiver-export)
target_link_libraries(forge_sensor_receiver_export PRIVATE agentforge::sensor_receiver
                                                           agentforge::warnings agentforge::sanitizers)

add_executable(
  forge_sensor_receiver_tests
  tests/batch_store_test.cpp
  tests/enrollment_test.cpp
  tests/log_export_test.cpp
  tests/receiver_test.cpp
  tests/session_test.cpp
  tests/tool_test.cpp)
target_link_libraries(
  forge_sensor_receiver_tests
  PRIVATE agentforge::sensor_receiver
          agentforge::sensor_transport_testing
          agentforge::sensor_spool_testing
          agentforge::sensor
          nlohmann_json::nlohmann_json
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_receiver_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
