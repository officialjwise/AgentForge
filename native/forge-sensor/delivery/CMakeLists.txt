# ForgeSensor delivery output (Phase 1D, ADR-0023): the collector side between the pipeline and the
# spool. SpoolSink batches the pipeline's events and stores the batches in the durable spool; the
# stream epoch store keeps stream epochs from repeating across restarts (S-8); DeliveryHealth
# reports spool and transport state into health 1.3. Portable: no sockets, TLS or OS headers; the
# sender and receiver live elsewhere. Off unless configuration 1.3 has spool and delivery sections.

add_library(
  agentforge_sensor_delivery STATIC
  src/delivery_config.cpp
  src/delivery_health.cpp
  src/delivery_output.cpp
  src/spool_signal.cpp
  src/spool_sink.cpp
  src/stream_epoch_store.cpp
  src/transport_state.cpp)
add_library(agentforge::sensor_delivery ALIAS agentforge_sensor_delivery)
target_include_directories(agentforge_sensor_delivery
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_sensor_delivery PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor_delivery
  PUBLIC agentforge::sensor agentforge::sensor_spool agentforge::sensor_transport
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(
  forge_sensor_delivery_tests
  tests/delivery_config_test.cpp
  tests/delivery_health_test.cpp
  tests/delivery_pipeline_test.cpp
  tests/spool_signal_test.cpp
  tests/spool_sink_test.cpp
  tests/stream_epoch_store_test.cpp)
target_link_libraries(
  forge_sensor_delivery_tests
  PRIVATE agentforge::sensor_delivery
          agentforge::sensor_spool_testing
          agentforge::sensor_mock
          nlohmann_json::nlohmann_json
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(forge_sensor_delivery_tests
                           PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
# The end-to-end test assembles a pipeline with the sensor's own test harness.
target_include_directories(forge_sensor_delivery_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests"
                                                               "${CMAKE_CURRENT_SOURCE_DIR}/../tests/unit")

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_delivery_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
