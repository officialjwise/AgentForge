/*
 * ForgeSensor process exec and exit programs (Phase 1B).
 *
 * Copyright (c) 2026 J-Wise Tech Solutions. Kernel-side program source declared to the kernel as
 * "Dual BSD/GPL" (provisional, DEC-1B-02, OD-06): it must be GPL-compatible because tracing
 * programs and bpf_probe_read_kernel() are GPL-only. The declaration covers this program source
 * only, not the userspace loader or any other AgentForge code. No distribution of the compiled
 * object outside J-Wise Tech Solutions before the legal review (ADR-0009, section 3).
 *
 * Hooks: BTF-typed tracepoints tp_btf/sched_process_exec and tp_btf/sched_process_exit
 * (ADR-0014). They attach through the BPF syscall alone, so the loader needs no tracefs access and
 * runs with CAP_BPF and CAP_PERFMON only.
 *
 * Scope: only tasks whose cgroup v2 ID is in af_cgroups produce records. Everything else only
 * increments af_counters. No argv, environment, file content or payload is read; the exec
 * filename field of the wire layout is left empty (DEC-1A-03, DEC-1B-06).
 */
#include "vmlinux.h"

#include <bpf/bpf_core_read.h>
#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>

#include "agentforge/sensor/wire/raw_event_v1.h"
#include "af_process_abi.h"

char LICENSE[] SEC("license") = "Dual BSD/GPL";

/* Records to userspace. The loader sets the size before loading. */
struct {
  __uint(type, BPF_MAP_TYPE_RINGBUF);
  __uint(max_entries, AF_PROCESS_DEFAULT_RING_BYTES);
} af_events SEC(".maps");

/* Allowlisted cgroup v2 IDs (exact match). Filled by the loader after load and before attach. */
struct {
  __uint(type, BPF_MAP_TYPE_HASH);
  __uint(max_entries, AF_PROCESS_MAX_CGROUPS);
  __type(key, __u64);
  __type(value, __u8);
} af_cgroups SEC(".maps");

struct {
  __uint(type, BPF_MAP_TYPE_PERCPU_ARRAY);
  __uint(max_entries, 1);
  __type(key, __u32);
  __type(value, struct af_kernel_counters);
} af_counters SEC(".maps");

static __always_inline struct af_kernel_counters *af_counters_this_cpu(void) {
  __u32 zero = 0;
  return bpf_map_lookup_elem(&af_counters, &zero);
}

static __always_inline int af_in_scope(__u64 cgroup_id) {
  return bpf_map_lookup_elem(&af_cgroups, &cgroup_id) != NULL;
}

static __always_inline void af_fill_header(struct af_raw_header *header, __u8 type, __u32 size,
                                           __u64 kernel_seq) {
  header->magic = AF_RAW_MAGIC;
  header->version = AF_RAW_VERSION;
  header->type = type;
  header->size = size;
  header->kernel_seq = kernel_seq;
  header->monotonic_ns = bpf_ktime_get_ns(); /* CLOCK_MONOTONIC */
  header->cpu = bpf_get_smp_processor_id();
  header->flags = 0;
}

/* Process start (task_struct.start_time: CLOCK_MONOTONIC at fork) and the parent's identity.
 * Returns non-zero when a read failed; bpf_probe_read_kernel() zeroes the destination then. */
static __always_inline long af_read_identity(struct task_struct *task, __u64 *start_time_ns,
                                             __u32 *ppid, __u64 *parent_start_time_ns) {
  struct task_struct *parent = NULL;
  long failed = 0;

  failed |= bpf_core_read(start_time_ns, sizeof(*start_time_ns), &task->start_time);
  failed |= bpf_core_read(&parent, sizeof(parent), &task->real_parent);
  if (parent != NULL) {
    failed |= bpf_core_read(ppid, sizeof(*ppid), &parent->tgid);
    failed |= bpf_core_read(parent_start_time_ns, sizeof(*parent_start_time_ns),
                            &parent->start_time);
  }
  return failed;
}

SEC("tp_btf/sched_process_exec")
int BPF_PROG(af_proc_exec, struct task_struct *task, pid_t old_pid, struct linux_binprm *bprm) {
  struct af_kernel_counters *counters = af_counters_this_cpu();
  struct af_raw_process_exec *record;
  __u64 pid_tgid, uid_gid, kernel_seq;
  long failed;

  if (counters == NULL) {
    return 0;
  }
  counters->seen++;
  if (!af_in_scope(bpf_get_current_cgroup_id())) {
    counters->filtered++;
    return 0;
  }

  kernel_seq = counters->emitted + counters->rb_reserve_failed + 1;
  record = bpf_ringbuf_reserve(&af_events, sizeof(*record), 0);
  if (record == NULL) {
    counters->rb_reserve_failed++;
    return 0;
  }
  /* Ring buffer memory is not zeroed: padding, reserved bytes and the unused filename must be. */
  __builtin_memset(record, 0, sizeof(*record));
  af_fill_header(&record->header, AF_RAW_TYPE_PROCESS_EXEC, sizeof(*record), kernel_seq);

  pid_tgid = bpf_get_current_pid_tgid();
  record->pid = (__u32)(pid_tgid >> 32);
  record->tid = (__u32)pid_tgid;
  uid_gid = bpf_get_current_uid_gid();
  record->uid = (__u32)uid_gid;
  record->gid = (__u32)(uid_gid >> 32);
  record->cgroup_id = bpf_get_current_cgroup_id();
  failed = af_read_identity(task, &record->start_time_ns, &record->ppid,
                            &record->parent_start_time_ns);
  if (bpf_get_current_comm(record->comm, sizeof(record->comm)) != 0) {
    failed = 1;
  }

  if (failed != 0) {
    counters->read_errors++;
  }
  counters->emitted++;
  bpf_ringbuf_submit(record, 0);
  return 0;
}

SEC("tp_btf/sched_process_exit")
int BPF_PROG(af_proc_exit, struct task_struct *task) {
  struct af_kernel_counters *counters = af_counters_this_cpu();
  struct af_raw_process_exit *record;
  __u64 pid_tgid, uid_gid, kernel_seq;
  long failed;

  if (counters == NULL) {
    return 0;
  }
  counters->seen++;
  if (!af_in_scope(bpf_get_current_cgroup_id())) {
    counters->filtered++;
    return 0;
  }
  /* The tracepoint fires for every thread; a process exit is reported once, at the exit of the
   * thread-group leader. A leader that exits before its other threads is reported at that point
   * (documented limitation). */
  pid_tgid = bpf_get_current_pid_tgid();
  if ((__u32)pid_tgid != (__u32)(pid_tgid >> 32)) {
    counters->thread_exits_ignored++;
    return 0;
  }

  kernel_seq = counters->emitted + counters->rb_reserve_failed + 1;
  record = bpf_ringbuf_reserve(&af_events, sizeof(*record), 0);
  if (record == NULL) {
    counters->rb_reserve_failed++;
    return 0;
  }
  __builtin_memset(record, 0, sizeof(*record));
  af_fill_header(&record->header, AF_RAW_TYPE_PROCESS_EXIT, sizeof(*record), kernel_seq);

  record->pid = (__u32)(pid_tgid >> 32);
  record->tid = (__u32)pid_tgid;
  uid_gid = bpf_get_current_uid_gid();
  record->uid = (__u32)uid_gid;
  record->cgroup_id = bpf_get_current_cgroup_id();
  failed = af_read_identity(task, &record->start_time_ns, &record->ppid,
                            &record->parent_start_time_ns);
  /* Raw wait status as the kernel stores it (for example 0x0700 for exit(7)); decoded later. */
  failed |= bpf_core_read(&record->exit_code, sizeof(record->exit_code), &task->exit_code);
  if (bpf_get_current_comm(record->comm, sizeof(record->comm)) != 0) {
    failed = 1;
  }

  if (failed != 0) {
    counters->read_errors++;
  }
  counters->emitted++;
  bpf_ringbuf_submit(record, 0);
  return 0;
}
