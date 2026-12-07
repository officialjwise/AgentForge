# Phase 0B: when AGENTFORGE_ENABLE_EBPF=ON, verify the eBPF build prerequisites and nothing else.
# No BPF program, skeleton or loader exists before Phase 1B. Fails closed with one message that
# lists everything missing; it never installs anything.

if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(
    FATAL_ERROR
      "AGENTFORGE_ENABLE_EBPF=ON is only valid on Linux (this host: ${CMAKE_SYSTEM_NAME}). "
      "Use the dev preset here; eBPF builds run on Linux CI and in the validation lab.")
endif()

set(_agentforge_ebpf_missing "")

find_program(
  AGENTFORGE_BPF_CLANG
  NAMES clang clang-18
  DOC "Clang used to compile BPF programs (needs the bpf target)")
if(AGENTFORGE_BPF_CLANG)
  execute_process(
    COMMAND "${AGENTFORGE_BPF_CLANG}" -print-targets
    OUTPUT_VARIABLE _agentforge_clang_targets
    RESULT_VARIABLE _agentforge_clang_result
    ERROR_QUIET TIMEOUT 30)
  if(NOT _agentforge_clang_result EQUAL 0 OR NOT _agentforge_clang_targets MATCHES "(^|\n)[ \t]*bpf[ \t]")
    list(APPEND _agentforge_ebpf_missing "Clang with the BPF target ('${AGENTFORGE_BPF_CLANG} -print-targets' does not list bpf)")
  endif()
else()
  list(APPEND _agentforge_ebpf_missing "clang with the BPF target (not found on PATH)")
endif()

find_package(PkgConfig QUIET)
if(PKG_CONFIG_FOUND)
  pkg_check_modules(AGENTFORGE_LIBBPF QUIET libbpf)
  pkg_check_modules(AGENTFORGE_LIBELF QUIET libelf)
  if(NOT AGENTFORGE_LIBBPF_FOUND)
    list(APPEND _agentforge_ebpf_missing "libbpf development files ('pkg-config libbpf' failed)")
  endif()
  if(NOT AGENTFORGE_LIBELF_FOUND)
    list(APPEND _agentforge_ebpf_missing "libelf development files ('pkg-config libelf' failed)")
  endif()
else()
  list(APPEND _agentforge_ebpf_missing "pkg-config")
endif()

if(_agentforge_ebpf_missing)
  list(JOIN _agentforge_ebpf_missing "\n  - " _agentforge_ebpf_missing_text)
  message(
    FATAL_ERROR
      "AGENTFORGE_ENABLE_EBPF=ON, but eBPF build prerequisites are missing:\n  - ${_agentforge_ebpf_missing_text}\n"
      "Nothing was installed. See docs/operations/linux-validation.md.")
endif()

message(
  STATUS
    "eBPF build prerequisites found: ${AGENTFORGE_BPF_CLANG} (bpf target), libbpf ${AGENTFORGE_LIBBPF_VERSION}, "
    "libelf ${AGENTFORGE_LIBELF_VERSION}. Phase 0B adds no BPF targets.")
