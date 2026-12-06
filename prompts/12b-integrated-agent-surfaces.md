# 12B: Integrated agent surfaces, welcome quick actions and optional ForgeComputer

## 1. Header

| Field | Value |
|---|---|
| ID | 12B |
| Title | Welcome quick actions, agent and chat, artifact previews, terminal, browser panel, Git, deployment, evidence and incident UI; optional capability-gated ForgeComputer |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Implementation by Claude Code sessions under owner review. |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | [Phase 12 overview and exit gate](12-forgeide.md) (also read it) |
| Prerequisites | 12A (branded dev build, patch tooling); Phase 11 gate (Forge Extension, shared component library, quick-action catalog contract); 4A/4B/4D, 5A, 6, 6E, 7A/7C, 8, 9, 10 for the surfaces that expose their capabilities. The ForgeComputer milestone additionally needs explicit owner authorization at session start. |
| Estimated session count | 3 to 5 (M1 integration extension and welcome; M2 agent, plan, approvals, artifacts; M3 terminal, browser panel, Git, deployment, evidence and incident UI; M4 validation). Optional M5 ForgeComputer: 1 to 2 more. Estimate, not a commitment. |
| Environment class | Local macOS (primary). Hosted CI for extension tests on Linux. No Linux lab. |

## 2. Objective and outcome

Turn the branded editor from 12A into the AgentForge product experience described in CLAUDE.md section 2 ("Welcome and navigation UX") and Master Prompt section 5, while keeping the familiar VS Code usability (Explorer, editor tabs, integrated terminal, search, Git, debug, command palette, extensions, settings, shortcuts, accessible themes).

Outcome when done:

1. A welcome page with recent projects, open and clone repository, connected backend, account and organization, documentation, keyboard shortcuts, a clearly indicated active environment and evidence coverage, and actionable quick-action cards that open prefilled workflows, not demo buttons.
2. Each quick action has realistic states, progress, cancellation, error handling, contextual previews, budget and approval UI, accessibility and consistent UX.
3. Agent and chat, task plan, activity timeline, artifact previews, diff viewer, approval inbox, remote run terminal, browser panel, diagnostics, model and backend selector, security panel, Git with PR status, deployment view, and evidence and incident (investigation) views work against real services.
4. Runs survive closing the IDE (they are durable server-side) and can be resumed, cancelled, inspected and exported.
5. Optionally, if Daniel authorizes it for the session: a bounded, capability-gated ForgeComputer slice showing an isolated graphical sandbox in the execution plane, with no access to the user's macOS desktop. If not authorized, ForgeComputer stays **Planned** and the gate does not depend on it.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    A12["12A: branded dev build"] --> M1["M1: integration extension, welcome, status bar"]
    G11["Phase 11: extension, components, quick-action catalog"] --> M1
    M1 --> M2["M2: agent, chat, plan, approvals, artifact previews"]
    M2 --> M3["M3: terminal, browser panel, Git, deployment, evidence and incident UI"]
    M3 --> M4["M4: validation and evidence"]
    M3 --> M5["M5 optional: ForgeComputer bounded slice"]
    AUTH["Owner authorization for M5"] --> M5
    RT["4A and 4D: graphical session capability"] --> M5
    M4 --> GATE["Phase 12 exit gate"]
```

Verify before starting:

- 12A handoff: dev build command, upstream tag, whether a startup-editor hook patch exists, product identifiers.
- `apps/vscode-extension` exports an API object (auth session, API client, state store) that another extension can consume; if not, add a minimal exported API in a small PR with tests.
- Quick-action catalog endpoint and `QuickActionDefinition` contract from Phase 11; lifecycle templates and agents from Phase 7; modes from Phase 6.
- Preview origin and forwarding (6E/7C), ForgeTest results (6D), approvals (5A), findings and cases (8), deployments (9), observability (10A), backend capabilities registry (4A/4D).
- Upstream extension test tooling can launch the branded executable (pass the executable path to the test runner instead of downloading VS Code).
- Memory: IDE dev build, local stack and any sandbox together can exceed 8 GiB; plan staged test runs.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely; focus on section 2 (lifecycle, artifact preview rules, welcome and navigation UX), section 5 (execution contract, modes, ForgeBrowser, ForgeComputer, browser and web, persistent scratchpad, forensic integration), section 6 (backend switching), section 8 and section 12.
2. Master Prompt section 5 quick actions as restated in section 9 of this file.
3. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 12 overview](12-forgeide.md), [12A](12a-code-oss-fork-branding.md).
4. [docs/planning/current.md](../docs/planning/current.md), latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
5. Phase 11 prompts: [11](11-web-vscode-extension.md), [11a](11a-design-system-forge-web.md), [11b](11b-vscode-extension.md); Phase 7 prompts [07a](07a-forgeartifacts.md), [07b](07b-specialized-agents.md), [07c](07c-design-preview-validation.md); [06e](06e-forgebrowser-web-tools.md); [04d](04d-remote-backends-switching-sensor-mapping.md); [08b](08b-cases-forensic-agent-reports.md); [10b](10b-automations-integrations.md).
6. ADRs via [docs/adr/README.md](../docs/adr/README.md), including ADR-0009 and the 11A and 11B ADRs; [docs/design/accessibility-plan.md](../docs/design/accessibility-plan.md); [docs/design/brand-guidelines.md](../docs/design/brand-guidelines.md).
7. SRS sections `IDE`, `EXT`, `LIF`, `ART`, `AGT`, `BRW`, `TRM`, `INV`, `DEP`, `POL`, `SEC`, `PRV` in [SRS-AF-001](../docs/srs/SRS-AF-001.md).

## 5. Recommended Claude Code model and effort

| Milestone | Model and effort | Reason |
|---|---|---|
| M1 to M4 | `opus`, effort `high` | Many integrations, workbench constraints, security-sensitive previews and streams |
| M5 ForgeComputer (optional) | `opus`, effort `high`; consider `xhigh` for the isolation design | New isolation and input-control boundary |

Lower-cost alternative: `sonnet` at `high` for welcome-page layout, copy and accessibility fixes after M1. Escalation triggers: any proposal to execute untrusted HTML outside the preview origin, any workbench core patch beyond the 12A budget, ForgeComputer isolation questions, unexplained Electron crashes. Escalate to `opus` at `xhigh` or `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits).

Start: `claude --model opus --effort high` or `/model opus`, `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Step | Environment | Tooling (verify, pin, no `latest`) |
|---|---|---|
| Integration extension and webviews | Local macOS | TypeScript strict, React 19 for webviews, `@agentforge/ui`, esbuild |
| Running the branded IDE | Local macOS ARM64 dev build from 12A | Upstream toolchain for the pinned tag |
| Local stack | Local macOS with Docker | Minimal services; mocked model provider |
| Extension tests | Local macOS; hosted Linux CI with a virtual display | Upstream-compatible extension test runner pointed at the branded executable |
| ForgeComputer sandbox (optional) | Local macOS Docker (Linux ARM64 container) under a ForgeRuntime backend | Resource caps (for example 1 vCPU, 1.5 GiB memory, TTL 30 minutes; record actual), egress denied by default |
| Linux lab, Coolify VPS | Not used | Lab reserved for native Linux validation; VPS excluded |

**Hard boundaries:** no Coolify VPS access; no paid resources; no distribution of builds; no real secrets; no access to the user's macOS desktop, screen, input devices or accessibility APIs for agent control; no fabricated results.

## 7. Scope and explicit exclusions

In scope: sections 2 and 9.

Excluded:

- Signing, installers, updates (12C); public distribution (14D).
- New backend features; the IDE consumes existing APIs (small owned contract additions with tests are allowed).
- Replacing native VS Code features (SCM, debug, terminal, search); AgentForge adds views alongside them.
- Arbitrary web browsing in the browser panel; it shows authorized preview targets only. Arbitrary URLs open in the external browser after confirmation.
- Executing untrusted HTML or scripts in any privileged webview; such content renders only on the sandboxed preview origin.
- ForgeComputer without explicit owner authorization; any use of the host macOS desktop at all.
- Copyleft display clients (for example MPL-2.0 licensed VNC web clients) without owner approval of the license.

## 8. Architecture and module boundaries

```mermaid
flowchart LR
    subgraph IDE["Forge IDE"]
        WB["Workbench: Explorer, editors, SCM, debug, terminal"]
        FX["Built-in Forge Extension from 11B: auth, API client, views"]
        IX["Built-in IDE integration extension: welcome, browser panel, artifact editors, incident views, status bar"]
    end
    IX -->|"exported API"| FX
    FX --> API["AgentForge API"]
    IX -->|"sandboxed iframe"| PRV["Preview origin"]
    FX -->|"stream ticket"| TGW["Terminal stream gateway"]
    IX -->|"stream ticket, optional"| FC["ForgeComputer display stream"]
    API --> RT["ForgeRuntime backends"]
    RT --> SBX["Isolated graphical sandbox, optional"]
```

- **Forge Extension (11B)** is bundled unchanged as a built-in extension and remains the owner of authentication, API access, runs, chat, plans, approvals, diffs, diagnostics, tests and findings.
- **IDE integration extension** (`apps/desktop-ide/extensions/forge-ide-integration/`, proposed path) declares `extensionDependencies` on the Forge Extension, uses its exported API (no second sign-in, no second token store) and contributes IDE-only surfaces: welcome page, walkthroughs, browser panel, artifact custom editors, investigation view, deployment view, environment and evidence status bar items, keybindings.
- **Workbench patches** only where 12A's inventory allows (for example opening the welcome page on startup if the extension approach with `workbench.startupEditor` set to `none` plus `onStartupFinished` activation is insufficient, or exposing recent projects if no stable API exists). Each new patch follows the 12A header rules.
- **Execution** stays in ForgeRuntime backends; the IDE never runs agent tool calls in the extension host.

## 9. Functional and nonfunctional requirements

Map to concrete `FR-IDE-*`, `NFR-IDE-*`, `FR-LIF-*`, `FR-INV-*`, `NFR-SEC-*`, `NFR-PRV-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

### 9.1 Welcome quick actions

Production UI uses text labels with original icons (codicons or AgentForge icons per brand guidelines), not emoji. The catalog comes from the shared `QuickActionDefinition` contract.

| # | Quick action (Master Prompt section 5) | Prefilled workflow | Default mode | Typical gates and approvals |
|---|---|---|---|---|
| 1 | Build a complete software application from an idea | Full lifecycle template: discovery, requirements, design, UI/UX, infrastructure and security, implementation planning, build, review and delivery, deployment (CLAUDE.md section 2) | Plan | User accepts brief; approvals per stage; preview before implementation |
| 2 | Open an existing project | Native open folder or recent project, then project registration and backend selection | n/a | Workspace authorization for local backends |
| 3 | Start an AI engineering session | Chat with explicit mode selection | Ask | Scope shown as granted by the server |
| 4 | Design system architecture | Architect agent drafting context, container, component, data and API views and ADRs | Plan | Architecture approval |
| 5 | Design UI/UX and wireframes | UI/UX agent with safe preview artifacts | Plan | Preview and design approval |
| 6 | Perform an extensive code review | Reviewer agent: architecture, correctness, maintainability, performance, security, tests; prioritized evidence-backed findings | Ask (read-only) | None for read-only; findings only |
| 7 | Generate and execute tests | QA agent plus ForgeTest on the selected backend | Edit | Write scope approval for test files |
| 8 | Conduct an authorized security assessment | Security mode with a scope form: owned targets only, authorization attestation, no arbitrary external targets | Security | Explicit authorized scope approval |
| 9 | Deploy an application to the cloud | DevOps agent produces a deployment plan with environment, diff, cost and risk | Plan | Environment-specific approval |
| 10 | Start a digital forensic investigation | Case creation with case scope, read-only evidence queries, timeline | Forensics | Case-scope authorization; export approval |
| 11 | Create an automation | Automation draft, review and dry-run | Plan | Enable approval |
| 12 | Connect MCP servers | Registration through the MCP gateway with schema and version pinning | n/a | Admin or policy approval |
| 13 | Connect/switch remote execution backends | Backend enrollment, capability and health check, switch for new runs | n/a | Enrollment approval; no silent migration of running tasks |
| 14 | Monitor deployed applications | ForgeObserve health, alerts and deployment status views | n/a | None (read) |

CLAUDE.md section 2 cards that are not one-to-one with the list above are also offered under "More actions", so none is dropped: Import / modernize an existing project; Generate SRS and architecture; Fix an issue / create PR; Verify evidence. The remaining CLAUDE.md cards map to the table: "Build software from an idea" to row 1, "Review a codebase" to row 6, "Design a system" to row 4, "Design UI/UX and wireframes" to row 5, "Generate tests" to row 7, "Run a security audit" to row 8, "Deploy an application" to row 9, "Investigate an incident" to row 10, "Create an automation" to row 11, and "Connect a backend or MCP tool" to rows 12 and 13.

Quick-action availability and progress states:

```mermaid
stateDiagram-v2
    [*] --> unavailable
    [*] --> ready
    unavailable --> ready: requirement satisfied
    ready --> collecting_input: user opens action
    collecting_input --> ready: user dismisses
    collecting_input --> submitting: user confirms
    submitting --> failed: typed error
    submitting --> budget_blocked: hard limit reached
    submitting --> queued: run created
    queued --> planning
    planning --> awaiting_approval
    awaiting_approval --> running: approved
    awaiting_approval --> cancelled: denied or cancelled
    running --> verifying
    running --> paused
    paused --> running
    running --> needs_attention
    needs_attention --> running
    verifying --> completed
    running --> failed
    running --> cancelling: user cancels
    cancelling --> cancelled: server confirms
    completed --> [*]
    cancelled --> [*]
    failed --> [*]
```

`unavailable` always carries a reason: not signed in, no backend selected, backend lacks capability, missing permission, disabled by organization policy, or (after Phase 14C) entitlement missing. States from `queued` onward are exactly the server's run states; `cancelling` is a UI state shown until the server confirms.

### 9.2 Functional requirements

| Ref | Requirement |
|---|---|
| 12B-F01 | Welcome page: recent projects, open folder, clone repository, connected backend, account and organization, documentation link (approved docs only), keyboard shortcuts, active environment and evidence coverage, quick-action grid with availability reasons |
| 12B-F02 | Each quick action opens a prefilled form validated against its input schema, shows a contextual preview (stages and approvals the workflow will require, target environment for deploy, scope for security and forensics), a budget estimate labeled as an estimate when available, and starts a real run |
| 12B-F03 | Progress view per run: plan, current step, tool calls with bounded outputs, actual exit statuses, timings; cancel (with `cancelling` until confirmed), pause, resume; disconnect shown distinctly from cancel; closing the IDE never cancels a durable run; runs can be resumed, inspected and exported |
| 12B-F04 | Errors: typed codes with plain-language explanation, correlation ID and next action (retry after re-query, change backend, request permission, contact admin); no raw stack traces |
| 12B-F05 | Budgets: per-run limits and organization remaining budget visible; confirmation required when the estimate exceeds the organization's threshold; hard limit blocks start with explanation |
| 12B-F06 | Approvals: inline approval cards in the run view and an inbox view, bound to the exact action, with expiry and step-up |
| 12B-F07 | Agent and chat view placed in the secondary side bar by default; mode selector; granted scope visible |
| 12B-F08 | Artifact previews as read-only custom editors per artifact type: Markdown (sanitized, no raw HTML), Mermaid, OpenAPI, ERD and HTML wireframes rendered on the preview origin inside a sandboxed iframe; revision, status, hash, related requirements and approval history shown; "a preview is not an approval" stated in the UI |
| 12B-F09 | Diff viewer through the native diff editor (from 11B) with apply rules unchanged |
| 12B-F10 | Remote run terminal as a pseudoterminal named with backend and run ID, visually distinct from local integrated terminals; read-only unless permitted |
| 12B-F11 | Browser panel: webview with a sandboxed iframe of authorized preview targets for the active run only; viewport presets 1440, 1024, 768, 390 px; reload; open externally after confirmation; console and network diagnostics shown from ForgeBrowser results as data |
| 12B-F12 | Git: native SCM unchanged; an AgentForge PR status view shows PRs created by runs, checks, required reviews and merge state from the Phase 5 GitHub integration; no merge button that bypasses required reviews |
| 12B-F13 | Deployment view: environments, plans, approvals, rollout and health, rollback by digest request (approval-gated) |
| 12B-F14 | Evidence and incident UI: evidence coverage per run and deployment; investigation view with deterministic timeline and read-only provenance graph with relationship labels and a table alternative; case list scoped by authorization; export request approval-gated; AI summaries labeled as hypotheses with evidence IDs |
| 12B-F15 | Status bar: account and organization, active environment (local, Docker, remote, cloud) using text and icon (not color alone), backend health, evidence coverage, budget usage; each item opens its detail |
| 12B-F16 | Model and backend selector shows only policy-approved models from the model gateway capability registry and registered backends with guarantees; switching affects new runs only |
| 12B-F17 | Keybindings for every primary action without conflicting with upstream defaults; commands discoverable in the command palette |
| 12B-F18 | Localization readiness via `package.nls.json` and `vscode.l10n` |

### 9.3 Optional ForgeComputer slice (M5, only with owner authorization)

| Ref | Requirement |
|---|---|
| 12B-C01 | A ForgeRuntime backend advertises a graphical-session capability (name per the 4A capability registry); without it the feature is unavailable with that reason, never simulated |
| 12B-C02 | The graphical environment is a Linux container or VM in the execution plane with a virtual display, resource caps, TTL, non-root user and egress denied by default except authorized preview targets |
| 12B-C03 | Agent tools: screenshot, pointer move and click, type text, key press, scroll; each validated, rate-limited and policy-gated (consequential input requires approval per mode) |
| 12B-C04 | IDE display panel streams frames through the stream-ticket mechanism; default implementation is owned frame streaming (screenshots plus input events); any third-party display client needs a license review, and copyleft licenses need owner approval |
| 12B-C05 | Human takeover: the user can pause the agent and interact; user input goes only to the sandbox |
| 12B-C06 | No access to the host macOS desktop: AgentForge code must not use Electron `desktopCapturer`, macOS screen-recording, accessibility or input-synthesis APIs; Forge IDE must not trigger macOS privacy prompts for screen recording or accessibility because of AgentForge features |
| 12B-C07 | Screenshots and input logs are artifacts with redaction and retention policy; capture is minimized |

### 9.4 Nonfunctional requirements

| Ref | Requirement | Check |
|---|---|---|
| 12B-N01 | Welcome page interactive within 1.5 s after the workbench is ready on the M2 dev build (record observed value) | Measured |
| 12B-N02 | Webviews meet WCAG 2.2 AA targets: zero serious or critical axe violations in light, dark and high-contrast themes; full keyboard operation; screen reader labels | Automated plus VoiceOver spot check |
| 12B-N03 | Every webview has a nonce-based CSP with `default-src 'none'`; `frame-src` only for the preview origin and the ForgeComputer stream origin where used | Automated HTML assertion |
| 12B-N04 | No token reaches any webview or log (canary test) | Automated |
| 12B-N05 | Integration extension activation adds at most 300 ms to startup on the M2 dev build (record observed value) | Measured |
| 12B-N06 | UI states for runs and approvals equal server states in all scenario tests; no optimistic completion | Scenario assertions |
| 12B-N07 | ForgeComputer (if built): sandbox memory and CPU within caps; teardown leaves no running containers; no outbound connections outside the allowlist | Runtime checks |

## 10. Contracts, domain models, serialization and versioning

- `QuickActionDefinition` (shared with Forge Web and the extension; versioned in `packages/contracts`):

```ts
interface QuickActionDefinition {
  id: string;                        // stable, e.g. "build-from-idea"
  version: number;
  title: string;                     // localization key resolved client-side
  description: string;
  icon: string;                      // icon token, not emoji
  workflowTemplateId: string | null; // lifecycle or agent template
  defaultMode: "ask" | "plan" | "edit" | "agent" | "autonomous" | "security" | "forensics" | null;
  inputSchema: object | null;        // JSON Schema for the prefilled form
  requiredCapabilities: string[];    // backend and service capabilities
  requiredPermissions: string[];     // evaluated server-side; client gets availability only
  approvalHints: string[];           // gates the workflow will request
  group: "primary" | "more";
}

interface QuickActionAvailability {
  id: string;
  available: boolean;
  reason?: "not_signed_in" | "no_backend" | "capability_missing" | "permission_missing" | "policy_disabled" | "entitlement_missing";
}
```

- Integration extension depends on a versioned exported API from the Forge Extension (`getApi(version)`); breaking changes bump the version and keep the previous one until both extensions update together.
- ForgeComputer frames: `{ seq, capturedAt, width, height, encoding: "png" | "jpeg", data }`; input events `{ seq, kind, x?, y?, text?, key? }`; both versioned in `packages/contracts` if M5 is built.
- Settings and global state keys namespaced `forgeIde.*`, versioned with migrations.

## 11. Security, privacy and trust boundaries

Trust boundaries: workspace and repository content (hostile data), artifact content and model output (hostile data), extension host (trusted client), webviews (sandboxed renderers), preview origin (isolated), terminal and ForgeComputer streams (ticket-scoped), execution-plane sandboxes (untrusted code), host macOS (out of scope for agent control).

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Forged deep link via the URL protocol opens a malicious action with prefilled arguments | Protocol handler accepts only allowlisted paths, validates parameters against the action input schema, always shows the form for confirmation, never auto-submits | Protocol fuzzing |
| T | Artifact or wireframe HTML executes in a privileged webview | Untrusted HTML only on the preview origin in a sandboxed iframe | XSS and script-execution fixtures |
| T | Quick-action form tampering raises scope | Server validates inputs and evaluates permissions and policy | Lower-privilege role tests |
| R | Disputed approvals or cancellations from the IDE | Server audit with IDE client label and version | Audit assertions |
| I | Token leakage to webviews or display streams | Tokens only in the Forge Extension host; canary tests | N04 |
| I | ForgeComputer screenshots capture secrets | Synthetic data, minimized capture, redaction, retention policy | Fixture with canary secrets |
| D | Large artifacts or streams freeze the workbench | Size limits, virtualization, throttled rendering | Synthetic large fixtures |
| E | ForgeComputer escapes to the host desktop | Execution-plane sandbox only; banned API list; no host display or input access | C06 code search and runtime check |

Privacy: context sharing follows 11B consent; ForgeComputer sessions use synthetic data only during development.

## 12. Evidence, audit and forensic impacts

- Runs started from quick actions carry the action ID and version as run metadata so investigators can tell which prefilled workflow started a run.
- Approval, cancellation, deploy request and export request events are recorded server-side with the IDE client label.
- ForgeComputer actions (if built) are tool invocations like any other: request, policy decision, result, screenshot artifact digests, redaction record. Missing frames or dropped input events are recorded as coverage gaps.
- The IDE never modifies evidence; investigation views are read-only.

## 13. Ordered implementation steps and file layout

1. **M1:** exported API from the Forge Extension (if missing); integration extension scaffold; bundling both as built-in extensions in the 12A build; welcome page webview, walkthrough, recent projects (stable API or a justified small patch), status bar items, keybindings, localization files.
2. **M2:** quick-action forms, previews and budget display; run progress with cancel, pause and resume; approvals inline; chat placement; artifact custom editors with the preview-origin iframe.
3. **M3:** remote run terminal naming, browser panel, PR status view, deployment view, investigation view, evidence coverage everywhere.
4. **M4:** scenario tests for all 14 quick actions plus the four "More actions", security tests, accessibility, performance measurements, screenshots, docs and evidence.
5. **M5 (optional, owner-authorized):** graphical sandbox backend capability, owned frame streaming, input tools with policy, takeover, banned-API checks, teardown tests.

```text
apps/desktop-ide/
  extensions/
    forge-ide-integration/
      package.json            # extensionDependencies on the Forge Extension; contributes views, editors, walkthroughs, keybindings, configuration
      package.nls.json
      src/extension.ts
      src/welcome/{panel.ts,recent.ts,quickActions.ts}
      src/runs/{progress.ts,cancel.ts}
      src/artifacts/{customEditors.ts,previewFrame.ts}
      src/browserPanel/{panel.ts,targets.ts}
      src/git/prStatusView.ts
      src/deploy/deploymentView.ts
      src/investigation/{timeline.ts,graphTable.ts}
      src/status/{environment.ts,evidence.ts,budget.ts}
      src/protocolHandler.ts
      src/forgeComputer/       # only if M5 is authorized
      webview/                 # React apps using @agentforge/ui tokens mapped to --vscode-* variables
      test/{unit,integration,scenarios,security,a11y}/
  product/builtin-extensions.json   # add both extensions with license entries
```

## 14. Error handling, retry, idempotency, concurrency and recovery

- Action submission uses an idempotency key per user confirmation; network failure leads to a state re-query, never a blind resubmit.
- Cancellation is a request; the UI shows `cancelling` until the server reports `cancelled`, and explains if a running tool call must be reconciled first.
- Stream reconnects follow 11B rules; gaps are visible.
- IDE restart: the welcome page and run views rehydrate from the server; local state is a cache only.
- ForgeComputer: lost stream shows "display disconnected" while the agent's state comes from the server; sandbox TTL expiry ends the session cleanly and records it.
- Concurrency: two windows on the same run see identical server state; approvals decided elsewhere update both.

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit | Availability mapping, form validation against input schemas, protocol handler validation, state mapping, budget display | Mock |
| Integration (branded IDE test host) | Both built-in extensions activate; exported API works; welcome renders with availability reasons; status bar items | Mock API and live dev IdP |
| Scenario (all 14 actions plus 4 more) | For each: unavailable reason path, form submit, run creation, progress, approval or denial, cancellation, typed error injection, budget block; on a synthetic repository with a mocked model provider | Live local stack, provider mocked (label) |
| Durability | Close and reopen the IDE mid-run; run continues server-side and the view resumes | Live local stack |
| Security | CSP assertions, token canary, preview-origin isolation, protocol fuzzing, hostile artifact fixtures | Mock and live |
| Accessibility | axe on all webviews in three theme kinds, keyboard-only walkthrough, VoiceOver spot check | Local |
| Performance | N01, N05 measurements with method | Measured |
| ForgeComputer (M5) | Capability absent path; session start and teardown; input tools under policy; banned-API code search; no host privacy prompts; egress allowlist; resource caps | Live local Docker sandbox |

## 16. Reproducible commands

Placeholders until created; use actual script names from 12A.

```bash
pnpm --filter @agentforge/vscode-extension build
apps/desktop-ide/scripts/build-dev.sh darwin-arm64          # from 12A
pnpm --filter forge-ide-integration build                   # (new) package name to be decided
pnpm --filter forge-ide-integration test                    # (new) unit
pnpm --filter forge-ide-integration test:integration        # (new) runs against the branded executable
pnpm --filter forge-ide-integration test:scenarios          # (new) needs the local stack
docker compose -f infrastructure/docker/compose.dev.yaml up -d   # placeholder path from Phase 3
```

## 17. CI, documentation and traceability updates (same change)

- CI: build and unit tests for the integration extension; integration tests in a headless Linux job against a cached branded build if feasible, otherwise documented as local-only with the reason.
- Docs: ADR for IDE surface architecture (extension-first, exported API, browser panel and preview rules, ForgeComputer decision); `apps/desktop-ide/README.md`; [docs/design/component-inventory.md](../docs/design/component-inventory.md) (IDE section); [docs/design/accessibility-plan.md](../docs/design/accessibility-plan.md); [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md); [CHANGELOG.md](../CHANGELOG.md).
- Evidence: `docs/evidence/phase-12/12b/` with scenario reports, screenshots (welcome, each quick-action form, run progress, approvals, browser panel, investigation view, light, dark, high contrast), accessibility reports and measurements.
- Traceability: `IDE`, `LIF`, `INV`, `SEC`, `PRV` IDs.

## 18. Acceptance criteria and definition of done

- [ ] Welcome page complete per 12B-F01 with real data and honest availability reasons.
- [ ] All 14 quick actions and the 4 additional actions pass their scenario tests including cancel, error, budget and approval paths.
- [ ] Agent, plan, artifact previews, diff, approvals, terminal, browser panel, PR status, deployment, evidence and incident views work against the local stack or show recorded capability-unavailable states.
- [ ] Runs survive IDE restarts.
- [ ] Security, accessibility and performance checks recorded; zero serious or critical axe violations.
- [ ] Workbench patch count and size within the 12A budget, each justified.
- [ ] ForgeComputer: either built under owner authorization with all C-requirements tested, or recorded as **Planned** (not authorized) with no partial code shipped enabled.
- [ ] Docs, traceability, evidence and handoff updated.

## 19. Review, rollback and known limitations

Review: owner UX review on the dev build; security review of previews, protocol handler and (if built) ForgeComputer. Rollback: remove the integration extension from the built-in list; revert patches through the series. Known limitations to record: dev builds unsigned until 12C; recent projects depends on the chosen mechanism; ForgeComputer status; English only.

## 20. Git delivery

Branches: `feat/forge-ide-agent-surfaces` (or per milestone), `feat/forge-ide-forgecomputer` (optional). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. No distribution, paid resources, credential access or Coolify VPS access. Stop at the end of 12B.

## 21. Completion and handoff report

`docs/planning/handoffs/<date>-12b-agent-surfaces.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md): milestones delivered, quick-action scenario matrix with PASS/FAIL/BLOCKED per action and path, patches added, accessibility and security results, measurements, ForgeComputer status and authorization record, PR URLs and merge SHAs, next step (12C or gate), recommended model and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/12-forgeide.md and prompts/12b-integrated-agent-surfaces.md completely. Execute only 12B (next incomplete milestone recorded in docs/planning/current.md; ForgeComputer M5 only if I authorize it in this message): verify prerequisites, implement and test against the real local stack, record evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
