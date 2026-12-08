/*
 * ForgeSensor kernel programs: maps and helpers shared by every BPF object (Phase 1C).
 *
 * Copyright (c) 2026 J-Wise Tech Solutions. Kernel-side program source, declared to the kernel as
 * "Dual BSD/GPL" by each object that includes it (provisional, DEC-1B-02, OD-06).
 *
 * The process object (af_process.bpf.c) creates the three maps below. The file and network objects
 * (af_file.bpf.c, af_net.bpf.c) declare the same maps and the loader makes them use the process
 * object's maps (bpf_map__reuse_fd) before they are loaded. So there is one ring buffer, one cgroup
 * allowlist and one counter block for all programs, and the allowlist is complete before any hook
 * of any object is attached.
 *
 * Include after vmlinux.h, the libbpf headers, raw_event_v1.h and af_process_abi.h.
 */
#ifndef AGENTFORGE_SENSOR_EBPF_AF_COMMON_BPF_H
#define AGENTFORGE_SENSOR_EBPF_AF_COMMON_BPF_H

/* Records to userspace. The loader sets the size before loading the process object. */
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

/*
 * The next kernel sequence number of this CPU, taken before the ring buffer reservation, so a
 * failed reservation leaves a gap. All programs of all objects share the counter.
 *
 * The add is atomic because the network program can run in an interrupt (softirq) on top of a
 * process or file program on the same CPU: a plain read, add and write could hand out one number
 * twice. Every other counter belongs to one program group, and the kernel never runs a program on
 * top of itself on one CPU (it skips the nested call and counts it as a recursion miss), so those
 * stay plain increments.
 */
static __always_inline __u64 af_next_seq(struct af_kernel_counters *counters) {
  return __sync_fetch_and_add(&counters->seq_allocated, 1) + 1;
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

/*
 * The fields every file and network record starts with, after the header: the process the record
 * is about. The three record layouts are checked against it below, so one function fills them.
 */
struct af_task_prefix {
  struct af_raw_header header;
  __u32 pid;
  __u32 tid;
  __u32 uid;
  __u32 reserved0;
  __u64 start_time_ns;
  __u64 cgroup_id;
  char comm[AF_RAW_COMM_BYTES];
};

#define AF_PREFIX_MATCHES(record)                                                                 \
  AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct record, pid) ==                                  \
                               __builtin_offsetof(struct af_task_prefix, pid) &&                  \
                           __builtin_offsetof(struct record, tid) ==                              \
                               __builtin_offsetof(struct af_task_prefix, tid) &&                  \
                           __builtin_offsetof(struct record, uid) ==                              \
                               __builtin_offsetof(struct af_task_prefix, uid) &&                  \
                           __builtin_offsetof(struct record, start_time_ns) ==                    \
                               __builtin_offsetof(struct af_task_prefix, start_time_ns) &&        \
                           __builtin_offsetof(struct record, cgroup_id) ==                        \
                               __builtin_offsetof(struct af_task_prefix, cgroup_id) &&            \
                           __builtin_offsetof(struct record, comm) ==                             \
                               __builtin_offsetof(struct af_task_prefix, comm),                   \
                       #record " starts with af_task_prefix")
AF_PREFIX_MATCHES(af_raw_file_path);
AF_PREFIX_MATCHES(af_raw_file_rename);
AF_PREFIX_MATCHES(af_raw_tcp_state);

/*
 * Fills the prefix from the running task. pid is the thread group ID and start_time_ns the thread
 * group leader's start time, so (pid, start_time_ns) is the same process key the exec and exit
 * records carry, whichever thread made the call. Returns non-zero when a read failed; the field is
 * then 0 ("unknown").
 */
static __always_inline long af_fill_current_task(struct af_task_prefix *prefix, __u64 cgroup_id) {
  struct task_struct *task = bpf_get_current_task_btf();
  __u64 pid_tgid = bpf_get_current_pid_tgid();
  long failed;

  prefix->pid = (__u32)(pid_tgid >> 32);
  prefix->tid = (__u32)pid_tgid;
  prefix->uid = (__u32)bpf_get_current_uid_gid();
  prefix->cgroup_id = cgroup_id;
  failed = BPF_CORE_READ_INTO(&prefix->start_time_ns, task, group_leader, start_time);
  if (bpf_get_current_comm(prefix->comm, sizeof(prefix->comm)) != 0) {
    failed = 1;
  }
  return failed;
}

#endif /* AGENTFORGE_SENSOR_EBPF_AF_COMMON_BPF_H */
