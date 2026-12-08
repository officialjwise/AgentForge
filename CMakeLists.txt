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

# Google Benchmark is a vcpkg manifest feature, so default builds do not fetch or build it. The
# option must be known before project(), when the vcpkg toolchain installs the manifest.
option(AGENTFORGE_BUILD_BENCHMARKS "Build the Google Benchmark microbenchmarks (vcpkg feature 'benchmarks')" OFF)
if(AGENTFORGE_BUILD_BENCHMARKS)
  list(APPEND VCPKG_MANIFEST_FEATURES "benchmarks")
endif()

project(
  agentforge
  VERSION 0.1.0
  DESCRIPTION "AgentForge native components"
  LANGUAGES C CXX)

if(PROJECT_SOURCE_DIR STREQUAL PROJECT_BINARY_DIR)
  message(FATAL_ERROR "In-source builds are not supported. Use a preset, for example: cmake --preset dev")
endif()

option(AGENTFORGE_WERROR "Treat compiler warnings as errors (ON in CI)" OFF)
set(AGENTFORGE_SANITIZE
    ""
    CACHE STRING "Sanitizers: empty, 'address;undefined' or 'thread'")
set_property(CACHE AGENTFORGE_SANITIZE PROPERTY STRINGS "" "address;undefined" "thread")
option(AGENTFORGE_ENABLE_EBPF "Build the BPF programs, libbpf source and lab harness (Linux only; needs a generated vmlinux.h)" OFF)
option(AGENTFORGE_ENABLE_FUZZING "Build libFuzzer targets (Clang only; use the fuzz preset)" OFF)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
# C is used only to prove that the shared wire layout header compiles as C (Phase 1A).
set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
# AgentForge does not use C++20 named modules. From CMake 3.28, C++20 targets are scanned for
# module imports whenever the compiler supports it, and with Clang 16 or later that needs
# clang-scan-deps, which the lab and the CI Clang packages do not include: every Clang configure
# then fails ("CMAKE_CXX_COMPILER_CLANG_SCAN_DEPS-NOTFOUND"). Set before any find_package() so
# that dependency checks (try_compile) skip scanning too. Adopting modules needs an ADR.
set(CMAKE_CXX_SCAN_FOR_MODULES OFF)

list(APPEND CMAKE_MODULE_PATH "${PROJECT_SOURCE_DIR}/cmake")
include(AgentForgeBuildOptions)

if(AGENTFORGE_ENABLE_EBPF)
  include(AgentForgeEbpfPrerequisites)
endif()

if(AGENTFORGE_ENABLE_FUZZING AND NOT CMAKE_CXX_COMPILER_ID STREQUAL "Clang")
  message(
    FATAL_ERROR
      "AGENTFORGE_ENABLE_FUZZING=ON needs LLVM Clang with libFuzzer (for example clang++-18); "
      "'${CMAKE_CXX_COMPILER_ID}' does not ship it. Without fuzzing, the corpus replay tests still run.")
endif()

enable_testing()
include(GoogleTest)

add_subdirectory(native)
