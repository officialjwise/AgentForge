// Out-of-line wrappers around the bpftool-generated af_process skeleton functions.
//
// The generated functions are static inline in af_process.skel.h. Calling them through these
// wrappers keeps the generated code in one small translation unit, process_skeleton.cpp. There
// clang-tidy runs without clang-analyzer-unix.Malloc: the analyzer treats libbpf's
// bpf_object__destroy_skeleton (a system header) as not freeing memory and reports a leak in the
// generated error path that cannot happen. Every other check still applies there, and every check
// applies to the loader itself.
#pragma once

struct af_process;

namespace agentforge::sensor::linux_adapter::detail {

/// af_process__open(): allocates the skeleton and opens the embedded BPF object. Null on failure,
/// with errno set.
[[nodiscard]] af_process* open_process_skeleton() noexcept;

/// af_process__load(): loads the programs and maps into the kernel. 0 or a negative errno.
[[nodiscard]] int load_process_skeleton(af_process* skeleton) noexcept;

/// af_process__destroy(): detaches, closes and frees everything. Accepts null.
void destroy_process_skeleton(af_process* skeleton) noexcept;

}  // namespace agentforge::sensor::linux_adapter::detail
