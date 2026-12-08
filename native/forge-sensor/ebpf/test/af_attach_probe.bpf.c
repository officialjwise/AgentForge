/*
 * Test-only BPF object for the Phase 1B attach-failure runs. Never loaded by default.
 *
 * Copyright (c) 2026 J-Wise Tech Solutions. Declared to the kernel as "Dual BSD/GPL" (provisional,
 * DEC-1B-02), like af_process.bpf.c.
 *
 * The program is a raw tracepoint program for a tracepoint name the kernel does not have. Loading
 * succeeds (a raw tracepoint is resolved by name only when it is attached); attaching fails with a
 * real kernel error (ENOENT). The loader attaches it as an extra hook, required or optional, to
 * show that a required hook failure fails closed and an optional one degrades the sensor, without
 * any synthetic substitution. It never fires and emits nothing.
 */
#include "vmlinux.h"

#include <bpf/bpf_helpers.h>

char LICENSE[] SEC("license") = "Dual BSD/GPL";

SEC("raw_tp/af_no_such_tracepoint")
int af_missing_tp(void *ctx) { return 0; }
