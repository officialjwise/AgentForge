# ForgeSensor collector delivery composition (Phase 1D, ADR-0023 decisions 4, 5 and 12): the
# delivery output (stream epochs, encrypted spool, SpoolSink), the sender and its TLS connector in
# one process, with the bridge that wakes the sender and publishes its status to health. Portable:
# POSIX sockets and OpenSSL through the TLS library; tested with the in-memory network and, end to
# end over TLS, in loopback/.

add_library(agentforge_sensor_collector STATIC src/delivery_runtime.cpp)
add_library(agentforge::sensor_collector ALIAS agentforge_sensor_collector)
target_include_directories(agentforge_sensor_collector
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_sensor_collector PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor_collector
  PUBLIC agentforge::sensor_delivery agentforge::sensor_sender agentforge::sensor_tls
         Threads::Threads
  PRIVATE agentforge::warnings agentforge::sanitizers)

# A test tool, never a product collector: the mock source through the delivery composition, for
# loopback runs and process-level crash tests (tests/collector_crash_test.sh).
add_executable(forge_sensor_mock_collector tools/forge_sensor_mock_collector.cpp)
set_target_properties(forge_sensor_mock_collector PROPERTIES OUTPUT_NAME forge-sensor-mock-collector)
target_link_libraries(
  forge_sensor_mock_collector
  PRIVATE agentforge::sensor_collector agentforge::sensor_mock nlohmann_json::nlohmann_json
          agentforge::warnings agentforge::sanitizers)

add_executable(forge_sensor_collector_tests tests/delivery_runtime_test.cpp)
target_link_libraries(
  forge_sensor_collector_tests
  PRIVATE agentforge::sensor_collector
          agentforge::sensor_receiver
          agentforge::sensor_transport_testing
          agentforge::sensor_spool_testing
          agentforge::sensor_mock
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(forge_sensor_collector_tests
                           PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
# The end-to-end tests assemble a pipeline with the sensor's own test harness.
target_include_directories(forge_sensor_collector_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests"
                                                                "${CMAKE_CURRENT_SOURCE_DIR}/../tests/unit")

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_collector_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)

# Process-level crash tests with the real binaries over TLS on 127.0.0.1: a receiver that exits
# between store and ACK, a collector killed with SIGKILL and restarted, and scenario C1 (a known
# persisted backlog established by the independent spool audit, then SIGKILL; needs bash and
# python3). Run through the scenario ledger (cmake/AgentForgeLedgerTest.cmake): C1's negative
# self-tests N1 to N3 are scenarios of their own.
agentforge_add_ledger_test(
  NAME forge_sensor_collector_crash_test
  SCENARIOS A B C1-backlog C1-N2 C1-N3 C1-recovery C1-N1
  COMMAND
    bash "${CMAKE_CURRENT_SOURCE_DIR}/tests/collector_crash_test.sh"
    "$<TARGET_FILE:forge_sensor_mock_collector>" "$<TARGET_FILE:forge_sensor_test_receiver>"
    "$<TARGET_FILE:forge_dev_pki>"
    "${PROJECT_SOURCE_DIR}/packages/contracts/fixtures/sensor/process-exec-exit.synthetic.v1.jsonl"
    "$<TARGET_FILE:forge_sensor_spool_audit>")

# The lab harness's delivery steps (tests/lab/delivery-lib.sh) with the mock collector standing in
# for the privileged loader: reconciliation, receiver outage, restart and cleanup (needs bash, jq).
# Run through the scenario ledger: an unclosed here-document once let scenarios D to H go unrun
# while the test still passed.
agentforge_add_ledger_test(
  NAME forge_sensor_lab_delivery_lib_test
  SCENARIOS A B C D E F G H
  COMMAND
    bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/delivery-lib.test.sh"
    "$<TARGET_FILE:forge_sensor_mock_collector>" "$<TARGET_FILE:forge_sensor_test_receiver>"
    "$<TARGET_FILE:forge_sensor_receiver_export>" "$<TARGET_FILE:forge_dev_pki>"
    "${PROJECT_SOURCE_DIR}/packages/contracts/fixtures/sensor/process-exec-exit.synthetic.v1.jsonl")

# The corrected harness (tests/lab/revalidate-preserved-run.sh), DEC-1D-59 and DEC-1D-78. Copies of
# each run pass against their own profile, and mutated copies fail the check the mutation breaks,
# the workload defects of DC-SEN-043 included (needs bash, jq, python3).
#   - The six preserved live runs, which are private (DEC-1D-78, option A), read from
#     AGENTFORGE_PRIVATE_EVIDENCE with every digest checked, the loader logs included. Without the
#     variable the test is Skipped (exit 77, MAY_SKIP), never Passed; with
#     AGENTFORGE_REQUIRE_LOCAL_EVIDENCE=1 it fails instead. CI accepts exactly this skip and the
#     one below (scripts/testing/check-ctest-skips.py).
#   - Synthetic smoke, signal and restart runs generated at test time (tests/lab/synthetic-run.py):
#     the same checks in public, with no recorded data.
agentforge_add_ledger_test(
  NAME forge_sensor_lab_revalidate_preserved_runs_test
  MAY_SKIP
  SCENARIOS originals-before positive negative workload-defects wrong-profile local-only
    originals-after
  COMMAND
    bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/revalidate-preserved-runs.test.sh"
    "$<TARGET_FILE:forge_sensor_lab_check>" --private)
agentforge_add_ledger_test(
  NAME forge_sensor_lab_revalidate_fixture_runs_test
  SCENARIOS originals-before positive negative workload-defects wrong-profile local-only
    originals-after
  COMMAND
    bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/revalidate-preserved-runs.test.sh"
    "$<TARGET_FILE:forge_sensor_lab_check>" --fixtures)

# The lab harness's verdict helpers (tests/lab/delivery-health.test.sh; DC-SEN-039), on synthetic
# health streams and runs, and, privately, on the preserved live run 5 (spool full) read from
# AGENTFORGE_PRIVATE_EVIDENCE, Skipped without it as above (needs bash, jq, python3).
agentforge_add_ledger_test(
  NAME forge_sensor_lab_delivery_health_test
  SCENARIOS A B C D E
  COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/delivery-health.test.sh")
agentforge_add_ledger_test(
  NAME forge_sensor_lab_delivery_health_run5_test
  MAY_SKIP
  SCENARIOS A B C D E
  COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/delivery-health.test.sh" --preserved-run5)

# The lab's pause and clock guard (tests/lab/clock-guard.py; DC-SEN-049), with fake VBoxManage and
# ssh commands and synthetic snapshots: no lab, no VM (needs bash, jq, python3).
agentforge_add_ledger_test(
  NAME forge_sensor_lab_clock_guard_test
  SCENARIOS 1 2 3 4 5 6 7 8 9
  COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/clock-guard.test.sh")

# The lab's toolchain record (tests/lab/toolchain-record.py; 1D-P plan section 14): the record's
# form off the lab and its comparison on synthetic records (needs bash, jq, python3).
agentforge_add_ledger_test(
  NAME forge_sensor_lab_toolchain_record_test
  SCENARIOS 1 2 3
  COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/toolchain-record.test.sh")

# The capacity workloads (tools/posix/af_capacity_workload.cpp, P-k) run at low rates on this host, and
# their manifests reconciled with events synthesized from them; no sensor is involved.
# The same condition defines af_capacity_workload (../CMakeLists.txt), after this directory.
if(UNIX)
  agentforge_add_ledger_test(
    NAME forge_sensor_lab_capacity_workload_test
    SCENARIOS 1 2 3 4 5
    COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/capacity-workload.test.sh"
            "$<TARGET_FILE:af_capacity_workload>")
endif()

# Ground-truth manifests and their count-level reconciliation (tests/lab/ground-truth.py;
# capacity methodology section 4, prerequisite P-e), on synthetic manifests and events (needs
# bash, jq, python3).
agentforge_add_ledger_test(
  NAME forge_sensor_lab_ground_truth_test
  SCENARIOS 1 2 3 4 5 6 7
  COMMAND bash "${CMAKE_CURRENT_SOURCE_DIR}/../tests/lab/ground-truth.test.sh")
