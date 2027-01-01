# AgentForge

**One platform where AI helps to plan, build, test, deploy and operate software, with records that you can check afterwards.**

AgentForge is private, proprietary software of **J-Wise Tech Solutions**. All rights reserved. You may read this repository, but no licence to use it is granted ([licence](#licence-and-links)).

> [!IMPORTANT]
> **AgentForge is under construction and not ready for use.** Only the public website is online. Everything else runs on a developer's own computer, with made-up data. There is no AI agent yet.

[What it is](#what-agentforge-is) · [What works today](#what-works-today) · [Screenshots](#screenshots) · [Roadmap](#roadmap) · [Architecture](#architecture) · [How to run it](#how-to-run-it) · [Security and evidence](#security-and-evidence) · [Licence and links](#licence-and-links)

## What AgentForge is

AI tools can write code quickly. Three things are often missing: the planning before the code, control over what the AI may do, and independent records of what it did. AgentForge is being built to bring these together:

- **A full engineering process.** From an idea to requirements, design, code, tests, review, deployment and operation. People approve the important steps. A small fix gets a small process.
- **Control.** An AI model only proposes an action. Fixed rules decide whether it is allowed, and a separate, limited workspace carries it out. A model cannot give itself more rights.
- **Independent evidence.** AgentForge does not rely on what an agent says it did. Other sources, such as a sensor in the operating system, record what happened, and later changes to those records can be detected.

It is meant for software teams, operations and security teams, investigators and the organizations they work for. People will use it through a web application, a command line, a VS Code extension and an editor of its own.

The whole plan, with the problems it solves, the use cases, the agents and every module, is in [What AgentForge is meant to be](docs/product/overview.md).

## What works today

Everything in the left column was tested with made-up data. Apart from the public website, it runs only on a developer's computer or in the Linux test machine. The [roadmap](#roadmap) says which parts the owner has accepted, and for what.

<table>
<tr><th width="50%">What works today</th><th width="50%">What does not work yet</th></tr>
<tr valign="top"><td>

- **Public website:** online, with demonstrations that are marked as concepts.
- **Signing in** to Forge Web, with a second factor, through a local sign-in service.
- **Organizations:** members, teams, invitations, roles and permissions, projects and environments.
- **Activity record:** who changed what. The entries are chained, and a check finds entries that were changed or are missing in between.
- **Cases:** open an investigation, choose who may see it, hand it over, close it.
- **Staff API:** approvals, suspending an organization, and limited support access. The staff console signs staff in and out. It shows approvals, reviews and the members of staff, and cannot change the staff yet.
- **ForgeSensor:** on one Linux test machine (ARM64), it sees programs start and end, files being opened, renamed and deleted, and outgoing connections. It records facts about them, never their content.
- **Evidence:** signed records, a store for development that keeps a history of each record, and a program that checks exported records without a connection.
- **Links and timeline:** a library that connects records and puts them in order. It has no page yet.
- **Runs:** the programs that start, watch and stop a run pass their tests. Their only mode isolates nothing, and no page or agent uses them yet.

</td><td>

- **No AI model is connected.** There is no coding agent and no chat.
- **Agents cannot run commands.** The terminal for them does not exist yet.
- **Nothing is isolated.** A run has the same rights as the person who starts it.
- **No tools or connectors:** no GitHub, no pull requests, no databases. The rules for tool calls are written, but no program asks for them yet.
- **No command line product, VS Code extension, editor or download.**
- **No evidence in Forge Web.** A case shows its people and scope, not its records.
- **Little data in the staff console.** It reads approvals, reviews and the members of staff. Its other pages have no real data yet; their previews show invented data.
- **No plans, prices or payment.**
- **No test system in the cloud, no production system and no real customer data.**
- **No live sensor test on Intel or AMD computers.**
- **Speed is not established.** The measurements are being prepared.
- **No email leaves the computer.** Messages go to a local test inbox.

</td></tr>
</table>

The status of every single part, with its evidence, is in the [implementation status](docs/planning/implementation-status.md).

## Screenshots

These are real pages, built from this repository on 29 December 2026. All names and data in them are made up. In the two pictures of Forge Web, test data stands in for the answers of the API.

**Forge Web: the projects of an organization**

![Forge Web shows the projects of the made-up organization Acme Robotics](docs/product/screenshots/web-projects.png)

**Forge Web: a case, with its scope and the people who may see it**

![Forge Web shows a made-up case with its description, scope and people](docs/product/screenshots/web-case.png)

**Staff console: approvals. Preview only**

This page shows invented examples. It does not read data from the staff API yet.

![A preview of the approvals page of the staff console, with invented requests](docs/product/screenshots/staff-console-preview.png)

**Public website**

The editor in this picture is a concept. It does not exist yet.

![The home page of the public website, with a concept picture of the planned editor](docs/product/screenshots/website.png)

## Roadmap

A phase with parts is accepted only when all its parts are. [What was accepted, and what is still missing](docs/planning/current.md#accepted-for-development-only), is listed for each part.

<!-- roadmap: written by scripts/phase-status.mjs, do not edit by hand -->

| Status | Meaning |
|---|---|
| Planned | Approved as a plan. There is no code yet. |
| In progress | Work has started. Parts of it may already be on main. |
| Built | The code is on main and its tests passed. No acceptance by the owner is recorded. |
| Accepted for development | The owner accepted it within the limits on its details page. This does not cover staging, production or real customer data. |

| Phase | What it is | Status | More |
|---|---|---|---|
| **0A** | Public website | Built | [details](docs/evidence/phase-0a/README.md) |
| **0B** | Engineering foundation: requirements, native build, checks | Accepted for development | [details](docs/evidence/phase-0b/README.md) |
| **1** | ForgeSensor: records what programs do on Linux | In progress | [details](prompts/01-forgesensor.md) |
| 1A | Portable core | Accepted for development | [details](docs/evidence/phase-1a/README.md) |
| 1B | Programs that start and end | Accepted for development | [details](docs/evidence/phase-1b/README.md) |
| 1C | File and network metadata, never content | Accepted for development | [details](docs/evidence/phase-1c/README.md) |
| 1D | Encrypted delivery that survives a lost connection | Accepted for development | [details](docs/evidence/phase-1d/README.md) |
| 1D-P | Speed and capacity: the first measurements are being prepared | In progress | [details](docs/planning/phase-1d-p-plan.md) |
| 1E | More file and network events | Planned | [details](prompts/01e-extended-file-network-telemetry.md) |
| **2** | ForgeForensics: records that show if they were changed | In progress | [details](prompts/02-forgeforensics.md) |
| 2A | Evidence format, hashes and signatures | Accepted for development | [details](docs/evidence/phase-2a/README.md) |
| 2B | Evidence vault for development, with a custody record | Accepted for development | [details](docs/evidence/phase-2b/README.md) |
| 2C | Offline check, links between records, timeline | In progress | [details](docs/evidence/phase-2c/README.md) |
| **3** | Identity and control plane. Exit gate passed, for development only | In progress | [details](docs/planning/handoffs/2026-12-29-phase-3-gate.md) |
| 3A | Customer API, database and event delivery | Accepted for development | [details](docs/evidence/phase-3a/README.md) |
| 3B | Sign-in, organizations, permissions and cases | Accepted for development | [details](docs/evidence/phase-3b/README.md) |
| 3C | Administration API for our own staff | Accepted for development | [details](docs/evidence/phase-3c/README.md) |
| 3D | First pages of Forge Web | In progress | [details](apps/web/README.md) |
| 3E | First pages of the staff console | In progress | [details](apps/admin/README.md) |
| **4** | ForgeRuntime: where agents will run commands | In progress | [details](prompts/04-forgeruntime.md) |
| 4A | Rules for starting, watching and stopping a run. Nothing is isolated yet | Accepted for development | [details](docs/planning/handoffs/2026-12-24-phase-4a-backend-contract.md) |
| 4B | Commands with a time limit that holds without the worker, live output, and true results after a crash | In progress | [details](docs/adr/ADR-0054-supervised-execution.md) |
| **5** | ForgeMCP and Git: tools, approvals, connectors, pull requests | In progress | [details](prompts/05-forgemcp-git-infrastructure.md) |
| 5A.1 | Rules that decide about one tool call, as a library. No agent uses them yet | Built | [details](docs/evidence/phase-5a1/README.md) |
| 5A.2 | Answers for programs that ask the rules, and people who agree to a step or refuse it. No program asks yet | In progress | [details](docs/evidence/phase-5a2/README.md) |
| **6** | ForgeCore: AI models, the first coding agent, command line | Planned | [details](prompts/06-forgecore-ai-agents.md) |
| **7** | From an idea to a working application, with specialized agents | Planned | [details](prompts/07-software-engineering-lifecycle.md) |
| **8** | ForgeShield: security checks and investigations | Planned | [details](prompts/08-forgeshield-investigation.md) |
| **9** | ForgeDeploy: signed builds and AWS | Planned | [details](prompts/09-forgedeploy-cloud-infrastructure.md) |
| **10** | ForgeObserve and automations | Planned | [details](prompts/10-forgeobserve-automations.md) |
| **11** | Complete Forge Web, staff console and VS Code extension | Planned | [details](prompts/11-web-vscode-extension.md) |
| **12** | Forge IDE | Planned | [details](prompts/12-forgeide.md) |
| **13** | Hardening and a private pilot with first users | Planned | [details](prompts/13-enterprise-hardening-release.md) |
| **14** | Plans, payment, downloads and public launch | Planned | [details](prompts/14-commercial-saas-launch.md) |

<!-- /roadmap -->

Both tables are written from [one status file](docs/planning/phase-status.json), and an automatic check fails when they differ. Order, dependencies and the conditions for finishing each phase are in [ROADMAP.md](ROADMAP.md). The current work is in [current.md](docs/planning/current.md).

## Architecture

The picture shows the whole plan. The boxes are areas of responsibility, not separate programs, and many do not exist yet.

```mermaid
flowchart TD
    U["Clients: CLI / VS Code extension / Forge IDE / Forge Web"] --> API["API gateway and identity"]
    API --> CP["Project, lifecycle, agent and workflow control plane"]
    CP --> MG["Model gateway: Anthropic / Google"]
    CP --> P["Policy and approval service"]
    P --> MCP["Secure MCP gateway"]
    P --> R["Runtime and backend broker"]
    R --> EX["Local / Docker / VM / cloud workers"]
    MCP --> T["Git / database / cloud / forensic connectors"]
    EX --> D["Build, signed artifact, deployment"]
    CP --> E["Authenticated evidence ingestion"]
    MCP --> E
    EX --> S["ForgeSensor: Linux C++ and eBPF"]
    S --> E
    D --> E
    CA["Independent cloud, Git and CI audit sources"] --> E
    E --> V["Evidence integrity, custody and protected vault"]
    E --> G["Forensic correlation and provenance graph"]
    G --> I["Investigation API and reports"]
    I --> U
```

Four areas are kept apart:

| Area | What it does |
|---|---|
| Control | Knows people, organizations, projects and approvals, and decides what is allowed |
| Execution | Does the work: files, commands, tests, builds and deployments |
| Telemetry | Helps to operate the platform: measurements, logs and traces |
| Evidence | Records, protects and connects what happened, independently of the other three |

- [ARCHITECTURE.md](ARCHITECTURE.md): the entry point, then the [overview](docs/architecture/overview.md), the [trust boundaries](docs/architecture/trust-domains.md) and the [module map](docs/architecture/module-map.md)
- [Technology and folders](docs/architecture/stack-and-layout.md): C++ and eBPF, TypeScript, Go, PostgreSQL and the rest, and where each part is
- [Decision records](docs/adr/README.md): why it is built this way

## How to run it

You need Git, Node.js 22 and pnpm 10.28.0, which Corepack installs. The backend also needs Docker.

**The public website**

```bash
git clone https://github.com/officialjwise/AgentForge.git
cd AgentForge
corepack enable
corepack prepare pnpm@10.28.0 --activate
pnpm install
pnpm dev            # http://localhost:3000
```

**The backend**, with its database, sign-in service and test inbox:

```bash
pnpm setup:dev      # once
pnpm db:seed        # example organizations, optional
pnpm backend:dev    # http://localhost:3001
```

The [local development guide](docs/setup/local-development.md) continues from there: example accounts, tests, and what to do when something fails. For the applications, see [Forge Web](apps/web/README.md) and the [staff console](apps/admin/README.md).

**Checks**

| Command | What it does |
|---|---|
| `pnpm check` | Formatting, lint, types, unit tests and the website build |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` | One of these steps alone |
| `pnpm test:e2e` | Browser tests of the website. Once before: `pnpm --filter @agentforge/website exec playwright install chromium` |

[DEVELOPMENT.md](DEVELOPMENT.md) describes the C++ parts and the daily work. ForgeSensor needs Linux: its live tests run in a [separate test machine](docs/operations/linux-validation.md), never on a server that other applications use. The [environment list](docs/operations/environment-matrix.md) says what may run where.

## Security and evidence

- **Rules decide, not the model.** In the plan, every action with consequences needs a fixed decision first, and some need a person. Today this holds for what people do through the API. For agents it is not connected yet.
- **Organizations are separated.** The API and the database both check which organization a request belongs to. Automated tests try to cross that line.
- **Staff have no standing access to customer content.** In the staff API, support needs a permission that is limited, ends by itself and is recorded.
- **Evidence shows changes.** Records are hashed, signed and chained. The checking program is tested with changed records and with gaps in the sequence, and reports both.
- **Gaps are shown.** When the sensor misses something or cannot see it, it says so where it can tell. Links between records are marked as observed, confirmed, inferred or unknown.

**The limits.** A signature proves that a record was not changed after it was signed. It does not prove that the source told the truth: someone who fully controls a computer can hide or invent events there. Someone with full control of a database can rewrite a whole chain, unless its end was copied to another place before. Not every loss can be noticed. AgentForge does not promise that a court accepts its records or that every action is linked to the right person. It has no security certificate, and it has not been tested by an independent security company.

The details are in the [threat model](docs/security/threat-model.md), the [security model](docs/product/overview.md#security-model) and [how evidence works](docs/product/overview.md#forensic-readiness-by-design).

**Found a weakness?** Please do not describe it in a public issue. Report it privately through GitHub's form; [SECURITY.md](SECURITY.md) says how.

## Licence and links

AgentForge is owned by **J-Wise Tech Solutions**. Product owner: Daniel Amoako Kodua.

Copyright (c) J-Wise Tech Solutions. All rights reserved. This repository and its contents are proprietary and confidential. No license is granted except as stated in [LICENSE](LICENSE). The final license text is subject to owner and legal review. That the repository can be read publicly is a [temporary exception](docs/security/repository-visibility-exception.md) and changes none of this. Third-party components remain under their own licenses, and the proprietary notice never supersedes third-party terms; see [LICENSING.md](LICENSING.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Public contributions are not accepted.

| To find | Look in |
|---|---|
| Every document | [Documentation index](docs/README.md) |
| The rules this project follows | [CLAUDE.md](CLAUDE.md), [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| Requirements and their tests | [Requirements](docs/srs/SRS-AF-001.md), [traceability](docs/traceability/matrix.md) |
| Using the API | [Customer API guide](docs/api/customer-api.md), [conventions](docs/api/conventions.md), [Postman collections](postman/README.md) |
| Decisions and changes | [Decision log](docs/planning/decisions.md), [CHANGELOG.md](CHANGELOG.md) |
| Instructions for each phase | [Prompts](prompts/README.md), [phase index](prompts/PHASE-INDEX.md) |
