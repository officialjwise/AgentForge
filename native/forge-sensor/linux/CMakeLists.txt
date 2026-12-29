# ForgeSensor Linux adapter (Phase 1B). Linux only; excluded from the portability check.
#
# - agentforge_sensor_linux: Linux clock and capability reading. Needs no libbpf, so it builds and
#   its tests run in every Linux preset (ci-linux, asan, tsan, ...).
# - agentforge_sensor_ebpf, forge_sensor_smoke, forge_sensor_ebpf_tests: the libbpf source, the lab
#   harness and its non-privileged tests. Only with AGENTFORGE_ENABLE_EBPF=ON (linux-integration).

add_library(agentforge_sensor_linux STATIC src/capabilities.cpp src/cgroup_paths.cpp src/linux_clock.cpp)
add_library(agentforge::sensor_linux ALIAS agentforge_sensor_linux)
target_include_directories(agentforge_sensor_linux PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_link_libraries(
  agentforge_sensor_linux
  PUBLIC agentforge::sensor
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(forge_sensor_linux_tests tests/capabilities_test.cpp tests/cgroup_paths_test.cpp tests/linux_clock_test.cpp)
target_link_libraries(forge_sensor_linux_tests PRIVATE agentforge::sensor_linux GTest::gtest_main agentforge::warnings
                                                       agentforge::sanitizers)
gtest_discover_tests(
  forge_sensor_linux_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS linux TIMEOUT 120)

# Synthetic workload of the Phase 1C lab run and owner demonstration: exact file system calls in
# one synthetic directory and loopback TCP connections. It needs no libbpf and no privilege.
add_executable(af_lab_workload tools/af_lab_workload.cpp)
# Header only from tools/ (control_pacing.hpp). It links no library of the sensor: every shared library
# it loaded would be one more file open of the observed workload.
target_include_directories(af_lab_workload PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tools")
target_link_libraries(af_lab_workload PRIVATE nlohmann_json::nlohmann_json Threads::Threads agentforge::warnings
                                              agentforge::sanitizers)
agentforge_add_ledger_test(
  NAME sensor_lab_workload_test
  SCENARIOS 1 2 3 4 5
  LABELS linux
  COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/lab-workload.test.sh" "$<TARGET_FILE:af_lab_workload>")

# The program W-exec spawns (1D-P, P-k): static, so that it opens no library. No sanitizers, which
# cannot be linked statically.
add_executable(af_exit0 tools/af_exit0.cpp)
target_link_libraries(af_exit0 PRIVATE agentforge::warnings)
target_link_options(af_exit0 PRIVATE -static)

if(NOT AGENTFORGE_ENABLE_EBPF)
  return()
endif()

add_library(agentforge_sensor_ebpf STATIC src/libbpf_process_source.cpp src/libbpf_log.cpp src/process_skeleton.cpp
                                          src/group_skeletons.cpp)
add_library(agentforge::sensor_ebpf ALIAS agentforge_sensor_ebpf)
target_include_directories(agentforge_sensor_ebpf PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_include_directories(agentforge_sensor_ebpf SYSTEM PUBLIC ${AGENTFORGE_LIBBPF_INCLUDE_DIRS})
target_link_libraries(
  agentforge_sensor_ebpf
  PUBLIC agentforge::sensor_linux ${AGENTFORGE_LIBBPF_LINK_LIBRARIES}
  PRIVATE agentforge::sensor_bpf_skeleton agentforge::warnings agentforge::sanitizers)

add_executable(forge_sensor_smoke tools/forge_sensor_smoke.cpp)
target_link_libraries(forge_sensor_smoke PRIVATE agentforge::sensor_ebpf agentforge::sensor_labcheck agentforge::sensor_collector nlohmann_json::nlohmann_json
                                                 agentforge::warnings agentforge::sanitizers)
target_compile_definitions(forge_sensor_smoke PRIVATE AGENTFORGE_BPFTOOL_VERSION="${AGENTFORGE_BPFTOOL_VERSION}")

add_executable(forge_sensor_ebpf_tests tests/bpf_handles_test.cpp tests/libbpf_process_source_test.cpp)
target_link_libraries(forge_sensor_ebpf_tests PRIVATE agentforge::sensor_ebpf GTest::gtest_main agentforge::warnings
                                                      agentforge::sanitizers)
target_compile_definitions(forge_sensor_ebpf_tests
                           PRIVATE AGENTFORGE_BPF_ATTACH_PROBE_OBJECT="${AGENTFORGE_BPF_ATTACH_PROBE_OBJECT}")
gtest_discover_tests(
  forge_sensor_ebpf_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS ebpf TIMEOUT 120)
