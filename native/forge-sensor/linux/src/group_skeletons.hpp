// Out-of-line wrappers around the bpftool-generated af_file and af_net skeleton functions
// (Phase 1C), for the reason process_skeleton.hpp gives: the generated open function has an error
// path that clang-analyzer-unix.Malloc misreports as a leak, so the generated code is called from
// one small translation unit, group_skeletons.cpp, which is linted without that one check.
#pragma once

struct af_file;
struct af_net;

namespace agentforge::sensor::linux_adapter::detail {

/// af_file__open(): allocates the skeleton and opens the embedded BPF object. Null on failure,
/// with errno set.
[[nodiscard]] af_file* open_file_skeleton() noexcept;
/// af_file__load(): loads the programs and maps into the kernel. 0 or a negative errno.
[[nodiscard]] int load_file_skeleton(af_file* skeleton) noexcept;
/// af_file__destroy(): detaches, closes and frees everything. Accepts null.
void destroy_file_skeleton(af_file* skeleton) noexcept;

/// As above, for af_net.
[[nodiscard]] af_net* open_net_skeleton() noexcept;
[[nodiscard]] int load_net_skeleton(af_net* skeleton) noexcept;
void destroy_net_skeleton(af_net* skeleton) noexcept;

}  // namespace agentforge::sensor::linux_adapter::detail
