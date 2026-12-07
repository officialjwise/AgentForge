# AgentForge native build (C++20). Use the presets in CMakePresets.json; see DEVELOPMENT.md.
cmake_minimum_required(VERSION 3.28)

# Native builds never run as root. Checked before project() so that the vcpkg toolchain installs
# nothing as root either. Skipped where `id` does not exist.
execute_process(
  COMMAND id -u
  OUTPUT_VARIABLE _agentforge_uid
  OUTPUT_STRIP_TRAILING_WHITESPACE
  RESULT_VARIABLE _agentforge_id_result
  ERROR_QUIET)
if(_agentforge_id_result EQUAL 0 AND _agentforge_uid STREQUAL "0")
  message(FATAL_ERROR "Refusing to configure as root. Build AgentForge native code as a normal user.")
endif()

project(
  agentforge
  VERSION 0.1.0
  DESCRIPTION "AgentForge native components"
  LANGUAGES CXX)

if(PROJECT_SOURCE_DIR STREQUAL PROJECT_BINARY_DIR)
  message(FATAL_ERROR "In-source builds are not supported. Use a preset, for example: cmake --preset dev")
endif()

option(AGENTFORGE_WERROR "Treat compiler warnings as errors (ON in CI)" OFF)
set(AGENTFORGE_SANITIZE
    ""
    CACHE STRING "Sanitizers: empty, 'address;undefined' or 'thread'")
set_property(CACHE AGENTFORGE_SANITIZE PROPERTY STRINGS "" "address;undefined" "thread")
option(AGENTFORGE_ENABLE_EBPF "Check eBPF build prerequisites (Linux only; Phase 0B adds no BPF targets)" OFF)
option(AGENTFORGE_ENABLE_FUZZING "Build fuzz targets (the first arrives in Phase 1A)" OFF)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

list(APPEND CMAKE_MODULE_PATH "${PROJECT_SOURCE_DIR}/cmake")
include(AgentForgeBuildOptions)

if(AGENTFORGE_ENABLE_EBPF)
  include(AgentForgeEbpfPrerequisites)
endif()

if(AGENTFORGE_ENABLE_FUZZING)
  message(FATAL_ERROR "AGENTFORGE_ENABLE_FUZZING=ON, but no fuzz target exists yet (the first arrives in Phase 1A).")
endif()

enable_testing()
include(GoogleTest)

add_subdirectory(native)
