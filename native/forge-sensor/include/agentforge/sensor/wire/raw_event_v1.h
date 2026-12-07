/*
 * ForgeSensor raw wire layout, version 1 (Phase 1A).
 *
 * The binary records a kernel program (Phase 1B) writes into a BPF ring buffer and userspace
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
 *   version and a privacy review.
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
#include <stdint.h>
typedef uint8_t af_u8;
typedef uint16_t af_u16;
typedef uint32_t af_u32;
typedef int32_t af_s32;
typedef uint64_t af_u64;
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

/* Record types. 16 to 31 are reserved for file events and 32 to 47 for network events (both
 * defined by Phase 1C); 255 is reserved for tests. Reserved codes are rejected in v1. */
#define AF_RAW_TYPE_PROCESS_EXEC 1u
#define AF_RAW_TYPE_PROCESS_EXIT 2u
#define AF_RAW_TYPE_FILE_FIRST 16u
#define AF_RAW_TYPE_FILE_LAST 31u
#define AF_RAW_TYPE_NETWORK_FIRST 32u
#define AF_RAW_TYPE_NETWORK_LAST 47u
#define AF_RAW_TYPE_TEST 255u

/* Header flags. Bits not listed for a record type must be zero. */
#define AF_RAW_FLAG_FILENAME_TRUNCATED 0x1u
#define AF_RAW_EXEC_KNOWN_FLAGS AF_RAW_FLAG_FILENAME_TRUNCATED
#define AF_RAW_EXIT_KNOWN_FLAGS 0x0u

/* Text field sizes, NUL terminator included. */
#define AF_RAW_COMM_BYTES 16u
#define AF_RAW_FILENAME_BYTES 256u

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

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_header) == 32, "af_raw_header must be 32 bytes");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_header, size) == 4, "header.size offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_header, kernel_seq) == 8,
                     "header.kernel_seq offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_header, monotonic_ns) == 16,
                     "header.monotonic_ns offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_header, flags) == 28, "header.flags offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exec) == 360,
                     "af_raw_process_exec must be 360 bytes");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exec, pid) == 32, "exec.pid offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exec, start_time_ns) == 56,
                     "exec.start_time_ns offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exec, cgroup_id) == 72,
                     "exec.cgroup_id offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exec, comm) == 80,
                     "exec.comm offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exec, filename_len) == 96,
                     "exec.filename_len offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exec, filename) == 104,
                     "exec.filename offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exit) == 96,
                     "af_raw_process_exit must be 96 bytes");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exit, exit_code) == 48,
                     "exit.exit_code offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exit, start_time_ns) == 56,
                     "exit.start_time_ns offset");
AF_RAW_STATIC_ASSERT(__builtin_offsetof(struct af_raw_process_exit, comm) == 80,
                     "exit.comm offset");

AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exec) <= AF_RAW_MAX_RECORD_BYTES,
                     "exec record exceeds the v1 maximum");
AF_RAW_STATIC_ASSERT(sizeof(struct af_raw_process_exit) <= AF_RAW_MAX_RECORD_BYTES,
                     "exit record exceeds the v1 maximum");

/* NOLINTEND */

#endif /* AGENTFORGE_SENSOR_WIRE_RAW_EVENT_V1_H */
