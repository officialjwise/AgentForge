# Technology stack and repository layout

**Status:** Living. Moved here from the README on 29 December 2026.
**Related:** [ADR-0003](../adr/ADR-0003-monorepo-and-package-management.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md), [module map](module-map.md)

## Approved technology stack

This is what was selected. Not everything in it is in use yet.

| Layer | Selected default |
|---|---|
| Native | C++20 baseline (C++23 only with a verified toolchain), CMake and Ninja, vcpkg manifest mode, Clang and GCC, clang-format and clang-tidy, GoogleTest, Google Benchmark, sanitizers, libFuzzer where supported |
| Linux instrumentation | Restricted C eBPF with Clang/LLVM, libbpf, CO-RE/BTF where compatible, explicit kernel support matrix, capability minimization |
| Cryptography | OpenSSL for native crypto, provider-managed KMS for production signing and encryption, no custom primitives |
| API and control plane | TypeScript strict, Node.js supported LTS, NestJS with Fastify adapter, pnpm workspaces, OpenAPI with generated typed clients |
| Agent runtime | Python supported version, uv, Pydantic, pytest, Ruff, mypy or pyright, official Anthropic and Google Gen AI SDKs, own orchestration domain |
| Cloud and runtime | Go supported version, Go modules, gofmt, go vet, race tests, golangci-lint |
| Persistence | PostgreSQL with explicit migrations, pgvector if needed, Redis for bounded cache and coordination, PostgreSQL graph adjacency first |
| Events and workflows | NATS JetStream, Temporal after the basic end-to-end flow, Protobuf or versioned JSON schemas |
| Evidence | Local protected dev vault; AWS S3 versioning and Object Lock with approved retention; separate evidence account and KMS in enterprise deployments |
| UI | React and Next.js, TypeScript, accessible components and design tokens, Code - OSS upstream for the standalone IDE, VS Code extension API, Playwright |
| Delivery | Docker Compose locally, Docker, Terraform, AWS (EC2 first, EKS later, ECR, RDS, S3, KMS, CloudTrail, CloudWatch, IAM, VPC, Secrets Manager), GitHub Actions, Argo CD when justified |
| Identity and signing | OIDC, OAuth 2.0 with PKCE, workload identities, Sigstore/Cosign, in-toto/SLSA provenance, private artifact and extension registry |

Phase 0A uses only the web subset: pnpm workspaces, Node.js 22 LTS, Next.js 16 App Router, React 19, strict TypeScript, Tailwind CSS v4, Vitest and Playwright. Exact versions are pinned in the package manifests and `pnpm-lock.yaml`. No floating `latest` tags. Version and licensing decisions are recorded in ADRs.

## Repository layout

**In the repository on 2026-12-29:**

```text
AgentForge/
  CLAUDE.md                 engineering constitution (Revision 2.0)
  README.md  ARCHITECTURE.md  ROADMAP.md  DEVELOPMENT.md  CHANGELOG.md
  SECURITY.md  CONTRIBUTING.md  CODE_OF_CONDUCT.md
  LICENSE  LICENSING.md  THIRD_PARTY_NOTICES.md
  package.json  pnpm-workspace.yaml  CMakeLists.txt  CMakePresets.json  vcpkg.json
  .github/                  CI workflow, PR template, CODEOWNERS
  .vscode/                  workspace recommendations, settings and tasks
  apps/
    website/                public website (0A)
    explainer/              source of the product film
    web/                    Forge Web: a preview on example data, and a build that talks to the API (3D)
    admin/                  staff console: a preview on example data, and a build with real sign-in (3E)
  services/
    api-gateway/            customer API, administration API, event relay (3A to 3C) and decisions about steps (5A.2)
    sandbox-manager/        runtime broker, worker and a local backend that isolates nothing (4A)
  packages/
    contracts/              API description, events, permissions, evidence and sensor schemas
    sdk-typescript/         generated client of the customer API
    sdk-administration/     generated clients for the platform's staff (3C)
    email/                  messages, design and delivery of transactional email (3B)
    notification-design/    catalogue and preview of notification types
    policy-engine/          rules that decide about one call, and its fingerprints (5A.1, 5A.2)
    protobuf/               contract between the runtime broker and its workers (4A)
    ui/                     shared design tokens and components
  native/
    forge-sensor/           sensor core, Linux eBPF adapter, transport and spool (1A to 1D)
    evidence-integrity/     evidence envelope, hashing, signing and verification (2A)
    event-processing/       transport codec shared by the sensor and the ingestion side (2B)
    forge-forensics/        ingestion, development vault, custody and the offline verifier (2B, 2C)
    provenance-engine/      links between records, and the timeline (2C)
  infrastructure/
    docker/                 database, event stream and identity provider for development
    environment/            setup, checks, tests and example data
    identity/               realms, sign-in pages and provisioning of Keycloak (3B)
  postman/                  requests and workflows for both APIs, and a program that runs them
  scripts/                  checks of licenses, native code and the Linux environment, lab tools
  docs/                     SRS, architecture, ADRs, API, security, setup, operations, planning, evidence
  prompts/                  phase and subphase implementation prompts
```

**Planned (target layout from the constitution; each directory is created only when its phase needs it, never as an empty placeholder):**

| Planned path | Contents | Phase |
|---|---|---|
| `packages/sdk-python/` | Further contracts and SDKs | When a phase needs them |
| `services/sandbox-manager/` (exists since 4A) | ForgeTerminal, isolation and remote workers | 4B to 4D |
| `services/mcp-gateway/`, `mcp-servers/*` | ForgeMCP gateway and first-party servers | 5 |
| `services/model-gateway/`, `services/agent-orchestrator/`, `agents/*` | ForgeCore, ForgeHarness and agents | 6, 7 |
| `services/investigation/` | Cases, forensic agent, reports | 8 |
| `services/deployment/`, `infrastructure/*` | ForgeDeploy, Terraform, Docker, Kubernetes, Helm, monitoring | 9 |
| `services/automation/` | Scheduler and event-triggered workflows | 10 |
| `apps/cli/` | Forge CLI | 6F |
| `apps/vscode-extension/` | VS Code extension | 11 |
| `apps/desktop-ide/` | Forge IDE (pinned Code - OSS, patch queue) | 12 |
| `apps/customer-portal/`, `apps/docs-site/` | Account portal and public docs | 14 |
| `tests/` | Cross-component acceptance fixtures and end-to-end tests | As needed |

There is no `research/` directory. Product engineering only.
