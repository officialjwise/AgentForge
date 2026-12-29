# End-to-end loopback tests of Phase 1D delivery (ADR-0023): spool, sender, TLS 1.3 with mutual
# authentication on 127.0.0.1 and the development test receiver, all real, in one process; and the
# collector composition driving them from a real pipeline over the mock source. Portable
# (macOS and Linux): loopback sockets, POSIX files and a development PKI in a temporary directory.

add_executable(forge_sensor_loopback_tests tests/loopback_test.cpp)
target_link_libraries(
  forge_sensor_loopback_tests
  PRIVATE agentforge::sensor_collector
          agentforge::sensor_mock
          agentforge::sensor_sender
          agentforge::sensor_receiver
          agentforge::sensor_tls
          agentforge::sensor_spool_testing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)

target_compile_definitions(forge_sensor_loopback_tests
                           PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
# The collector test assembles a pipeline with the sensor's own test harness.
target_include_directories(forge_sensor_loopback_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests"
                                                               "${CMAKE_CURRENT_SOURCE_DIR}/../tests/unit")

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_loopback_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
