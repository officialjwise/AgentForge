# ForgeSensor TLS (Phase 1D, ADR-0023 decision 3): TLS 1.3 with mutual authentication over TCP,
# implementing the transport's Connection, Connector and Listener, plus the development PKI and its
# forge-dev-pki tool. POSIX sockets and files (macOS and Linux): the whole directory is exempt from
# the native-portability check.

find_package(OpenSSL REQUIRED)

add_library(
  agentforge_sensor_tls STATIC
  src/dev_pki.cpp
    src/identity.cpp
  src/key_digest.cpp
  src/openssl_errors.cpp
  src/posix_socket.cpp
  src/tls.cpp)
add_library(agentforge::sensor_tls ALIAS agentforge_sensor_tls)
target_include_directories(agentforge_sensor_tls PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_sensor_tls PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor_tls
  PUBLIC agentforge::sensor_transport agentforge::sensor OpenSSL::SSL OpenSSL::Crypto
  PRIVATE agentforge::warnings agentforge::sanitizers)

# Development PKI tool: never part of a collector or receiver deployment.
add_executable(forge_dev_pki tools/forge_dev_pki.cpp)
set_target_properties(forge_dev_pki PROPERTIES OUTPUT_NAME forge-dev-pki)
target_link_libraries(forge_dev_pki PRIVATE agentforge::sensor_tls agentforge::warnings
                                            agentforge::sanitizers)

add_executable(
  forge_sensor_tls_tests
  tests/dev_pki_test.cpp
  tests/identity_test.cpp
  tests/tls_connection_test.cpp
  tests/tls_rejection_test.cpp
  tests/tls_test_support.cpp)
target_include_directories(forge_sensor_tls_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests")
# OpenSSL (for the raw test client and certificate checks) and Threads come through sensor_tls.
target_link_libraries(forge_sensor_tls_tests PRIVATE agentforge::sensor_tls GTest::gtest_main
                                                     agentforge::warnings agentforge::sanitizers)
# The tool test runs the built forge-dev-pki.
add_dependencies(forge_sensor_tls_tests forge_dev_pki)
target_compile_definitions(forge_sensor_tls_tests
                           PRIVATE AGENTFORGE_DEV_PKI_TOOL="$<TARGET_FILE:forge_dev_pki>")

# Discovery runs at test time (not after linking), so a build never executes test binaries. Each
# test opens loopback sockets only (127.0.0.1) and writes only below a fresh temporary directory.
gtest_discover_tests(
  forge_sensor_tls_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
