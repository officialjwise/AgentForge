# Windows compatibility assessment of the native code (repository only)

| Field | Value |
| --- | --- |
| Status | **Assessment and plan.** Nothing is changed by it. Based on reading the repository at `a5898c1` (the native code is the same at `5946676`). The Windows machine was not accessed (DEC-1D-29, DEC-1D-32) |
| Decision | DEC-1D-29: Windows is a commercial product requirement; one shared core with OS-specific adapters; three tracks |
| Related | [Phase 1D-P plan](phase-1d-p-plan.md) slice 1D-P.8; [environment matrix](../operations/environment-matrix.md) ("Windows: not supported for native code"); ADR-0008 |
| Method | A read-only survey of `native/forge-sensor`, CMake, vcpkg, CI and the contracts, with file and line evidence; the main claims were checked again by hand |

## 1. The three tracks

| Track | What it is | What it does not assume |
| --- | --- | --- |
| A. Portable core on Windows | The existing platform-independent C++ (parser, pipeline, sequencing, health, transport framing and protocol, spool format and logic, sender, receiver logic, delivery composition) built and tested with MSVC or clang-cl | Nothing about kernel telemetry |
| B. Native Windows telemetry | A Windows `EventSource` adapter using ETW and other approved Windows APIs, producing records under the shared contracts | That eBPF hooks, cgroups, `boot_id` or Linux process identity carry over. Each field needs a Windows mapping and an ADR |
| C. Cross-platform evidence and transport | A Windows collector delivering to a Linux receiver and back; spool files and exports read across platforms; contract fixtures identical on both | That a Linux result says anything about Windows behaviour |

## 2. What the repository contains today

**Inventory by OS dependence.**

| Class | Components |
| --- | --- |
| Portable (standard C++, OpenSSL EVP, nlohmann-json) | `agentforge_sensor` (core), mock source, lab checker, `agentforge_sensor_transport`, spool format and logic (`spool/src`), `agentforge_sensor_spool_testing` (in-memory file system with a crash model), `agentforge_sensor_delivery`, `agentforge_sensor_sender`, most of `agentforge_sensor_receiver`, fuzz replays, the portable microbenchmarks |
| POSIX-dependent | `spool/posix/posix_file_system.cpp` (open with `O_CLOEXEC`/`O_NOFOLLOW`, `fsync`/`F_FULLFSYNC`, `pread`, `lstat`, `geteuid`, `fchmod` 0600, `mkdir` 0700, `rename`, directory fsync with `O_DIRECTORY`); `agentforge_sensor_tls` and `forge-dev-pki` (a custom OpenSSL BIO over an `int` socket with `send`/`recv` and `errno`, non-blocking `fcntl`, `poll` with a wake pipe, `MSG_NOSIGNAL`/`SO_NOSIGPIPE`, key-file owner and mode checks); the collector library and the receiver executables through TLS and the POSIX file system; the loopback tests (`mkdtemp`) |
| Linux-only | `native/forge-sensor/linux` (clock from `clock_gettime` and `adjtimex`, `/proc/self/status` capabilities, cgroup paths), the libbpf loader and `forge_sensor_smoke`, the eBPF programs, `af_lab_workload`, every lab script, `scripts/verify-ebpf-env.sh` |

There is no `getrandom` call: all randomness comes from OpenSSL (`RAND_bytes`, `RAND_priv_bytes`), which is available on Windows.

**Abstraction seams that already exist.**

- `SpoolFileSystem` and `WritableFile`, the cleanest seam: the spool, the epoch store and the receiver's files use it.
- `transport::Connection`, `Connector` and `Listener`.
- `Clock`, with a portable `SystemClock`.
- `EventSource`, `HealthReporter`, and the collector's injectable `Dependencies`.

**Where POSIX leaks through those seams.**

- The file status contract carries POSIX permission bits and "owned by the process user" (`file_system.hpp:25-28`); the spool, the epoch store and the receiver check them.
- `/` is the path separator by contract (`file_system.hpp:14`) and is hard-coded in the spool, the epoch store and the receiver's files.
- The TLS layer has no socket abstraction: OpenSSL logic and POSIX sockets are mixed in `tls.cpp`.
- The configuration loader and redaction accept only `/`-rooted paths.

**Build system.**

- `cmake/AgentForgeBuildOptions.cmake:4-9` stops the configure step for any compiler but GCC, Clang and Apple Clang, so MSVC fails at once.
- The warning and sanitizer flags are GCC-style only; there is no MSVC or clang-cl branch.
- `linux/` and `ebpf/` are correctly gated on Linux, but `spool/posix` and `tls/` are built unconditionally.
- `vcpkg.json` declares `"supports": "!windows"`.
- There is no Windows preset and no triplet.
- `raw_event_v1.h` uses `__builtin_offsetof` (31 times), including in C mode. MSVC support is not verified; `offsetof` is the portable form.

**Tests.**

- Most portable test executables should compile once the build issues are fixed: core, allocation, transport, sender, delivery, receiver, fuzz corpus replay.
- The spool test executable includes `posix_file_system_test.cpp`.
- The TLS tests use raw sockets, `mkdtemp`, `chmod`, `popen` and symlinks.
- Two ctest entries labelled `portable` are bash scripts that need `python3`, `jq` and `kill`.
- There is no `.gitattributes`: a Windows checkout with automatic CRLF conversion could break the byte-exact golden files and fuzz corpora.

**CI.** Eleven jobs run on `ubuntu-24.04`; one manual job runs on `macos-15`; none runs on Windows. The vcpkg setup action uses bash and `bootstrap-vcpkg.sh`.

**Contract fields with Linux semantics** (track B must map each one):

| Field | Linux meaning |
| --- | --- |
| `boot_id` | A UUID from `/proc/sys/kernel/random/boot_id`, part of the stream key |
| `monotonic_ns` | `CLOCK_MONOTONIC`, the clock domain of `bpf_ktime_get_ns` |
| `time_uncertainty_ns` | From `adjtimex` |
| Process identity | `pid` (u32), `start_time_ns`, `uid` (u32), `comm` (16-byte task name); process key `(pid, start_time_ns, boot_id)` |
| `exit_code` | The raw wait status |
| `cgroup_id`, `cgroup_path`, `cgroup_allowlist` | Workload scope |
| File events | Linux syscall operations, `dirfd`, Linux open flags and ABI, POSIX mode, Linux errno |
| Network events | Kernel TCP state names, `socket_cookie` |
| Capability report | Kernel release, BTF, ring size, capabilities, libbpf |

## 3. Required platform boundaries

For track A, the work is to make the existing seams complete, not to create a Windows copy of anything:

1. **File system.**
   - Split `spool/posix` out of `agentforge_sensor_spool` into its own target, and add a Windows implementation of `SpoolFileSystem`.
   - Abstract the file status contract from POSIX mode bits to "private to the service identity", checked on Windows through the file's owner and its ACL.
   - Define atomic replace (`ReplaceFileW` or `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING` and `MOVEFILE_WRITE_THROUGH`) and the durability primitive (`FlushFileBuffers`). Windows has no portable directory fsync; the durability argument for rename must be restated for NTFS in the ADR.
   - Make path handling separator-aware, inside the file-system seam.
2. **Sockets and TLS.** A socket seam under the TLS layer: a POSIX implementation and a Winsock one (`SOCKET`, `WSAPoll` or event objects, `WSAGetLastError`), with OpenSSL's TLS logic shared.
3. **Clock.** The portable `SystemClock` already exists. A Windows clock adapter (`QueryPerformanceCounter`, UTC from `GetSystemTimePreciseAsFileTime`) and its uncertainty model belong to track B.
4. **Build.** MSVC and clang-cl branches in `AgentForgeBuildOptions.cmake` (warning set, `/W4 /WX` or an equivalent, no sanitizers except ASan where supported); a Windows preset; an `x64-windows` triplet; remove `!windows` from `vcpkg.json` once the build works. `offsetof` in place of `__builtin_offsetof`.
5. **Repository.** A `.gitattributes` that keeps golden files, corpora and scripts byte-exact (`-text` or `eol=lf`).
6. **Tests.** The POSIX-specific tests move behind the POSIX targets; the two bash entries get a label other than `portable`, or C++ equivalents.

Each of these changes product code and needs its own approval under the Windows track; none is authorized now.

## 4. Milestones

| Milestone | Content | Earliest boundary | Environment |
| --- | --- | --- | --- |
| W-0 | This assessment; an ADR for the Windows platform seams (file system, sockets, clock, permissions) | Now (planning) | None |
| W-1 | Portable core and portable tests build and pass with MSVC and clang-cl; a GitHub-hosted Windows CI job (compile and portable tests, no secrets) | After the Phase 1D merge, as 1D-P.8a, independent of capacity work | GitHub-hosted `windows` runner first; the owner's machine after authorization |
| W-2 | Windows `SpoolFileSystem` and socket seam; the spool, sender, receiver and loopback tests on Windows; cross-platform spool and export fixtures (track C) | After W-1 | Same |
| W-3 | Portable microbenchmarks on Windows, labelled as such (serialization, spool format, framing) | After W-1 and the 1D-P.2 harness conventions (1D-P.8b) | Owner's machine, quiet host |
| W-4 | Windows collector to Linux receiver and back, over TLS (track C) | After W-2 | Owner's machine plus the Linux lab or a cloud VM, each authorized |

The earliest **compilation** milestone is W-1, right after the Phase 1D merge. The earliest **benchmark** milestone is W-3. Benchmarks on Windows say nothing about Linux capacity, and the reverse is equally true.

## 5. Native Windows telemetry (track B), proposed roadmap

Track B is a new product capability. It needs SRS requirements (none exists), an ADR and a phase of its own. It is **not** a 1D-P slice. The steps below are a proposal; every Windows API named is to be confirmed against Microsoft's documentation during the ADR.

| Step | Content |
| --- | --- |
| B-0 Requirements | SRS entries for Windows process, file and network metadata; privacy rules equal to Linux's (no payloads, no argv or environment by default) |
| B-1 Contract mapping ADR | Windows meanings for boot identity (Windows has no `boot_id` UUID; the boot identity must be derived and its uniqueness argued), monotonic time, process identity (PID reuse, process start time), workload scope (no cgroups: job objects, process trees or containers are candidates), exit status, file operations and errors, network states. Contract versions bump where meanings change |
| B-2 Acquisition design | ETW real-time sessions with the kernel process, file and network providers, or alternatives (for example the Windows filtering platform for network metadata). Privilege model (administrator or performance-log rights; a Windows service identity), loss accounting (ETW reports lost events and buffers per session), buffer sizing, and tamper and visibility limits. Any third-party ETW library needs a licence review before use |
| B-3 Feasibility spike | A bounded experiment on the owner's machine with synthetic workloads only, after authorization; results labelled as a spike |
| B-4 Adapter | A Windows `EventSource` behind the existing interface; the shared pipeline, spool, sender and contracts unchanged |
| B-5 Validation | Known synthetic workloads, ground truth, loss accounting, isolation, attribution, the same evidence rules as the Linux lab |

## 6. What is not assumed

- No Linux eBPF behaviour, hook coverage or result transfers to Windows.
- No Windows-only copy of common functionality: the pipeline, spool, transport, sender, receiver, contracts and evidence rules stay shared.
- No claim of Windows support until W-1 passes in CI; the environment matrix keeps "not supported" until then.
