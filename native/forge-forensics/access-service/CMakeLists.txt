# forge-accessd (ADR-0040 section 12.5): a vault process that stays open and answers signed access
# requests over a local socket. The service is library code against LocalListener and
# LocalConnection, so it is tested without a socket; the socket itself is in ../posix.

add_library(agentforge_forge_access_service STATIC src/access_frame.cpp src/access_service.cpp
                                                   src/accessd_tool.cpp)
add_library(agentforge::forge_access_service ALIAS agentforge_forge_access_service)
target_include_directories(agentforge_forge_access_service
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/src>")
target_link_libraries(
  agentforge_forge_access_service
  PUBLIC agentforge::forge_forensics agentforge::forge_evidence_tool
  PRIVATE agentforge::forge_forensics_tooling agentforge::warnings agentforge::sanitizers)

# The Unix domain socket, apart from the rest so that nothing else depends on sockets.
add_library(agentforge_forge_access_socket STATIC ../posix/src/local_socket.cpp)
add_library(agentforge::forge_access_socket ALIAS agentforge_forge_access_socket)
target_link_libraries(
  agentforge_forge_access_socket
  PUBLIC agentforge::forge_access_service
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(forge_accessd tools/forge_accessd.cpp)
set_target_properties(forge_accessd PROPERTIES OUTPUT_NAME forge-accessd)
target_link_libraries(
  forge_accessd PRIVATE agentforge::forge_access_socket agentforge::forge_forensics_tooling
                        agentforge::warnings agentforge::sanitizers)

# A synthetic control plane that signs requests with a test key, for trials and measurements.
add_executable(forge_access_test_client tools/forge_access_test_client.cpp)
set_target_properties(forge_access_test_client PROPERTIES OUTPUT_NAME forge-access-test-client)
target_link_libraries(
  forge_access_test_client
  PRIVATE agentforge::forge_forensics agentforge::forge_forensics_tooling
          agentforge::evidence_testing agentforge::warnings agentforge::sanitizers)

add_executable(forge_access_service_tests tests/access_frame_test.cpp tests/access_service_test.cpp
                                          tests/local_socket_test.cpp)
target_include_directories(
  forge_access_service_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests"
                                     "${CMAKE_CURRENT_SOURCE_DIR}/../src")
target_link_libraries(
  forge_access_service_tests
  PRIVATE agentforge::forge_access_socket
          agentforge::forge_forensics_tooling
          agentforge::forge_forensics_testing
          agentforge::evidence_testing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(
  forge_access_service_tests
  PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
gtest_discover_tests(
  forge_access_service_tests
  TEST_PREFIX "AccessService."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
