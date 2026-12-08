/*
 * ForgeSensor file metadata programs (Phase 1C).
 *
 * Copyright (c) 2026 J-Wise Tech Solutions. Kernel-side program source declared to the kernel as
 * "Dual BSD/GPL" (provisional, DEC-1B-02, OD-06), like af_process.bpf.c. No distribution of the
 * compiled object outside J-Wise Tech Solutions before the legal review (ADR-0009, section 3).
 *
 * Hooks: BTF-typed tracepoints tp_btf/sys_enter and tp_btf/sys_exit (ADR-0015). They attach through
 * the BPF syscall alone, like the process hooks, so the loader still needs only CAP_BPF and
 * CAP_PERFMON. Both fire for every system call of every task on the host: the programs return
 * after comparing the system call number, and do nothing else, for every call they do not decode.
 *
 * Decoded calls: openat, openat2, unlinkat, renameat, renameat2, and on x86-64 also the legacy
 * open, creat, unlink and rename. Nothing else is observed: no read, write, mmap, truncate, link,
 * mkdir, chmod or any other path call (the coverage report lists what is not observed).
 *
 * What is read, and only for tasks whose cgroup v2 ID is in af_cgroups:
 *   - the call's scalar arguments (directory descriptor number, flags, mode);
 *   - the requested path string, at most 255 bytes, from the caller's memory;
 *   - for openat2, the first 16 bytes of the open_how structure (flags and mode);
 *   - the call's result, kept only as 0 or the negated errno.
 * Never read: file contents, buffers of read or write calls, argv, the environment, or the
 * descriptor number a successful open returned.
 *
 * The path is read when the call returns, not when it starts: by then the kernel has just read the
 * same memory, so it is resident and the read does not fault. The price is that another thread of
 * the process could have changed the buffer in between, so the record shows what the buffer held
 * at return (REC-1C-03). The path is what the process asked for: not resolved, not normalized,
 * possibly relative. Userspace redacts it before anything is written (redaction policy).
 *
 * 32-bit (compat) tasks use other system call numbers and are not decoded; their entries are
 * counted for in-scope tasks (file_compat_ignored) so that the gap is visible.
 */
#include "vmlinux.h"

#include <bpf/bpf_core_read.h>
#include <bpf/bpf_helpers.h>
#include <bpf/bpf_tracing.h>

#include "agentforge/sensor/wire/raw_event_v1.h"
#include "af_process_abi.h"

#include "af_common.bpf.h"

char LICENSE[] SEC("license") = "Dual BSD/GPL";

/* Set by the loader before loading: AF_FILE_OPEN_MODE_*. */
const volatile __u32 af_file_open_mode = AF_FILE_OPEN_MODE_ALL;

/* Which decoded call; 0 is "not decoded". */
#define AF_FILE_NONE 0u
#define AF_FILE_OPENAT 1u
#define AF_FILE_OPENAT2 2u
#define AF_FILE_UNLINKAT 3u
#define AF_FILE_RENAMEAT 4u
#define AF_FILE_RENAMEAT2 5u
#define AF_FILE_OPEN 6u
#define AF_FILE_CREAT 7u
#define AF_FILE_UNLINK 8u
#define AF_FILE_RENAME 9u

/* Open flags with the same value in every Linux ABI (include/uapi/asm-generic/fcntl.h). */
#define AF_O_WRONLY 01u
#define AF_O_RDWR 02u
#define AF_O_CREAT 0100u
#define AF_O_TRUNC 01000u
#define AF_O_APPEND 02000u
#define AF_O_TMPFILE_BIT 020000000u /* __O_TMPFILE */
#define AF_O_WRITE_INTENT (AF_O_WRONLY | AF_O_RDWR | AF_O_CREAT | AF_O_TRUNC | AF_O_APPEND)
#define AF_O_HAS_MODE (AF_O_CREAT | AF_O_TMPFILE_BIT)

/*
 * System call numbers and register layout per build target. The numbers are the 64-bit ABI's; a
 * target that is not listed does not build, so no number is ever guessed.
 */
#if defined(__TARGET_ARCH_arm64)

#define AF_FILE_ABI AF_RAW_ABI_LINUX_ARM
#define AF_NR_UNLINKAT 35
#define AF_NR_RENAMEAT 38
#define AF_NR_OPENAT 56
#define AF_NR_RENAMEAT2 276
#define AF_NR_OPENAT2 437
#define AF_PSR_MODE32_BIT 0x10ull

#define AF_ARG1(regs) ((regs)->regs[0])
#define AF_ARG2(regs) ((regs)->regs[1])
#define AF_ARG3(regs) ((regs)->regs[2])
#define AF_ARG4(regs) ((regs)->regs[3])
#define AF_ARG5(regs) ((regs)->regs[4])

/* A task running 32-bit code (AArch32 at EL0). */
static __always_inline int af_is_compat(struct pt_regs *regs, long nr) {
  return (regs->pstate & AF_PSR_MODE32_BIT) != 0;
}

/* At exit x0 holds the result; the number is kept in syscallno. */
static __always_inline long af_exit_nr(struct pt_regs *regs) { return regs->syscallno; }

static __always_inline __u32 af_file_kind(long nr) {
  switch (nr) {
    case AF_NR_OPENAT:
      return AF_FILE_OPENAT;
    case AF_NR_OPENAT2:
      return AF_FILE_OPENAT2;
    case AF_NR_UNLINKAT:
      return AF_FILE_UNLINKAT;
    case AF_NR_RENAMEAT:
      return AF_FILE_RENAMEAT;
    case AF_NR_RENAMEAT2:
      return AF_FILE_RENAMEAT2;
    default:
      return AF_FILE_NONE;
  }
}

#elif defined(__TARGET_ARCH_x86)

#define AF_FILE_ABI AF_RAW_ABI_LINUX_GENERIC
#define AF_NR_OPEN 2
#define AF_NR_RENAME 82
#define AF_NR_CREAT 85
#define AF_NR_UNLINK 87
#define AF_NR_OPENAT 257
#define AF_NR_UNLINKAT 263
#define AF_NR_RENAMEAT 264
#define AF_NR_RENAMEAT2 316
#define AF_NR_OPENAT2 437
#define AF_TS_COMPAT 0x2u
#define AF_X32_SYSCALL_BIT 0x40000000l

#define AF_ARG1(regs) ((regs)->di)
#define AF_ARG2(regs) ((regs)->si)
#define AF_ARG3(regs) ((regs)->dx)
#define AF_ARG4(regs) ((regs)->r10)
#define AF_ARG5(regs) ((regs)->r8)

/* A call through the 32-bit entry (TS_COMPAT, set for the whole call) or in the x32 ABI. */
static __always_inline int af_is_compat(struct pt_regs *regs, long nr) {
  struct task_struct *task = bpf_get_current_task_btf();

  return (task->thread_info.status & AF_TS_COMPAT) != 0 || (nr & AF_X32_SYSCALL_BIT) != 0;
}

static __always_inline long af_exit_nr(struct pt_regs *regs) { return regs->orig_ax; }

static __always_inline __u32 af_file_kind(long nr) {
  switch (nr) {
    case AF_NR_OPENAT:
      return AF_FILE_OPENAT;
    case AF_NR_OPENAT2:
      return AF_FILE_OPENAT2;
    case AF_NR_UNLINKAT:
      return AF_FILE_UNLINKAT;
    case AF_NR_RENAMEAT:
      return AF_FILE_RENAMEAT;
    case AF_NR_RENAMEAT2:
      return AF_FILE_RENAMEAT2;
    case AF_NR_OPEN:
      return AF_FILE_OPEN;
    case AF_NR_CREAT:
      return AF_FILE_CREAT;
    case AF_NR_UNLINK:
      return AF_FILE_UNLINK;
    case AF_NR_RENAME:
      return AF_FILE_RENAME;
    default:
      return AF_FILE_NONE;
  }
}

#else
#error "af_file.bpf.c knows the system call numbers of arm64 and x86-64 only"
#endif

/* What the entry half keeps for the exit half. Pointers are user addresses, never dereferenced
 * in the kernel's address space. */
struct af_file_call {
  __u64 path_ptr;
  __u64 aux_ptr; /* rename: the new path; openat2: the open_how structure */
  __u64 flags;
  __s32 dirfd;
  __s32 new_dirfd;
  __u32 mode;
  __u32 kind; /* AF_FILE_* */
};

/* The part of struct open_how this program reads (its first two members). */
struct af_open_how {
  __u64 flags;
  __u64 mode;
};

/*
 * Calls between their entry and their exit, by thread. LRU: an entry whose exit never comes (the
 * thread was killed inside the call) is evicted instead of filling the map for good. An evicted
 * entry of a call still in flight shows as file_exit_without_enter.
 */
struct {
  __uint(type, BPF_MAP_TYPE_LRU_HASH);
  __uint(max_entries, AF_FILE_MAX_CALLS);
  __type(key, __u64);
  __type(value, struct af_file_call);
} af_file_calls SEC(".maps");

SEC("tp_btf/sys_enter")
int BPF_PROG(af_file_enter, struct pt_regs *regs, long id) {
  struct af_kernel_counters *counters;
  struct af_file_call call = {};
  __u64 pid_tgid;
  __u32 kind;

  if (af_is_compat(regs, id)) {
    if (af_in_scope(bpf_get_current_cgroup_id())) {
      counters = af_counters_this_cpu();
      if (counters != NULL) {
        counters->file_compat_ignored++;
      }
    }
    return 0;
  }
  kind = af_file_kind(id);
  if (kind == AF_FILE_NONE) {
    return 0; /* every other system call of every task: nothing read, nothing counted */
  }
  counters = af_counters_this_cpu();
  if (counters == NULL) {
    return 0;
  }
  counters->file_enter_seen++;
  if (!af_in_scope(bpf_get_current_cgroup_id())) {
    counters->file_enter_filtered++;
    return 0;
  }

  call.kind = kind;
  call.dirfd = AF_RAW_DIRFD_CWD;
  call.new_dirfd = AF_RAW_DIRFD_CWD;
  switch (kind) {
    case AF_FILE_OPENAT: /* (dirfd, path, flags, mode) */
      call.dirfd = (__s32)AF_ARG1(regs);
      call.path_ptr = AF_ARG2(regs);
      call.flags = (__u32)AF_ARG3(regs);
      call.mode = (__u32)AF_ARG4(regs);
      break;
    case AF_FILE_OPENAT2: /* (dirfd, path, how, size) */
      call.dirfd = (__s32)AF_ARG1(regs);
      call.path_ptr = AF_ARG2(regs);
      call.aux_ptr = AF_ARG3(regs);
      break;
    case AF_FILE_UNLINKAT: /* (dirfd, path, flags) */
      call.dirfd = (__s32)AF_ARG1(regs);
      call.path_ptr = AF_ARG2(regs);
      call.flags = (__u32)AF_ARG3(regs);
      break;
    case AF_FILE_RENAMEAT2: /* (olddirfd, oldpath, newdirfd, newpath, flags) */
      call.flags = (__u32)AF_ARG5(regs);
      __attribute__((fallthrough));
    case AF_FILE_RENAMEAT: /* (olddirfd, oldpath, newdirfd, newpath) */
      call.dirfd = (__s32)AF_ARG1(regs);
      call.path_ptr = AF_ARG2(regs);
      call.new_dirfd = (__s32)AF_ARG3(regs);
      call.aux_ptr = AF_ARG4(regs);
      break;
    case AF_FILE_OPEN: /* (path, flags, mode) */
      call.path_ptr = AF_ARG1(regs);
      call.flags = (__u32)AF_ARG2(regs);
      call.mode = (__u32)AF_ARG3(regs);
      break;
    case AF_FILE_CREAT: /* (path, mode): open with O_CREAT | O_WRONLY | O_TRUNC */
      call.path_ptr = AF_ARG1(regs);
      call.flags = AF_O_CREAT | AF_O_WRONLY | AF_O_TRUNC;
      call.mode = (__u32)AF_ARG2(regs);
      break;
    case AF_FILE_UNLINK: /* (path) */
      call.path_ptr = AF_ARG1(regs);
      break;
    default: /* AF_FILE_RENAME: (oldpath, newpath) */
      call.path_ptr = AF_ARG1(regs);
      call.aux_ptr = AF_ARG2(regs);
      break;
  }

  pid_tgid = bpf_get_current_pid_tgid();
  if (bpf_map_update_elem(&af_file_calls, &pid_tgid, &call, BPF_ANY) != 0) {
    counters->file_store_failed++;
    return 0;
  }
  counters->file_stored++;
  return 0;
}

/*
 * Copies the requested path from the caller's memory into a zeroed field of AF_RAW_PATH_BYTES and
 * returns the header flags to set. Nothing but the string is copied: bytes after its terminator
 * stay zero. A path that cannot be read leaves the field empty, never partly filled.
 */
static __always_inline __u32 af_read_path(char *field, __u16 *length, __u64 user_ptr,
                                          __u32 truncated_flag, __u32 failed_flag) {
  char next = 0;
  long copied = bpf_probe_read_user_str(field, AF_RAW_PATH_BYTES, (const void *)user_ptr);

  if (copied <= 0) {
    __builtin_memset(field, 0, AF_RAW_PATH_BYTES);
    *length = 0;
    return failed_flag;
  }
  if (copied < AF_RAW_PATH_BYTES) {
    *length = (__u16)(copied - 1); /* copied counts the terminator */
    return 0;
  }
  /* The field is full: 255 bytes and a terminator. The path was cut unless it ends exactly here;
   * when the next byte cannot be read, it is reported as cut. */
  *length = AF_RAW_PATH_BYTES - 1;
  if (bpf_probe_read_user(&next, sizeof(next),
                          (const void *)(user_ptr + (AF_RAW_PATH_BYTES - 1))) == 0 &&
      next == 0) {
    return 0;
  }
  return truncated_flag;
}

/* 0 on success, the negated errno on failure. A returned descriptor number is not kept. */
static __always_inline __s32 af_result(long ret) {
  if (ret >= 0) {
    return 0;
  }
  return ret < AF_RAW_MIN_RESULT ? AF_RAW_MIN_RESULT : (__s32)ret;
}

static __always_inline int af_emit_path(struct af_kernel_counters *counters,
                                        const struct af_file_call *call, long ret,
                                        __u64 cgroup_id) {
  struct af_raw_file_path *record;
  struct af_open_how how = {};
  __u64 flags = call->flags;
  __u32 mode = call->mode;
  __u32 header_flags = 0;
  __u64 kernel_seq;
  long failed;
  int is_open = call->kind != AF_FILE_UNLINKAT && call->kind != AF_FILE_UNLINK;

  if (call->kind == AF_FILE_OPENAT2) {
    if (bpf_probe_read_user(&how, sizeof(how), (const void *)call->aux_ptr) != 0) {
      header_flags |= AF_RAW_FLAG_HOW_READ_FAILED;
      flags = 0;
      mode = 0;
    } else {
      flags = how.flags;
      mode = (__u32)how.mode;
    }
  }
  if (is_open) {
    /* Unknown flags are reported, not skipped: the open may have been for writing. */
    if (af_file_open_mode == AF_FILE_OPEN_MODE_WRITE_INTENT &&
        (header_flags & AF_RAW_FLAG_HOW_READ_FAILED) == 0 && (flags & AF_O_WRITE_INTENT) == 0) {
      counters->file_skipped_by_mode++;
      return 0;
    }
    mode = (flags & AF_O_HAS_MODE) != 0 ? (mode & AF_RAW_MODE_MASK) : 0;
  } else {
    mode = 0;
  }

  kernel_seq = af_next_seq(counters);
  record = bpf_ringbuf_reserve(&af_events, sizeof(*record), 0);
  if (record == NULL) {
    counters->file_rb_reserve_failed++;
    return 0;
  }
  /* Ring buffer memory is not zeroed: padding and the unused part of the path must be. */
  __builtin_memset(record, 0, sizeof(*record));
  af_fill_header(&record->header, is_open ? AF_RAW_TYPE_FILE_OPEN : AF_RAW_TYPE_FILE_UNLINK,
                 sizeof(*record), kernel_seq);
  failed = af_fill_current_task((struct af_task_prefix *)record, cgroup_id);
  record->dirfd = call->dirfd;
  record->result = af_result(ret);
  record->flags = flags;
  record->mode = mode;
  record->abi = AF_FILE_ABI;
  header_flags |= af_read_path(record->path, &record->path_len, call->path_ptr,
                               AF_RAW_FLAG_PATH_TRUNCATED, AF_RAW_FLAG_PATH_READ_FAILED);
  record->header.flags = header_flags;

  if (failed != 0 ||
      (header_flags & (AF_RAW_FLAG_PATH_READ_FAILED | AF_RAW_FLAG_HOW_READ_FAILED)) != 0) {
    counters->file_read_errors++;
  }
  counters->file_emitted++;
  bpf_ringbuf_submit(record, 0);
  return 0;
}

static __always_inline int af_emit_rename(struct af_kernel_counters *counters,
                                          const struct af_file_call *call, long ret,
                                          __u64 cgroup_id) {
  struct af_raw_file_rename *record;
  __u32 header_flags = 0;
  __u64 kernel_seq;
  long failed;

  kernel_seq = af_next_seq(counters);
  record = bpf_ringbuf_reserve(&af_events, sizeof(*record), 0);
  if (record == NULL) {
    counters->file_rb_reserve_failed++;
    return 0;
  }
  __builtin_memset(record, 0, sizeof(*record));
  af_fill_header(&record->header, AF_RAW_TYPE_FILE_RENAME, sizeof(*record), kernel_seq);
  failed = af_fill_current_task((struct af_task_prefix *)record, cgroup_id);
  record->dirfd = call->dirfd;
  record->new_dirfd = call->new_dirfd;
  record->result = af_result(ret);
  record->flags = (__u32)call->flags;
  record->abi = AF_FILE_ABI;
  header_flags |= af_read_path(record->path, &record->path_len, call->path_ptr,
                               AF_RAW_FLAG_PATH_TRUNCATED, AF_RAW_FLAG_PATH_READ_FAILED);
  header_flags |= af_read_path(record->new_path, &record->new_path_len, call->aux_ptr,
                               AF_RAW_FLAG_NEW_PATH_TRUNCATED, AF_RAW_FLAG_NEW_PATH_READ_FAILED);
  record->header.flags = header_flags;

  if (failed != 0 ||
      (header_flags & (AF_RAW_FLAG_PATH_READ_FAILED | AF_RAW_FLAG_NEW_PATH_READ_FAILED)) != 0) {
    counters->file_read_errors++;
  }
  counters->file_emitted++;
  bpf_ringbuf_submit(record, 0);
  return 0;
}

SEC("tp_btf/sys_exit")
int BPF_PROG(af_file_exit, struct pt_regs *regs, long ret) {
  struct af_kernel_counters *counters;
  struct af_file_call *stored;
  struct af_file_call call;
  __u64 pid_tgid, cgroup_id;
  long nr = af_exit_nr(regs);
  __u32 kind;

  if (af_is_compat(regs, nr)) {
    return 0; /* counted at entry */
  }
  kind = af_file_kind(nr);
  if (kind == AF_FILE_NONE) {
    return 0;
  }
  counters = af_counters_this_cpu();
  if (counters == NULL) {
    return 0;
  }
  counters->file_exit_seen++;
  cgroup_id = bpf_get_current_cgroup_id();
  if (!af_in_scope(cgroup_id)) {
    counters->file_exit_filtered++;
    return 0;
  }

  pid_tgid = bpf_get_current_pid_tgid();
  stored = bpf_map_lookup_elem(&af_file_calls, &pid_tgid);
  if (stored == NULL) {
    /* The sensor attached during the call, or the entry was evicted or never stored. */
    counters->file_exit_without_enter++;
    return 0;
  }
  call = *stored;
  bpf_map_delete_elem(&af_file_calls, &pid_tgid);
  if (call.kind != kind) {
    /* Arguments of another call of this thread whose exit was never seen: not this call's. */
    counters->file_exit_without_enter++;
    return 0;
  }

  if (kind == AF_FILE_RENAMEAT || kind == AF_FILE_RENAMEAT2 || kind == AF_FILE_RENAME) {
    return af_emit_rename(counters, &call, ret, cgroup_id);
  }
  return af_emit_path(counters, &call, ret, cgroup_id);
}
