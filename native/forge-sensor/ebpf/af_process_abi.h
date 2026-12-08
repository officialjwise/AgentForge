/*
 * ForgeSensor kernel program ABI (Phase 1B, extended in Phase 1C): what the BPF objects
 * (af_process.bpf.c, af_file.bpf.c, af_net.bpf.c) and the userspace loader
 * (native/forge-sensor/linux) share besides the raw wire layout. The file keeps its Phase 1B name.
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

/* Upper bounds of the Phase 1C maps: calls between their entry and exit, and tracked sockets. */
#define AF_FILE_MAX_CALLS 8192u
#define AF_NET_MAX_SOCKETS 8192u

/* Values of the file object's af_file_open_mode setting (set by the loader before loading). */
#define AF_FILE_OPEN_MODE_ALL 0u
#define AF_FILE_OPEN_MODE_WRITE_INTENT 1u

/*
 * Per-CPU counters, one instance per CPU in a BPF_MAP_TYPE_PERCPU_ARRAY with a single entry, shared
 * by every object. They count from the moment the process object is loaded. Counters are only ever
 * appended: the first six are the Phase 1B process counters at their Phase 1B positions.
 *
 * Process group, per CPU and in total:
 *
 *   seen = filtered + thread_exits_ignored + emitted + rb_reserve_failed
 *
 * File group, separately for the two halves of a system call:
 *
 *   file_enter_seen = file_enter_filtered + file_stored + file_store_failed
 *   file_exit_seen  = file_exit_filtered + file_exit_without_enter + file_skipped_by_mode +
 *                     file_emitted + file_rb_reserve_failed
 *
 * Network group:
 *
 *   net_seen = net_filtered + net_unattributed + net_intermediate + net_emitted +
 *              net_rb_reserve_failed
 *
 * All groups together (in total; per CPU as well):
 *
 *   seq_allocated = emitted + rb_reserve_failed + file_emitted + file_rb_reserve_failed +
 *                   net_emitted + net_rb_reserve_failed
 *
 * The read_errors counters, file_compat_ignored and net_track_failed are not outcomes of their own:
 * they count records that were emitted with an unknown field, or calls outside the equations.
 */
struct af_kernel_counters {
  /* Process group (Phase 1B). */
  af_u64 seen;                 /* hook invocations (exec, and exit of every thread) */
  af_u64 filtered;             /* cgroup not in the allowlist: not collected by design */
  af_u64 thread_exits_ignored; /* in scope, but the exit of a thread that is not the leader */
  af_u64 emitted;              /* records reserved and submitted to the ring buffer */
  af_u64 rb_reserve_failed;    /* ring buffer full: the record was lost at the source */
  af_u64 read_errors;          /* emitted records with at least one failed kernel read */

  /* All groups: kernel sequence numbers handed out on this CPU (af_next_seq). */
  af_u64 seq_allocated;

  /* File group (Phase 1C). "Decoded" means one of the system calls the program reports. */
  af_u64 file_enter_seen;         /* entries into a decoded call by a 64-bit task */
  af_u64 file_enter_filtered;     /* cgroup not in the allowlist */
  af_u64 file_stored;             /* arguments stored for the exit half */
  af_u64 file_store_failed;       /* in scope, but the arguments could not be stored */
  af_u64 file_exit_seen;          /* exits from a decoded call by a 64-bit task */
  af_u64 file_exit_filtered;      /* cgroup not in the allowlist */
  af_u64 file_exit_without_enter; /* in scope, no stored arguments: not reported */
  af_u64 file_skipped_by_mode;    /* open without write intent, in write-intent-only mode */
  af_u64 file_emitted;
  af_u64 file_rb_reserve_failed;
  af_u64 file_read_errors;    /* emitted with a path, flags or identity that could not be read */
  af_u64 file_compat_ignored; /* any system call entry of an in-scope 32-bit task: not decoded */

  /* Network group (Phase 1C). */
  af_u64 net_seen;         /* TCP state transitions of IPv4 and IPv6 sockets, host-wide */
  af_u64 net_filtered;     /* connect by a task whose cgroup is not in the allowlist */
  af_u64 net_unattributed; /* transition of a socket that is not in the attribution map */
  af_u64 net_intermediate; /* tracked socket, transition that is not reported */
  af_u64 net_emitted;
  af_u64 net_rb_reserve_failed;
  af_u64 net_track_failed; /* connect emitted, but the socket could not be entered in the map */
  af_u64 net_read_errors;  /* emitted with an address, port or identity that could not be read */
};

AF_RAW_STATIC_ASSERT(sizeof(struct af_kernel_counters) == 216, "af_kernel_counters is 216 bytes");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_kernel_counters, read_errors) == 40,
                     "the Phase 1B counters keep their positions");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_kernel_counters, seq_allocated) == 48,
                     "seq_allocated follows the Phase 1B counters");

/*
 * header.kernel_seq of each record is this CPU's count of sequence numbers handed out, this one
 * included; every CPU numbers from 1. A number is taken before the ring buffer reservation, so a
 * number that never arrives is a record lost to a reservation failure on that CPU (or a record
 * still in the ring buffer). Records of one CPU can arrive out of numeric order: the network
 * program can interrupt another program between its number and its reservation. A loss after the
 * last delivered record of a CPU leaves no gap: the counters still report it.
 */

/* NOLINTEND */

#endif /* AGENTFORGE_SENSOR_EBPF_AF_PROCESS_ABI_H */
