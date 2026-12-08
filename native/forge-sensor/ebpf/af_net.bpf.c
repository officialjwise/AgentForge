/*
 * ForgeSensor TCP connection metadata program (Phase 1C).
 *
 * Copyright (c) 2026 J-Wise Tech Solutions. Kernel-side program source declared to the kernel as
 * "Dual BSD/GPL" (provisional, DEC-1B-02, OD-06), like af_process.bpf.c. No distribution of the
 * compiled object outside J-Wise Tech Solutions before the legal review (ADR-0009, section 3).
 *
 * Hook: the BTF-typed tracepoint tp_btf/inet_sock_set_state (ADR-0015), which the kernel calls when
 * a TCP socket changes state. It attaches through the BPF syscall alone; the loader still needs
 * only CAP_BPF and CAP_PERFMON.
 *
 * What is reported: outbound TCP connections of tasks whose cgroup v2 ID is in af_cgroups.
 *   tcp_connect      the socket entered SYN_SENT: an in-scope task called connect
 *   tcp_established  the connection completed
 *   tcp_close        the socket reached CLOSE (directly after SYN_SENT: the connect failed)
 * Inbound connections (accept), UDP, Unix sockets and every other protocol are not observed.
 *
 * Attribution. Only the transition to SYN_SENT runs in the context of the task that asked for it:
 * the kernel's connect path sets that state in the caller's context. Every later transition can run
 * in an interrupt, on top of whatever task happens to be on the CPU. So the program records the
 * connecting task once, at SYN_SENT, in a bounded map keyed by the kernel's socket cookie, and
 * later transitions take the process from that map. The running task is never used for them. A
 * transition of a socket that is not in the map (out-of-scope, inbound, or evicted) is counted as
 * unattributed and not reported.
 *
 * What is read: socket family, protocol, addresses, ports, the two states and the socket cookie.
 * Never read: any packet, payload, buffer, TLS or DNS data, or socket option.
 */
#include "vmlinux.h"

#include <bpf/bpf_core_read.h>
#include <bpf/bpf_endian.h>
#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>

#include "agentforge/sensor/wire/raw_event_v1.h"
#include "af_process_abi.h"

#include "af_common.bpf.h"

char LICENSE[] SEC("license") = "Dual BSD/GPL";

/* Address families and the TCP protocol number (include/linux/socket.h, include/uapi/linux/in.h). */
#define AF_NET_FAMILY_INET 2
#define AF_NET_FAMILY_INET6 10
#define AF_NET_PROTO_TCP 6

/* The connecting task, as recorded at SYN_SENT. */
struct af_socket_owner {
  __u64 start_time_ns;
  __u64 cgroup_id;
  __u32 pid;
  __u32 tid;
  __u32 uid;
  __u32 reserved0;
  char comm[AF_RAW_COMM_BYTES];
};

/*
 * Tracked sockets by socket cookie. An entry is removed when its socket reaches CLOSE. LRU: an
 * entry whose close was never seen is evicted instead of filling the map for good; cookies are not
 * reused, so a stale entry never matches another socket.
 */
struct {
  __uint(type, BPF_MAP_TYPE_LRU_HASH);
  __uint(max_entries, AF_NET_MAX_SOCKETS);
  __type(key, __u64);
  __type(value, struct af_socket_owner);
} af_sockets SEC(".maps");

static __always_inline int af_valid_state(int state) {
  return state >= (int)AF_RAW_TCP_STATE_FIRST && state <= (int)AF_RAW_TCP_STATE_LAST;
}

/* Reserves, fills and submits one record; counts the outcome. Returns 1 when it was emitted. */
static __always_inline int af_net_emit(struct af_kernel_counters *counters, struct sock *sk,
                                       __u8 type, int oldstate, int newstate, __u8 attribution,
                                       const struct af_socket_owner *owner, long owner_failed,
                                       __u64 cookie, __u16 family) {
  struct af_raw_tcp_state *record;
  struct inet_sock *inet = (struct inet_sock *)sk;
  __u64 kernel_seq;
  __be32 address4;
  __be16 port = 0;
  long failed = owner_failed;

  kernel_seq = af_next_seq(counters);
  record = bpf_ringbuf_reserve(&af_events, sizeof(*record), 0);
  if (record == NULL) {
    counters->net_rb_reserve_failed++;
    return 0;
  }
  __builtin_memset(record, 0, sizeof(*record));
  af_fill_header(&record->header, type, sizeof(*record), kernel_seq);
  record->pid = owner->pid;
  record->tid = owner->tid;
  record->uid = owner->uid;
  record->start_time_ns = owner->start_time_ns;
  record->cgroup_id = owner->cgroup_id;
  __builtin_memcpy(record->comm, owner->comm, sizeof(record->comm));
  record->comm[sizeof(record->comm) - 1] = 0;

  if (family == AF_NET_FAMILY_INET) {
    record->family = AF_RAW_FAMILY_IPV4;
    address4 = sk->__sk_common.skc_rcv_saddr;
    __builtin_memcpy(record->src_addr, &address4, sizeof(address4));
    address4 = sk->__sk_common.skc_daddr;
    __builtin_memcpy(record->dst_addr, &address4, sizeof(address4));
  } else {
    record->family = AF_RAW_FAMILY_IPV6;
    if (bpf_core_field_exists(sk->__sk_common.skc_v6_daddr)) {
      failed |= bpf_core_read(record->src_addr, sizeof(record->src_addr),
                              &sk->__sk_common.skc_v6_rcv_saddr);
      failed |= bpf_core_read(record->dst_addr, sizeof(record->dst_addr),
                              &sk->__sk_common.skc_v6_daddr);
    } else {
      failed = 1; /* a kernel without IPv6 has no such socket; addresses stay unknown */
    }
  }
  record->dst_port = bpf_ntohs(sk->__sk_common.skc_dport);
  /* The local port as the socket last had it: still set at CLOSE, 0 before it is assigned. */
  if (bpf_core_read(&port, sizeof(port), &inet->inet_sport) != 0) {
    failed = 1;
    port = 0;
  }
  record->src_port = bpf_ntohs(port);
  record->old_state = (__u8)oldstate;
  record->new_state = (__u8)newstate;
  record->attribution = attribution;
  record->socket_cookie = cookie;

  if (failed != 0) {
    counters->net_read_errors++;
  }
  counters->net_emitted++;
  bpf_ringbuf_submit(record, 0);
  return 1;
}

SEC("tp_btf/inet_sock_set_state")
int BPF_PROG(af_net_state, struct sock *sk, int oldstate, int newstate) {
  struct af_kernel_counters *counters;
  struct af_socket_owner *tracked;
  struct af_socket_owner owner = {};
  struct af_task_prefix task = {};
  __u64 cookie, cgroup_id;
  __u16 family;
  long failed;
  int track_failed;

  if (sk->sk_protocol != AF_NET_PROTO_TCP) {
    return 0;
  }
  family = sk->__sk_common.skc_family;
  if (family != AF_NET_FAMILY_INET && family != AF_NET_FAMILY_INET6) {
    return 0;
  }
  counters = af_counters_this_cpu();
  if (counters == NULL) {
    return 0;
  }
  counters->net_seen++;
  cookie = bpf_get_socket_cookie(sk);

  if (newstate == (int)AF_RAW_TCP_SYN_SENT && oldstate != newstate && af_valid_state(oldstate)) {
    /* connect: this runs in the context of the task that called it. */
    cgroup_id = bpf_get_current_cgroup_id();
    if (!af_in_scope(cgroup_id)) {
      counters->net_filtered++;
      return 0;
    }
    failed = af_fill_current_task(&task, cgroup_id);
    owner.start_time_ns = task.start_time_ns;
    owner.cgroup_id = task.cgroup_id;
    owner.pid = task.pid;
    owner.tid = task.tid;
    owner.uid = task.uid;
    __builtin_memcpy(owner.comm, task.comm, sizeof(owner.comm));
    track_failed = bpf_map_update_elem(&af_sockets, &cookie, &owner, BPF_ANY) != 0;
    if (af_net_emit(counters, sk, AF_RAW_TYPE_TCP_CONNECT, oldstate, newstate,
                    AF_RAW_ATTRIBUTION_PROCESS_CONTEXT, &owner, failed, cookie, family) &&
        track_failed) {
      counters->net_track_failed++;
    }
    return 0;
  }

  tracked = bpf_map_lookup_elem(&af_sockets, &cookie);
  if (tracked == NULL) {
    counters->net_unattributed++;
    return 0;
  }
  if (oldstate == newstate || !af_valid_state(oldstate) || !af_valid_state(newstate)) {
    counters->net_intermediate++;
    return 0;
  }
  if (newstate == (int)AF_RAW_TCP_ESTABLISHED) {
    owner = *tracked;
    af_net_emit(counters, sk, AF_RAW_TYPE_TCP_ESTABLISHED, oldstate, newstate,
                AF_RAW_ATTRIBUTION_SOCKET_MAP, &owner, 0, cookie, family);
    return 0;
  }
  if (newstate == (int)AF_RAW_TCP_CLOSE) {
    owner = *tracked;
    bpf_map_delete_elem(&af_sockets, &cookie);
    af_net_emit(counters, sk, AF_RAW_TYPE_TCP_CLOSE, oldstate, newstate,
                AF_RAW_ATTRIBUTION_SOCKET_MAP, &owner, 0, cookie, family);
    return 0;
  }
  counters->net_intermediate++;
  return 0;
}
