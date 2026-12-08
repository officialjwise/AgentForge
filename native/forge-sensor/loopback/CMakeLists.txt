# End-to-end loopback tests of Phase 1D delivery (ADR-0023): spool, sender, TLS 1.3 with mutual
# authentication on 127.0.0.1 and the development test receiver, all real, in one process. Portable
# (macOS and Linux): loopback sockets, POSIX files and a development PKI in a temporary directory.

add_executable(forge_sensor_loopback_tests tests/loopback_test.cpp)
target_link_libraries(
  forge_sensor_loopback_tests
  PRIVATE agentforge::sensor_sender
          agentforge::sensor_receiver
          agentforge::sensor_tls
          agentforge::sensor_spool
          agentforge::sensor_transport
          agentforge::sensor
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_loopback_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
