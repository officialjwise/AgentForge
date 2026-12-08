# ForgeSensor BPF programs (Phase 1B process object; Phase 1C file and network objects). Only with AGENTFORGE_ENABLE_EBPF=ON on Linux, after
# cmake/AgentForgeEbpfPrerequisites.cmake found Clang with the BPF target, libbpf, libelf and bpftool.
#
# vmlinux.h is generated for the target kernel by an explicit, separately authorized step and is
# never committed or generated implicitly by the build:
#
#   bash scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir build/<preset>/generated
#
# The build uses ${CMAKE_BINARY_DIR}/generated/vmlinux.h, or the file named by AGENTFORGE_VMLINUX_H.

set(AGENTFORGE_VMLINUX_H
    "${CMAKE_BINARY_DIR}/generated/vmlinux.h"
    CACHE FILEPATH "Generated vmlinux.h for the target kernel (never a tracked file)")

if(NOT EXISTS "${AGENTFORGE_VMLINUX_H}")
  message(
    FATAL_ERROR
      "AGENTFORGE_ENABLE_EBPF=ON, but no generated vmlinux.h was found at ${AGENTFORGE_VMLINUX_H}.\n"
      "Generate it for this kernel (non-root, reads /sys/kernel/btf/vmlinux), then configure again:\n"
      "  bash scripts/verify-ebpf-env.sh --generate-vmlinux --output-dir ${CMAKE_BINARY_DIR}/generated\n"
      "or set AGENTFORGE_VMLINUX_H to a generated header under build/ or outside the repository. Nothing was generated.")
endif()
cmake_path(GET AGENTFORGE_VMLINUX_H PARENT_PATH _agentforge_vmlinux_dir)
cmake_path(IS_PREFIX PROJECT_SOURCE_DIR "${AGENTFORGE_VMLINUX_H}" NORMALIZE _agentforge_vmlinux_in_source)
# Inside the repository only under its ignored build/ tree (the rule verify-ebpf-env.sh applies).
set(_agentforge_build_tree "${PROJECT_SOURCE_DIR}/build")
cmake_path(IS_PREFIX _agentforge_build_tree "${AGENTFORGE_VMLINUX_H}" NORMALIZE _agentforge_vmlinux_in_build_tree)
cmake_path(IS_PREFIX PROJECT_BINARY_DIR "${AGENTFORGE_VMLINUX_H}" NORMALIZE _agentforge_vmlinux_in_build)
if(_agentforge_vmlinux_in_source AND NOT _agentforge_vmlinux_in_build AND NOT _agentforge_vmlinux_in_build_tree)
  message(FATAL_ERROR "AGENTFORGE_VMLINUX_H must not point into the source tree outside build/: ${AGENTFORGE_VMLINUX_H}")
endif()

# The BPF target architecture comes from the build target, never a hardcoded x86.
if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64)$")
  set(_agentforge_bpf_arch arm64)
elseif(CMAKE_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64|amd64)$")
  set(_agentforge_bpf_arch x86)
else()
  message(FATAL_ERROR "No BPF target architecture mapping for CMAKE_SYSTEM_PROCESSOR '${CMAKE_SYSTEM_PROCESSOR}'")
endif()

set(_agentforge_bpf_out "${CMAKE_CURRENT_BINARY_DIR}")
set(_agentforge_skel_dir "${CMAKE_CURRENT_BINARY_DIR}/include")
file(MAKE_DIRECTORY "${_agentforge_skel_dir}")

set(_agentforge_bpf_flags
    -g
    -O2
    -target
    bpf
    # BPF instruction set v3: the shared sequence allocator (af_next_seq) needs the atomic
    # fetch-and-add instruction, which v3 has (kernel 5.12 and later).
    -mcpu=v3
    "-D__TARGET_ARCH_${_agentforge_bpf_arch}"
    -Wall
    -Werror
    # vmlinux.h is generated from kernel BTF: a system header, so warnings in kernel type
    # declarations (which differ per kernel build) do not fail -Werror; our sources stay checked.
    -isystem
    ${_agentforge_vmlinux_dir}
    -I${CMAKE_CURRENT_SOURCE_DIR}
    -I${PROJECT_SOURCE_DIR}/native/forge-sensor/include)
if(AGENTFORGE_LIBBPF_INCLUDEDIR)
  list(APPEND _agentforge_bpf_flags -idirafter "${AGENTFORGE_LIBBPF_INCLUDEDIR}")
endif()

# -g is needed for BTF (CO-RE relocations); the DWARF it also produces is removed with llvm-strip -g,
# which keeps .BTF and .BTF.ext. Without llvm-strip the object keeps its DWARF (larger, same code).
get_filename_component(_agentforge_bpf_clang_dir "${AGENTFORGE_BPF_CLANG}" DIRECTORY)
find_program(
  AGENTFORGE_LLVM_STRIP
  NAMES llvm-strip llvm-strip-18
  HINTS "${_agentforge_bpf_clang_dir}"
  DOC "llvm-strip used to drop DWARF from BPF objects")
set(_agentforge_bpf_strip_command "")
if(AGENTFORGE_LLVM_STRIP)
  set(_agentforge_bpf_strip_command COMMAND "${AGENTFORGE_LLVM_STRIP}" -g)
endif()

# agentforge_add_bpf_object(<name> <source>): compiles <source> into <name>.bpf.o.
function(agentforge_add_bpf_object name source)
  set(object "${_agentforge_bpf_out}/${name}.bpf.o")
  set(strip "")
  if(_agentforge_bpf_strip_command)
    set(strip ${_agentforge_bpf_strip_command} "${object}")
  endif()
  add_custom_command(
    OUTPUT "${object}"
    COMMAND "${AGENTFORGE_BPF_CLANG}" ${_agentforge_bpf_flags} -c "${CMAKE_CURRENT_SOURCE_DIR}/${source}" -o
            "${object}"
    ${strip}
    DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/${source}" "${CMAKE_CURRENT_SOURCE_DIR}/af_process_abi.h"
            "${CMAKE_CURRENT_SOURCE_DIR}/af_common.bpf.h"
            "${PROJECT_SOURCE_DIR}/native/forge-sensor/include/agentforge/sensor/wire/raw_event_v1.h"
            "${AGENTFORGE_VMLINUX_H}"
    COMMENT "Compiling BPF object ${name}.bpf.o (${_agentforge_bpf_arch})"
    VERBATIM)
  set(AGENTFORGE_BPF_OBJECT_${name}
      "${object}"
      PARENT_SCOPE)
endfunction()

agentforge_add_bpf_object(af_process af_process.bpf.c)
agentforge_add_bpf_object(af_file af_file.bpf.c)
agentforge_add_bpf_object(af_net af_net.bpf.c)
agentforge_add_bpf_object(af_attach_probe test/af_attach_probe.bpf.c)

# agentforge_add_bpf_skeleton(<name>): generates <name>.skel.h, which embeds <name>.bpf.o. A build
# output, never committed.
function(agentforge_add_bpf_skeleton name)
  set(skeleton "${_agentforge_skel_dir}/${name}.skel.h")
  add_custom_command(
    OUTPUT "${skeleton}"
    COMMAND "${AGENTFORGE_BPFTOOL}" gen skeleton "${AGENTFORGE_BPF_OBJECT_${name}}" name ${name} > "${skeleton}.tmp"
    COMMAND "${CMAKE_COMMAND}" -E rename "${skeleton}.tmp" "${skeleton}"
    DEPENDS "${AGENTFORGE_BPF_OBJECT_${name}}"
    COMMENT "Generating BPF skeleton ${name}.skel.h"
    VERBATIM)
  set(AGENTFORGE_BPF_SKELETON_${name}
      "${skeleton}"
      PARENT_SCOPE)
endfunction()

agentforge_add_bpf_skeleton(af_process)
agentforge_add_bpf_skeleton(af_file)
agentforge_add_bpf_skeleton(af_net)

add_custom_target(
  forge_sensor_bpf_objects ALL
  DEPENDS "${AGENTFORGE_BPF_SKELETON_af_process}" "${AGENTFORGE_BPF_SKELETON_af_file}"
          "${AGENTFORGE_BPF_SKELETON_af_net}" "${AGENTFORGE_BPF_OBJECT_af_attach_probe}")

# Interface target for the loader: the skeleton directory, generated before anything that uses it.
add_library(agentforge_sensor_bpf_skeleton INTERFACE)
add_library(agentforge::sensor_bpf_skeleton ALIAS agentforge_sensor_bpf_skeleton)
# SYSTEM: the generated skeleton is not held to the project's warning flags.
target_include_directories(agentforge_sensor_bpf_skeleton SYSTEM INTERFACE "${_agentforge_skel_dir}"
                                                                           "${CMAKE_CURRENT_SOURCE_DIR}")
add_dependencies(agentforge_sensor_bpf_skeleton forge_sensor_bpf_objects)

set(AGENTFORGE_BPF_ATTACH_PROBE_OBJECT
    "${AGENTFORGE_BPF_OBJECT_af_attach_probe}"
    PARENT_SCOPE)
set(AGENTFORGE_BPFTOOL_VERSION
    "${AGENTFORGE_BPFTOOL_VERSION}"
    PARENT_SCOPE)
