# ForgeSensor sender (Phase 1D, ADR-0023 decisions 4 and 5): drains the encrypted spool to a
# receiver with transport protocol v1. Portable: written against transport::Connector and
# Connection only; tested with the in-memory network and a scripted receiver.

add_library(agentforge_sensor_sender STATIC src/sender.cpp src/latency_window.cpp)
add_library(agentforge::sensor_sender ALIAS agentforge_sensor_sender)
target_include_directories(agentforge_sensor_sender
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_sensor_sender PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor_sender
  PUBLIC agentforge::sensor_transport agentforge::sensor_spool Threads::Threads
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(forge_sensor_sender_tests tests/sender_test.cpp tests/latency_window_test.cpp)
target_link_libraries(
  forge_sensor_sender_tests
  PRIVATE agentforge::sensor_sender
          agentforge::sensor_transport_testing
          agentforge::sensor_spool_testing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_sender_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
