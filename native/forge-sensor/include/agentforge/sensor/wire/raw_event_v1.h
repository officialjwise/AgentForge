/*
 * ForgeSensor raw wire layout, version 1 (Phase 1A; file and network record types added in
 * Phase 1C inside the type ranges version 1 reserved for them).
 *
 * The binary records a kernel program (Phase 1B, 1C) writes into a BPF ring buffer and userspace
 * parses. This header is shared by restricted C eBPF code (compiled with __bpf__ and a generated
 * vmlinux.h), by C and by C++ on Linux and macOS, so it uses only fixed-width project typedefs,
 * explicit padding and compile-time size and offset assertions.
 *
 * Rules (docs/api/conventions.md, "Raw wire layout"):
 * - Little-endian hosts only. Records are fixed-size per type; header.size must equal the size of
 *   the record type. Any change of size, field order or meaning is a new version (a new file
 *   raw_event_v2.h and a new header.version value), never an edit of this one.
 * - Padding and reserved fields are written as zero and rejected by the parser when non-zero.
 * - There are no argv, environment, file-content or payload fields. Adding any needs a new
 *   version and a privacy review. File records carry the path a system call requested (metadata,
 *   redacted in userspace before any output); network records carry addresses, ports and TCP
 *   states, never packet data.
 * - The parser copies bytes into local structures; it never casts an input buffer to these types.
 */
#ifndef AGENTFORGE_SENSOR_WIRE_RAW_EVENT_V1_H
#define AGENTFORGE_SENSOR_WIRE_RAW_EVENT_V1_H

/* This is a C header shared with eBPF code: typedefs, C arrays and macros are required here, so
 * the C++ style checks are off for its body. NOLINTBEGIN */

#if defined(__bpf__)
/* eBPF programs include the generated vmlinux.h before this header. */
typedef __u8 af_u8;
typedef __u16 af_u16;
typedef __u32 af_u32;
typedef __s32 af_s32;
typedef __u64 af_u64;
#else
#include <stddef.h>
#include <stdint.h>
typedef uint8_t af_u8;
typedef uint16_t af_u16;
typedef uint32_t af_u32;
typedef int32_t af_s32;
typedef uint64_t af_u64;
#endif

/* Member offsets for the layout checks below. eBPF programs have no <stddef.h>, so they use the
 * Clang builtin; every other build uses the standard offsetof, which MSVC also supports
 * (1D-P.8a). */
#if defined(__bpf__)
#define AF_RAW_OFFSETOF(type, member) __builtin_offsetof(type, member)
#else
#define AF_RAW_OFFSETOF(type, member) offsetof(type, member)
#endif

#if defined(__BYTE_ORDER__) && defined(__ORDER_LITTLE_ENDIAN__) && \
    __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error "raw_event_v1 supports little-endian hosts only"
#endif

#ifdef __cplusplus
#define AF_RAW_STATIC_ASSERT(condition, message) static_assert(condition, message)
#else
#define AF_RAW_STATIC_ASSERT(condition, message) _Static_assert(condition, message)
#endif

/* Header constants. */
#define AF_RAW_MAGIC 0xAF5Eu
#define AF_RAW_VERSION 1u
/* Upper bound of any v1 record, in bytes; the parser rejects larger sizes. */
#define AF_RAW_MAX_RECORD_BYTES 1024u

/* Record types. 16 to 31 are the file range and 32 to 47 the network range; Phase 1C defines the
 * codes below inside them. 35 (tcp_accept) and 36 (udp_connect) are named by the Phase 1C plan but
 * not defined: nothing emits them, and the parser rejects them, like every other undefined code
 * of the two ranges and the test code 255, as reserved. */
#define AF_RAW_TYPE_PROCESS_EXEC 1u
#define AF_RAW_TYPE_PROCESS_EXIT 2u
#define AF_RAW_TYPE_FILE_FIRST 16u
#define AF_RAW_TYPE_FILE_OPEN 16u
#define AF_RAW_TYPE_FILE_UNLINK 17u
#define AF_RAW_TYPE_FILE_RENAME 18u
#define AF_RAW_TYPE_FILE_LAST 31u
#define AF_RAW_TYPE_NETWORK_FIRST 32u
#define AF_RAW_TYPE_TCP_CONNECT 32u
#define AF_RAW_TYPE_TCP_ESTABLISHED 33u
#define AF_RAW_TYPE_TCP_CLOSE 34u
#define AF_RAW_TYPE_NETWORK_LAST 47u
#define AF_RAW_TYPE_TEST 255u

/* Header flags. Bits not listed for a record type must be zero. The same bit value means
 * different things for different record types. */
#define AF_RAW_FLAG_FILENAME_TRUNCATED 0x1u
#define AF_RAW_EXEC_KNOWN_FLAGS AF_RAW_FLAG_FILENAME_TRUNCATED
#define AF_RAW_EXIT_KNOWN_FLAGS 0x0u
/* File records. TRUNCATED: the requested path was longer than the field and was cut at 255 bytes.
 * READ_FAILED: the kernel program could not read the path from the caller's memory; the field is
 * empty and the path is unknown. HOW_READ_FAILED (file_open through openat2 only): the open_how
 * structure could not be read, so flags and mode are unknown and carried as zero. */
#define AF_RAW_FLAG_PATH_TRUNCATED 0x1u
#define AF_RAW_FLAG_PATH_READ_FAILED 0x2u
#define AF_RAW_FLAG_NEW_PATH_TRUNCATED 0x4u
#define AF_RAW_FLAG_NEW_PATH_READ_FAILED 0x8u
#define AF_RAW_FLAG_HOW_READ_FAILED 0x10u
#define AF_RAW_FILE_OPEN_KNOWN_FLAGS \
  (AF_RAW_FLAG_PATH_TRUNCATED | AF_RAW_FLAG_PATH_READ_FAILED | AF_RAW_FLAG_HOW_READ_FAILED)
#define AF_RAW_FILE_UNLINK_KNOWN_FLAGS (AF_RAW_FLAG_PATH_TRUNCATED | AF_RAW_FLAG_PATH_READ_FAILED)
#define AF_RAW_FILE_RENAME_KNOWN_FLAGS                                                          \
  (AF_RAW_FLAG_PATH_TRUNCATED | AF_RAW_FLAG_PATH_READ_FAILED | AF_RAW_FLAG_NEW_PATH_TRUNCATED | \
   AF_RAW_FLAG_NEW_PATH_READ_FAILED)
#define AF_RAW_TCP_KNOWN_FLAGS 0x0u

/* Text field sizes, NUL terminator included. */
#define AF_RAW_COMM_BYTES 16u
#define AF_RAW_FILENAME_BYTES 256u
#define AF_RAW_PATH_BYTES 256u

/* Which Linux ABI the numeric open flags of a file record follow: O_DIRECT, O_LARGEFILE,
 * O_DIRECTORY and O_NOFOLLOW have different values on arm and arm64 than in asm-generic (x86-64
 * and most others). The kernel program sets it from its build target. */
#define AF_RAW_ABI_LINUX_GENERIC 1u
#define AF_RAW_ABI_LINUX_ARM 2u

/* dirfd value of "relative to the current working directory" (AT_FDCWD on Linux). */
#define AF_RAW_DIRFD_CWD (-100)
/* Lowest result a file record may carry: results are 0 (success) or a negated errno. */
#define AF_RAW_MIN_RESULT (-4095)
/* Permission bits kept from a requested mode (S_IALLUGO). */
#define AF_RAW_MODE_MASK 07777u

/* Network records. */
#define AF_RAW_ADDR_BYTES 16u
#define AF_RAW_FAMILY_IPV4 4u
#define AF_RAW_FAMILY_IPV6 6u
/* TCP states as the kernel numbers them (include/net/tcp_states.h, mirrored as BPF_TCP_* in the
 * kernel's user API). */
#define AF_RAW_TCP_ESTABLISHED 1u
#define AF_RAW_TCP_SYN_SENT 2u
#define AF_RAW_TCP_SYN_RECV 3u
#define AF_RAW_TCP_FIN_WAIT1 4u
#define AF_RAW_TCP_FIN_WAIT2 5u
#define AF_RAW_TCP_TIME_WAIT 6u
#define AF_RAW_TCP_CLOSE 7u
#define AF_RAW_TCP_CLOSE_WAIT 8u
#define AF_RAW_TCP_LAST_ACK 9u
#define AF_RAW_TCP_LISTEN 10u
#define AF_RAW_TCP_CLOSING 11u
#define AF_RAW_TCP_NEW_SYN_RECV 12u
#define AF_RAW_TCP_BOUND_INACTIVE 13u
#define AF_RAW_TCP_STATE_FIRST AF_RAW_TCP_ESTABLISHED
#define AF_RAW_TCP_STATE_LAST AF_RAW_TCP_BOUND_INACTIVE
/* How the process of a network record was determined. PROCESS_CONTEXT: the transition ran in the
 * context of the task that requested it (connect). SOCKET_MAP: looked up by socket in the bounded
 * attribution map filled at connect time; the task that happened to be running is never used. */
#define AF_RAW_ATTRIBUTION_PROCESS_CONTEXT 1u
#define AF_RAW_ATTRIBUTION_SOCKET_MAP 2u

/* Common header of every record. 32 bytes. */
struct af_raw_header {
  af_u16 magic;      /* AF_RAW_MAGIC */
  af_u8 version;     /* AF_RAW_VERSION */
  af_u8 type;        /* AF_RAW_TYPE_* */
  af_u32 size;       /* total record bytes, header included */
  af_u64 kernel_seq; /* per-CPU counter value at the source; gaps hint at source-side loss */
  af_u64
      monotonic_ns; /* kernel CLOCK_MONOTONIC at the event; not UTC, not comparable across boots */
  af_u32 cpu;       /* CPU that produced the record */
  af_u32 flags;     /* AF_RAW_FLAG_* */
};

/* Process exec. 360 bytes. filename is the path the exec requested (not argv), NUL-terminated
 * within the buffer; filename_len counts the bytes before the NUL (0 to 255). */
struct af_raw_process_exec {
  struct af_raw_header header;
  af_u32 pid; /* thread group ID */
  af_u32 tid;
  af_u32 ppid; /* 0: parent unknown */
  af_u32 uid;
  af_u32 gid;
  af_u32 reserved0;
  af_u64 start_time_ns;        /* process start, kernel monotonic-since-boot nanoseconds */
  af_u64 parent_start_time_ns; /* 0: parent unknown */
  af_u64 cgroup_id;            /* 0: unknown */
  char comm[AF_RAW_COMM_BYTES];
  af_u16 filename_len;
  af_u8 reserved1[6];
  char filename[AF_RAW_FILENAME_BYTES];
};

/* Process exit. 96 bytes. */
struct af_raw_process_exit {
  struct af_raw_header header;
  af_u32 pid;
  af_u32 tid;
  af_u32 ppid; /* 0: parent unknown */
  af_u32 uid;
  af_s32 exit_code; /* raw value reported by the kernel */
  af_u32 reserved0;
  af_u64 start_time_ns;
  af_u64 parent_start_time_ns; /* 0: parent unknown */
  af_u64 cgroup_id;            /* 0: unknown */
  char comm[AF_RAW_COMM_BYTES];
};

/* File open (type 16) and unlink (type 17). 360 bytes. path is the path the system call was given
 * (not resolved, possibly relative to dirfd), NUL-terminated within the buffer; path_len counts the
 * bytes before the NUL (0 to 255). pid is the thread group ID and start_time_ns the thread group
 * leader's start, so (pid, start_time_ns) is the process key of the process records.
 * flags: open flags (ABI in abi) for file_open, the unlinkat flags for file_unlink.
 * mode: the requested permission bits when the open flags ask for creation, else 0.
 * result: 0 on success, the negated errno on failure. A returned descriptor number is not kept. */
struct af_raw_file_path {
  struct af_raw_header header;
  af_u32 pid;
  af_u32 tid;
  af_u32 uid;
  af_u32 reserved0;
  af_u64 start_time_ns; /* 0: unknown */
  af_u64 cgroup_id;     /* 0: unknown */
  char comm[AF_RAW_COMM_BYTES];
  af_s32 dirfd;
  af_s32 result;
  af_u64 flags;
  af_u32 mode;
  af_u16 path_len;
  af_u8 abi; /* AF_RAW_ABI_* */
  af_u8 reserved1;
  char path[AF_RAW_PATH_BYTES];
};

/* File rename (type 18). 616 bytes. path is the requested old path relative to dirfd, new_path the
 * requested new path relative to new_dirfd; flags are the renameat2 flags (0 for other calls). */
struct af_raw_file_rename {
  struct af_raw_header header;
  af_u32 pid;
  af_u32 tid;
  af_u32 uid;
  af_u32 reserved0;
  af_u64 start_time_ns;
  af_u64 cgroup_id;
  char comm[AF_RAW_COMM_BYTES];
  af_s32 dirfd;
  af_s32 new_dirfd;
  af_s32 result;
  af_u32 flags;
  af_u16 path_len;
  af_u16 new_path_len;
  af_u8 abi;
  af_u8 reserved1[3];
  char path[AF_RAW_PATH_BYTES];
  char new_path[AF_RAW_PATH_BYTES];
};

/* TCP connection state transition (types 32 to 34). 128 bytes. Addresses are in network byte
 * order; an IPv4 address uses the first four bytes and the rest are zero. Ports are in host byte
 * order, 0 when not assigned yet. The process fields describe the process the socket is attributed
 * to (see attribution), which is not necessarily the task running at the transition.
 * socket_cookie is the kernel's identifier of the socket, the same in every record of one
 * connection; 0 when unknown. */
struct af_raw_tcp_state {
  struct af_raw_header header;
  af_u32 pid;
  af_u32 tid; /* thread that called connect */
  af_u32 uid;
  af_u32 reserved0;
  af_u64 start_time_ns;
  af_u64 cgroup_id;
  char comm[AF_RAW_COMM_BYTES];
  af_u8 src_addr[AF_RAW_ADDR_BYTES];
  af_u8 dst_addr[AF_RAW_ADDR_BYTES];
  af_u16 src_port;
  af_u16 dst_port;
  af_u8 family;      /* AF_RAW_FAMILY_* */
  af_u8 old_state;   /* AF_RAW_TCP_* */
  af_u8 new_state;   /* AF_RAW_TCP_* */
  af_u8 attribution; /* AF_RAW_ATTRIBUTION_* */
  af_u64 socket_cookie;
};

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_header) == 32, "af_raw_header must be 32 bytes");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_header, size) == 4, "header.size offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_header, kernel_seq) == 8,
                     "header.kernel_seq offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_header, monotonic_ns) == 16,
                     "header.monotonic_ns offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_header, flags) == 28, "header.flags offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exec) == 360,
                     "af_raw_process_exec must be 360 bytes");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exec, pid) == 32, "exec.pid offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exec, start_time_ns) == 56,
                     "exec.start_time_ns offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exec, cgroup_id) == 72,
                     "exec.cgroup_id offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exec, comm) == 80, "exec.comm offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exec, filename_len) == 96,
                     "exec.filename_len offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exec, filename) == 104,
                     "exec.filename offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exit) == 96,
                     "af_raw_process_exit must be 96 bytes");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exit, exit_code) == 48,
                     "exit.exit_code offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exit, start_time_ns) == 56,
                     "exit.start_time_ns offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_process_exit, comm) == 80, "exit.comm offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_file_path) == 360, "af_raw_file_path must be 360 bytes");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_path, start_time_ns) == 48,
                     "file_path.start_time_ns offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_path, comm) == 64, "file_path.comm offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_path, dirfd) == 80,
                     "file_path.dirfd offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_path, flags) == 88,
                     "file_path.flags offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_path, mode) == 96, "file_path.mode offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_path, path_len) == 100,
                     "file_path.path_len offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_path, path) == 104,
                     "file_path.path offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_file_rename) == 616,
                     "af_raw_file_rename must be 616 bytes");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_rename, dirfd) == 80,
                     "file_rename.dirfd offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_rename, result) == 88,
                     "file_rename.result offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_rename, path_len) == 96,
                     "file_rename.path_len offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_rename, path) == 104,
                     "file_rename.path offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_file_rename, new_path) == 360,
                     "file_rename.new_path offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_tcp_state) == 128, "af_raw_tcp_state must be 128 bytes");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_tcp_state, comm) == 64, "tcp.comm offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_tcp_state, src_addr) == 80,
                     "tcp.src_addr offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_tcp_state, dst_addr) == 96,
                     "tcp.dst_addr offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_tcp_state, src_port) == 112,
                     "tcp.src_port offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_tcp_state, family) == 116, "tcp.family offset");
AF_RAW_STATIC_ASSERT(AF_RAW_OFFSETOF(struct af_raw_tcp_state, socket_cookie) == 120,
                     "tcp.socket_cookie offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_file_rename) <= AF_RAW_MAX_RECORD_BYTES,
                     "rename record exceeds the v1 maximum");
AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exec) <= AF_RAW_MAX_RECORD_BYTES,
                     "exec record exceeds the v1 maximum");
AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exit) <= AF_RAW_MAX_RECORD_BYTES,
                     "exit record exceeds the v1 maximum");

/* NOLINTEND */

#endif /* AGENTFORGE_SENSOR_WIRE_RAW_EVENT_V1_H */
