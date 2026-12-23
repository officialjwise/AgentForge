# ADR-0033: Windows portable build and platform seams

| Field | Value |
|---|---|
| Status | Proposed (2026-12-23). Decisions 1 to 6 govern milestone W-1 (slice 1D-P.8a) and are in effect on the 1D-P.8a branch. Decisions 7 to 10 describe the W-2 seams and are proposals until their slice is planned. Acceptance is the owner's |
| Date | 2026-12-23 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the coordinating Claude Code session |
| Finalize in | W-1: when the hosted Windows job passes. W-2: in the W-2 implementation plan, before any Windows file-system or socket code is written |
| Related | [Windows compatibility assessment](../planning/windows-compatibility-assessment.md) (tracks A to C, milestones W-0 to W-4); [Phase 1D-P plan](../planning/phase-1d-p-plan.md) slice 1D-P.8; [ADR-0006](ADR-0006-polyglot-stack.md) (stack, vcpkg); [ADR-0008](ADR-0008-native-linux-target-and-validation-lab.md) (native Linux target); [ADR-0023](ADR-0023-sensor-transport-protocol-and-spool.md) (transport and spool); DEC-1D-29, DEC-1D-215, DEC-1D-225 to DEC-1D-231 |

## Context

DEC-1D-29 makes Windows a commercial product requirement, delivered as one shared core with OS-specific adapters, not as a Windows copy. The assessment found that the portable core needs only build changes to compile with MSVC. The POSIX file system, TLS over POSIX sockets and the components that use them need Windows seams first. Native Windows telemetry (track B) is a separate capability with its own requirements and phase.

DEC-1D-227 rules out a compiler on the owner's Windows machine. Windows programs are therefore built on GitHub's hosted runners, and the machine only runs builds whose SHA-256 it checks.

## Decision

1. **Compilers.** MSVC is the first Windows compiler, and clang-cl is in scope. Both are detected by their MSVC-style command line (`CMAKE_CXX_COMPILER_FRONTEND_VARIANT`). The configure step still refuses any other compiler.
2. **Warnings and sanitizers.** The MSVC-style warning set is `/W4 /permissive- /utf-8 /Zc:__cplusplus`, with `/WX` when `AGENTFORGE_WERROR` is on. The GCC-style set is unchanged. Third-party headers come from imported targets, so CMake passes them as external includes and these warnings apply to our code only. `_CRT_SECURE_NO_WARNINGS` is defined, because the C runtime marks standard functions such as `std::getenv` as deprecated in favour of its own non-standard `_s` variants. Warning C4996 is not disabled, so anything marked `[[deprecated]]` is still reported. With an MSVC-style compiler, only AddressSanitizer is accepted (`/fsanitize=address`); any other sanitizer request fails at configure time instead of being silently dropped.
3. **Presets and triplet.** The `windows-msvc` preset (Debug) and the `ci-windows` preset (warnings as errors) use Ninja and `cl`. They run from a Visual Studio x64 developer environment and use the vcpkg triplet `x64-windows-static-md`: static libraries with the dynamic C runtime, so test programs need no dependency DLLs next to them. `vcpkg.json` no longer excludes Windows.
4. **What builds on Windows at W-1.** The event-processing codec, the sensor core, the mock source, the lab checker, transport, spool format and logic with the in-memory file system, delivery, sender, the fuzz corpus replays and the corpus generators, with their tests. The POSIX components are not built on Windows until W-2: the POSIX spool file system and its test, the spool audit, TLS and the development PKI, the receiver, the collector, the loopback tests, the spool benchmark and the evidence engine's local anchor. One CMake switch, `AGENTFORGE_POSIX_COMPONENTS`, decides this. It is off only on Windows, and every gate names this ADR. No source file is copied or forked for Windows.
5. **Script tests.** The bash and python3 script tests (the scenario ledger and the skip checker) are not registered on Windows. The Windows CI job fails if any registered test is skipped, disabled or not run, because the Windows build has no private-evidence tests to skip.
6. **CI.** `Native Windows` runs on a hosted `windows-2025` runner and is not a required check. It is triggered by pushes to the 1D-P.8a branches and by hand, not on every pull request, because Windows minutes on a private repository are billed at a higher rate. A per-pull-request trigger is the owner's decision. It enters the Visual Studio environment through `vswhere` and `vcvars64.bat`, with no third-party action. It checks that the checkout kept LF line endings, then configures, builds with at most 2 jobs and runs every registered test. It has no secrets and uploads no artifacts. Building programs for the owner's machine, with their SHA-256 digests, is a later step of 1D-P.8a, and its artifact handling is decided then.
7. **File-system seam (W-2, proposed).** A Windows `SpoolFileSystem` beside the POSIX one, in its own target. The file status contract changes from POSIX mode bits to "private to the service identity", checked on Windows through the file's owner and ACL. Atomic replace uses `ReplaceFileW`, or `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH`, and durability uses `FlushFileBuffers`. Windows has no directory fsync, so the durability argument for rename is restated for NTFS in the W-2 plan before any code. Path separators are handled inside the seam.
8. **Socket seam (W-2, proposed).** A socket interface under the TLS layer, with a POSIX implementation (today's code, moved) and a Winsock one (`SOCKET`, `WSAPoll`, `WSAGetLastError`). The OpenSSL TLS logic stays shared. Phase 2B also changes the sensor's TLS and transport code, so the seam's shape is agreed with the evidence workstream before it is written. W-2a (the file system) may go first, and W-2b (sockets) follows the vault merge.
9. **Clock.** The portable `SystemClock` serves the portable core. A Windows clock adapter and its uncertainty model belong to track B.
10. **Claims.** The environment matrix keeps "Windows: not supported for native code" until the hosted job passes. Even then the claim covers only the portable core with MSVC, with clang-cl stated separately once tested. No Windows result says anything about Linux capacity, and no Linux result says anything about Windows.

## Consequences

- Linux and macOS builds are unchanged: the switch is on there, and the GCC-style flags are the same as before.
- On Windows, the tests of the gated components do not run. The W-2 plan names each one, and W-2 is not complete until they run on Windows.
- A Windows build fixes nothing in the shared code by itself. Any MSVC diagnostic is fixed in the shared code, without a Windows-only copy, and outside this session's ownership only by the owning workstream.

## Alternatives considered

- **Visual Studio generator instead of Ninja:** it needs no developer environment, but it is multi-configuration and differs from every other preset. Rejected for consistency.
- **A third-party action for the developer environment:** it adds a dependency to review and pin. `vswhere` and `vcvars64.bat` ship with Visual Studio.
- **The dynamic triplet `x64-windows`:** tests would depend on DLLs copied beside them. The static-md triplet avoids that.
- **Stubbing the POSIX file system on Windows so that everything links:** it would make the gated tests look as if they ran. Rejected: the components are left out and named.
