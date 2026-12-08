/* Compiles the shared wire layout as C11 (as eBPF C will in Phase 1B) and exposes its sizes and
 * offsets so the C++ tests can check both languages agree on every field. */
#include <stddef.h>
#include <stdint.h>

#include "agentforge/sensor/wire/raw_event_v1.h"

const size_t af_c_header_size = sizeof(struct af_raw_header);
const size_t af_c_exec_size = sizeof(struct af_raw_process_exec);
const size_t af_c_exit_size = sizeof(struct af_raw_process_exit);
const size_t af_c_exec_cgroup_offset = offsetof(struct af_raw_process_exec, cgroup_id);
const size_t af_c_exec_comm_offset = offsetof(struct af_raw_process_exec, comm);
const size_t af_c_exec_filename_len_offset = offsetof(struct af_raw_process_exec, filename_len);
const size_t af_c_exec_filename_offset = offsetof(struct af_raw_process_exec, filename);
const size_t af_c_exit_exit_code_offset = offsetof(struct af_raw_process_exit, exit_code);
const size_t af_c_exit_comm_offset = offsetof(struct af_raw_process_exit, comm);
const size_t af_c_header_flags_offset = offsetof(struct af_raw_header, flags);

/* Phase 1C: file and network records. */
const size_t af_c_file_path_size = sizeof(struct af_raw_file_path);
const size_t af_c_file_rename_size = sizeof(struct af_raw_file_rename);
const size_t af_c_tcp_state_size = sizeof(struct af_raw_tcp_state);
const size_t af_c_file_path_dirfd_offset = offsetof(struct af_raw_file_path, dirfd);
const size_t af_c_file_path_flags_offset = offsetof(struct af_raw_file_path, flags);
const size_t af_c_file_path_path_len_offset = offsetof(struct af_raw_file_path, path_len);
const size_t af_c_file_path_abi_offset = offsetof(struct af_raw_file_path, abi);
const size_t af_c_file_path_path_offset = offsetof(struct af_raw_file_path, path);
const size_t af_c_file_rename_result_offset = offsetof(struct af_raw_file_rename, result);
const size_t af_c_file_rename_new_path_len_offset =
    offsetof(struct af_raw_file_rename, new_path_len);
const size_t af_c_file_rename_new_path_offset = offsetof(struct af_raw_file_rename, new_path);
const size_t af_c_tcp_src_addr_offset = offsetof(struct af_raw_tcp_state, src_addr);
const size_t af_c_tcp_dst_port_offset = offsetof(struct af_raw_tcp_state, dst_port);
const size_t af_c_tcp_attribution_offset = offsetof(struct af_raw_tcp_state, attribution);
const size_t af_c_tcp_socket_cookie_offset = offsetof(struct af_raw_tcp_state, socket_cookie);
