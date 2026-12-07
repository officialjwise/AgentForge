/*
 * ForgeSensor process program ABI (Phase 1B): what af_process.bpf.c and the userspace loader
 * (native/forge-sensor/linux) share besides the raw wire layout.
 *
 * Kernel-side code includes the generated vmlinux.h and raw_event_v1.h before this header;
 * userspace includes raw_event_v1.h first. Any change of a counter's position or meaning changes
 * what the loader reports, so counters are only ever appended, never reordered.
 */
#ifndef AGENTFORGE_SENSOR_EBPF_AF_PROCESS_ABI_H
#define AGENTFORGE_SENSOR_EBPF_AF_PROCESS_ABI_H

/* C header shared with eBPF code. NOLINTBEGIN */

/* Upper bound of the cgroup allowlist map (exact cgroup v2 IDs). */
#define AF_PROCESS_MAX_CGROUPS 1024u
/* Default ring buffer size in bytes: a power of two and a multiple of the page size. */
#define AF_PROCESS_DEFAULT_RING_BYTES (256u * 1024u)

/*
 * Per-CPU counters, one instance per CPU in a BPF_MAP_TYPE_PERCPU_ARRAY with a single entry.
 * They count from the moment the program is loaded and reconcile, per CPU and in total, as
 *
 *   seen = filtered + thread_exits_ignored + emitted + rb_reserve_failed
 *
 * read_errors is not a separate outcome: it counts emitted records in which at least one kernel
 * read failed, so the affected fields carry 0 ("unknown" in the wire layout).
 */
struct af_kernel_counters {
  af_u64 seen;                 /* hook invocations (exec, and exit of every thread) */
  af_u64 filtered;             /* cgroup not in the allowlist: not collected by design */
  af_u64 thread_exits_ignored; /* in scope, but the exit of a thread that is not the leader */
  af_u64 emitted;              /* records reserved and submitted to the ring buffer */
  af_u64 rb_reserve_failed;    /* ring buffer full: the record was lost at the source */
  af_u64 read_errors;          /* emitted records with at least one failed kernel read */
};

AF_RAW_STATIC_ASSERT(sizeof(struct af_kernel_counters) == 48, "af_kernel_counters is 48 bytes");

/*
 * header.kernel_seq of each record is the per-CPU count of in-scope records the program tried to
 * emit, this one included (emitted + rb_reserve_failed + 1 at reservation time). Every CPU numbers
 * from 1, so a gap in one CPU's numbers is a record lost to a ring buffer reservation failure on
 * that CPU. A loss after the last delivered record of a CPU leaves no gap: the counters still
 * report it.
 */

/* NOLINTEND */

#endif /* AGENTFORGE_SENSOR_EBPF_AF_PROCESS_ABI_H */
