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
