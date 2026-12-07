# ADR-0006: Polyglot stack and language boundaries

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-06 |
| Updated | 2026-12-07: Phase 0B record (verified toolchain); status unchanged until the owner confirms |
| Deciders | Daniel Amoako Kodua (product owner); proposed by the Claude Code initialization session |
| Finalize in | Phase 0B (engineering foundation) |
| Related | [`CLAUDE.md`](../../CLAUDE.md) sections 3, 4 and 12; [ADR-0003](ADR-0003-monorepo-and-package-management.md); [ADR-0004](ADR-0004-public-website-stack.md); [ADR-0007](ADR-0007-evidence-semantics-and-integrity.md); [SRS-AF-001](../srs/SRS-AF-001.md) CON-006, CON-007, FR-SEC-004 |

## Context

AgentForge spans kernel-level acquisition, a native evidence engine, a multi-tenant control plane, an agent runtime, execution and deployment orchestration, and several client surfaces. `CLAUDE.md` section 4 approves a polyglot stack with a selected default per layer. That approval needs to be recorded as an architecture decision with explicit language boundaries, contract rules and version policy, so that later sessions do not introduce new languages, duplicate types across languages, or pick versions from memory.

Constraints that shape the decision:

- The owner workstation is an 8 GiB Apple M2 Mac; native Linux work runs in a 2 vCPU, 2048 MiB ARM64 lab VM. Toolchains must be lightweight and buildable from the command line.
- Native code must be portable to macOS for mock and unit testing, with Linux-only code behind explicit targets ([ADR-0008](ADR-0008-native-linux-target-and-validation-lab.md)).
- Contracts must be shared across TypeScript, Python, Go and C++ without hand-maintained copies.
- No floating `latest` versions; versions are verified against official documentation at implementation time and pinned.

## Decision

Adopt the following stack as the default. A deviation requires a new ADR.

| Layer | Language and tools | Responsibilities | Planned locations |
|---|---|---|---|
| Native | C++20 baseline (C++23 features only with a verified supported compiler and toolchain); CMake with Ninja; vcpkg in manifest mode; Clang and GCC; clang-format, clang-tidy; GoogleTest, Google Benchmark; sanitizers; libFuzzer where supported | ForgeSensor userspace, event processing, evidence integrity, correlation and provenance engine, offline verifier | `native/*` |
| Linux instrumentation | Restricted C for eBPF with Clang/LLVM, libbpf, CO-RE and BTF where compatible | Kernel hooks for ForgeSensor | `native/forge-sensor/ebpf` |
| Cryptography | OpenSSL in native code; provider-managed KMS for production keys; no custom primitives | Hashing, signatures, TLS | `native/evidence-integrity`, services |
| Control plane and APIs | TypeScript (strict) on Node.js LTS; NestJS with the Fastify adapter; OpenAPI with generated typed clients; pnpm workspaces | Identity, tenancy, authorization, evidence API, commerce module, MCP gateway | `services/*`, `packages/*` |
| Web and clients | TypeScript, React, Next.js; Playwright; VS Code extension API; Code - OSS (Electron) for Forge IDE | Public website, Forge Web, customer portal, docs site, extension, IDE integration | `apps/*`, `packages/ui` |
| Agent runtime | Python (supported version) with uv, Pydantic, pytest, Ruff, mypy or pyright; official Anthropic and Google Gen AI SDKs | ForgeHarness, ForgeMemory, ForgeIndex orchestration, ForgeTest adapters, specialized agents | `services/agent-orchestrator`, `services/model-gateway`, `agents/*` |
| Runtime and delivery | Go (supported version) with Go modules, gofmt, go vet, race tests, golangci-lint as configured | ForgeTerminal, runtime broker, sandbox management, deployment orchestration, selected MCP services | `services/sandbox-manager`, `services/deployment` |
| Persistence | PostgreSQL with explicit migrations; pgvector only if justified; Redis for bounded cache and coordination when justified; PostgreSQL adjacency tables for the provenance graph initially | All durable state | per service |
| Events and workflows | NATS JetStream; Temporal only after a basic end-to-end flow and only for persistent multi-step workflows | Domain events, durable orchestration | per service |
| Contracts | OpenAPI 3.1, JSON Schema 2020-12, Protobuf with gRPC where a native or service boundary requires it | Cross-language interfaces | `packages/contracts`, `packages/protobuf` |
| Infrastructure | Docker Compose locally; Docker; Terraform; AWS (EC2 first, EKS later); GitHub Actions; Argo CD only with Kubernetes | Local services, testbed, deployments | `infrastructure/*`, `.github/workflows` |

Language boundary rules:

1. **Languages meet only at contracts.** Cross-language calls go through REST (OpenAPI), events (JSON Schema or Protobuf), gRPC where needed, or a documented CLI or file format. No language imports another language's internals.
2. **One source of truth per contract.** Types are generated from `packages/contracts` and `packages/protobuf`; CI fails on drift (NFR-EVD-001).
3. **Logical modules are not services by default.** Co-locate modules (for example ForgeHarness, ForgeMemory and ForgeTest in one Python service) until isolation, scaling or ownership requires separation, recorded by ADR.
4. **Version policy.** Exact versions are pinned in lockfiles and manifests (`pnpm-lock.yaml`, `uv.lock`, `go.sum`, `vcpkg.json` with a baseline). Tool versions are verified at implementation time from official sources and recorded in the phase handoff. Versions already observed in this repository: pnpm 10.28.0 pinned through `packageManager`, and the Node.js 22 LTS line used by the website (see [ADR-0003](ADR-0003-monorepo-and-package-management.md)). All other versions are to be decided in their phase.
5. **License policy.** Permissive licenses compatible with private redistribution are preferred. Copyleft, restrictive or paid dependencies require owner approval before adoption ([ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md)).
6. **Build reproducibility.** Every build and test runs from the command line without editor extensions.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| TypeScript everywhere (including agent runtime and execution workers) | Weaker fit for the agent runtime ecosystem and official provider SDK features in Python; weaker process and PTY control than Go; unsuitable for kernel-adjacent native work. |
| Python everywhere for services | Weaker typing at API boundaries and weaker fit for the Next.js and VS Code ecosystems; concurrency model less suited to execution workers. |
| Rust for native components instead of C++ | Strong safety properties, but the approved direction, the lab toolchain and the reference eBPF experiment use C++20 and libbpf; switching would need an owner decision and new toolchain validation. Recorded as a possible future ADR, not adopted. |
| Go for the agent runtime | Viable, but provider SDK maturity and the evaluation ecosystem favor Python; Go remains for execution and delivery. |
| A single JVM stack | Higher memory footprint on the 8 GiB workstation; no ecosystem advantage for eBPF, editor or web surfaces. |
| Microservice per module from day one | Operational overhead without demonstrated need; contradicts `CLAUDE.md` guidance against speculative services. |

## Consequences

### Positive

- Each layer uses the ecosystem best suited to it, matching the approved direction.
- Generated contracts keep the languages consistent and make drift visible in CI.
- Co-location keeps the early deployment footprint small enough for local development.

### Negative and risks

- Four toolchains (C++, TypeScript, Python, Go) increase CI time and setup effort. Mitigation: per-language CI jobs that run only for changed paths; staged local builds on the 8 GiB Mac.
- Cross-language contract tests are mandatory, which adds work in every phase.
- Running the full stack at once may exceed the workstation's memory. Mitigation: never require all modules simultaneously; Docker Compose profiles per phase.

## Phase 0B record (2026-12-07)

Toolchain versions observed and used in Phase 0B ([Phase 0B evidence](../evidence/phase-0b/README.md)):

| Tool | Mac (macOS 26.5.1, arm64) | Lab (`agentforge-lab`, Ubuntu 24.04.5, aarch64) | Hosted CI (`ubuntu-24.04`, x86-64) |
|---|---|---|---|
| C++ compilers | Apple clang 17.0.0 (clang-1700.3.19.1) | GCC 13.3.0, Clang 18.1.3 | `g++-13` and `clang-18` from apt (configured; no run has started, REC-0A-11) |
| CMake | 4.0.3 | 3.28.3 | runner image version |
| Ninja | 1.13.2 (Homebrew) | 1.11.1 | `ninja-build` from apt |
| vcpkg | tool 2026-11-30, checkout at the baseline | tool 2026-11-30, shallow fetch of the baseline | composite action fetches the baseline |
| `builtin-baseline` | `20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31` | same | same |
| GoogleTest | 1.18.0 (vcpkg) | 1.18.0 (vcpkg) | 1.18.0 (vcpkg) |
| nlohmann-json | 3.12.0, port version 2 (vcpkg) | same | same |
| vcpkg helper ports | vcpkg-cmake 2026-11-09, vcpkg-cmake-config 2026-07-21 | same | same |
| clang-format, clang-tidy | 18.1.8 (Homebrew `llvm@18`, keg-only) | not installed (DEC-0B-06) | `clang-format-18`, `clang-tidy-18` from apt |
| Node.js, pnpm | 22.23.5, 10.28.0 | not installed | `.nvmrc`, `packageManager` |
| Contracts tooling | Ajv 8.20.0, Vitest 5.1.2, TypeScript 6.0.3, @types/node 22.20.7 | | same lockfile |
| ShellCheck | 0.12.0 | not installed | apt (or the runner's copy) |

Decisions recorded with this ADR:

- **C++ baseline.** `CMAKE_CXX_STANDARD 20`, required, compiler extensions off; `cmake_minimum_required(VERSION 3.28)`, the lowest CMake verified on any build host (the lab's 3.28.3); `CMakePresets.json` schema version 8, which CMake 3.28 reads. A C++23 feature needs a recorded check on Apple Clang, GCC 13 and Clang 18 first (CON-018). C++20 named modules are not used and module scanning is off (DEC-0B-07).
- **Warning set.** `-Wall -Wextra -Wpedantic -Wconversion -Wsign-conversion -Wshadow -Wnon-virtual-dtor -Wold-style-cast -Woverloaded-virtual -Wcast-align -Wdouble-promotion -Wformat=2 -Wimplicit-fallthrough`, with `-Werror` when `AGENTFORGE_WERROR=ON` (CI and the `ci-linux` preset). GCC 13 and Clang 18 produced no warning on the 0B code.
- **Presets.** `dev`, `asan` (address and undefined), `tsan`, `release`, `ci-linux` (Linux, warnings as errors) and `linux-integration` (Linux, checks the eBPF build prerequisites and adds no BPF target), with matching build and test presets. Fuzzing is off until Phase 1A adds the first target.
- **Formatting and linting.** `.clang-format` and `.clang-tidy` are pinned to LLVM 18 (DEC-0B-08).
- **Dependencies.** vcpkg manifest mode with one baseline everywhere (DEC-0B-03). 0B depends only on GoogleTest (tests) and nlohmann-json (fixture parsing); no OpenSSL, libbpf or benchmark library yet. Phase 1A adds Google Benchmark 1.10.0 (Apache-2.0) behind the optional `benchmarks` vcpkg feature, so default builds do not fetch it (DEC-1A-08). Licenses follow [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md) section 2, checked by `scripts/check-licenses.mjs` (DEC-0B-10).
- **Cross-language contracts.** `packages/contracts` holds the JSON Schemas and fixtures that C++ and TypeScript both read in place; parity is tested through one shared `expectations.json`.

## Follow-ups

- Phase 0B (done on branch `chore/phase-0b-engineering-foundation`): CMake presets, vcpkg manifest, `packages/contracts`, native CI jobs, license policy check and verified tool versions (section above).
- Phase 3A: confirm NestJS with Fastify after a spike, pin Node.js LTS for services.
- Phase 6: confirm the Python version and uv workflow; decide on Temporal adoption.
- Every phase: record version selections and license reviews in the phase handoff and, when material, in an ADR.

## Owner decisions pending

- Confirm the C++20 baseline and the criteria for adopting C++23 features.
- Confirm supported Python and Go versions when Phases 4 and 6 start.
- Approve the private package scope and registry for internal packages (no public publishing).
- Decide whether Temporal is adopted (after the first end-to-end flow).
- Approve any copyleft, restrictive or paid dependency case by case.

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 4 (approved polyglot stack and tooling)
- Owner-provided master initialization prompt, Revision 2.0, section 6
