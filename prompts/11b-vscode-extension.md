# 11B: Forge Extension for VS Code

## 1. Header

| Field | Value |
|---|---|
| ID | 11B |
| Title | Forge Extension: first-class VS Code extension |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua, product owner, J-Wise Tech Solutions. Implementation by Claude Code sessions under owner review. |
| Revision / date | 1.1, 2026-12-07 (SRS 0.3 work tracking and collaboration references, DEC-0B-17; 1.0: 2026-12-06) |
| Parent phase | [Phase 11 overview and exit gate](11-web-vscode-extension.md) (also read it) |
| Prerequisites | 3 (OIDC, tenancy, permissions), 6 (harness, run contracts, CLI alpha), 11A milestone M1 (component library); 4B, 5A, 6D, 7A, 8A, 9 and 2C for the views that surface their capabilities |
| Estimated session count | 2 to 4 sessions (M1 foundation and auth; M2 runs, chat, plans, diffs, approvals; M3 diagnostics, tests, findings, deployment, evidence, terminal, previews; M4 validation and packaging). Estimate, not a commitment. |
| Environment class | Local macOS (primary); hosted Linux CI for headless extension tests. No Linux lab. |

## 2. Objective and outcome

Deliver the Forge Extension in `apps/vscode-extension`, the first-class VS Code surface named in CLAUDE.md section 1: "chat, task plans, workspace diff review, diagnostics, tests, approvals, security findings, deployment and evidence". CLAUDE.md also directs that the developer experience is validated here before an editor fork is maintained (Phase 12), so this extension is the base that Forge IDE later bundles.

Outcome when done: a developer installs a privately distributed, signed VSIX, signs in through the system browser (OIDC with PKCE), picks an organization, project and backend, starts a task in a chosen mode, follows the plan and live activity, reviews proposed changes in VS Code's native diff editor, applies an approved patch to the local workspace with path-safety checks, sees agent and ForgeShield findings as diagnostics, sees ForgeTest results in the Test Explorer, approves or denies pending actions, follows deployments, checks evidence coverage, watches the run terminal stream and opens app previews through scoped forwarding. Every action uses the same contracts and server-side permissions as CLI, API and Forge Web. Webviews are locked down with a strict CSP and never receive tokens.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart TD
    P3["3: OIDC, tenancy, permissions"] --> X1["M1: scaffold, auth provider, settings, trust"]
    U1["11A M1: component library"] --> X1
    X1 --> X2["M2: runs, chat, plans, diffs, approvals"]
    P6["6: run contracts and SSE"] --> X2
    P5A["5A: approvals"] --> X2
    X2 --> X3["M3: diagnostics, tests, findings, deploy, evidence, terminal, previews"]
    P8A["8A: findings"] --> X3
    P6D["6D: ForgeTest results"] --> X3
    P9["9: deployments"] --> X3
    P4B["4B: terminal attach"] --> X3
    P2C["2C: offline verifier"] --> X3
    X3 --> X4["M4: validation, packaging, private distribution"]
    P9A["9A: signing pipeline"] --> X4
    X4 --> GATE["Phase 11 exit gate"]
```

Verify before starting:

- `packages/sdk-typescript` builds for Node (the extension host is Node) and exposes runs, approvals, artifacts, findings, deployments, evidence and quick-action endpoints; check whether stream tickets and preview sessions exist (added by 11A if needed).
- The Phase 3 IdP supports public clients with PKCE and allows registering custom-scheme redirect URIs (`vscode://...`) and loopback redirects; record what is actually supported.
- 11A component library subpath exports and the token CSS file name.
- Phase 4 local backend adapter: how a local workspace is registered and authorized; whether the extension or a separate local worker owns that process.
- Offline evidence verifier CLI from Phase 2C: command name and output format.
- Phase 9A signing pipeline: whether it can sign a VSIX blob (checksum plus signature).
- The installed VS Code version on the Mac (`code --version`); choose and record the minimum supported VS Code engine by testing, not by assumption.

## 4. Mandatory reading list

1. [CLAUDE.md](../CLAUDE.md) completely; focus on sections 1 (Forge Extension), 2 (task plan panel, agent chat, approval inbox, diff viewer, diagnostics), 5 (execution modes, tools, browser and web, forensic integration), 7 (approval binding) and 8 (privacy).
2. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md), [MODEL-STRATEGY.md](MODEL-STRATEGY.md), [PHASE-INDEX.md](PHASE-INDEX.md), [Phase 11 overview](11-web-vscode-extension.md), [11A](11a-design-system-forge-web.md).
3. [docs/planning/current.md](../docs/planning/current.md) and the latest handoff in [docs/planning/handoffs/](../docs/planning/handoffs/README.md).
4. [ADR-0005](../docs/adr/ADR-0005-shared-design-tokens.md), [ADR-0011 release distribution and signing](../docs/adr/ADR-0011-release-distribution-and-signing.md), the 11A ADRs and Phase 3 to 10 ADRs via [docs/adr/README.md](../docs/adr/README.md).
5. SRS sections `EXT`, `IDN`, `POL`, `TST`, `SHD`, `DEP`, `EVD`, `SEC`, `PRV` in [SRS-AF-001](../docs/srs/SRS-AF-001.md); [docs/api/conventions.md](../docs/api/conventions.md); [docs/security/threat-model.md](../docs/security/threat-model.md).
6. Prior prompts: [06f-cli-alpha-end-to-end.md](06f-cli-alpha-end-to-end.md) (parity reference), [04a-backend-contract-workspace-lifecycle.md](04a-backend-contract-workspace-lifecycle.md), [05a](05a-policy-approval-mcp-gateway.md), [06d-forgetest-runner.md](06d-forgetest-runner.md), [08a](08a-security-scanning-findings.md), [09a](09a-build-provenance-registry.md), [02c](02c-provenance-timeline-verifier.md).
7. Official VS Code extension documentation for webviews (security and CSP), authentication providers, SecretStorage, Workspace Trust, testing and packaging. Read the current pages at implementation time; record URLs and access date in the ADR.

## 5. Recommended Claude Code model and effort

| Milestone | Model and effort | Reason |
|---|---|---|
| M1 auth, settings, trust | `opus`, effort `high` | OAuth flows, secret storage and settings scoping are security-critical |
| M2, M3 | `opus`, effort `medium` | Integration work on established contracts |
| M4 validation and packaging | `opus`, effort `high` | Security tests and signing integration |

Lower-cost alternative: `sonnet` at `high` for M2 and M3 view work once M1 is merged. Escalation triggers: webview CSP or message-protocol changes, token handling, patch-apply path safety failures, unexplained extension host crashes. Escalate to `opus` at `xhigh` or `fable` (explicit `/model fable`, v2.1.321 or later, may bill to usage credits).

Start: `claude --model opus --effort high` or `/model opus`, `/effort high`, then `/effort status`. `opus` needs Claude Code v2.1.280 or later; `sonnet` needs v2.1.284 or later (`claude update`). Confirm in your own `/model` picker. This is the development-session model, not AgentForge's runtime provider.

## 6. Environment and language/tooling matrix

| Step | Environment | Tooling (verify versions, pin, no `latest`) |
|---|---|---|
| Extension host code | Local macOS | TypeScript strict, Node (version bundled by the target VS Code; verify), bundler such as esbuild |
| Webview UI | Local macOS | React 19, `@agentforge/ui` tokens and components, bundled with esbuild or Vite |
| Extension tests | Local macOS; hosted Linux CI with a virtual display | `@vscode/test-cli` and `@vscode/test-electron` (verify current names), Mocha in the extension host; Vitest for pure modules; Playwright for the webview harness |
| Local stack for E2E | Local macOS with Docker | Same minimal stack as 11A; mocked model provider |
| Packaging | Local macOS and CI | `@vscode/vsce` (verify) `package` only; never `publish` |
| Signing | Phase 9A pipeline | Checksum and signature of the VSIX; keys never local or in source |
| Linux lab, Coolify VPS | Not used | Lab reserved for native Linux validation; VPS excluded |

**Hard boundaries:** no Coolify VPS access; no paid resources; no Visual Studio Marketplace or public Open VSX publication; no real secrets (test IdP client IDs in ignored local config); no fabricated results.

## 7. Scope and explicit exclusions

In scope: section 2, distributed as a private VSIX.

Excluded:

- Running model-proposed commands or tools inside the extension host process. Execution always happens in a ForgeRuntime backend (local, Docker, remote, managed) under policy.
- Embedding the harness, model gateway or provider keys in the extension.
- Public marketplace publication, auto-update service (12C and 14D), Forge IDE bundling (12B).
- Full forensic case UI (link to Forge Web; the extension shows coverage and summaries read-only).
- Relying on VS Code's built-in chat UI or Chat Participant API unless an ADR shows it works in both VS Code and Code - OSS builds; default is an owned webview chat view.
- Remote Development scenarios (Remote - SSH, Dev Containers, Codespaces) beyond documenting the extension kind decision; mark them **Planned** and not yet verified.
- Telemetry beyond what the owner approves; default none, and always respect `vscode.env.isTelemetryEnabled`.

## 8. Architecture and module boundaries

```mermaid
flowchart LR
    subgraph VSC["VS Code"]
        HOST["Extension host: auth, API client, state store, commands"]
        VIEWS["Native views: trees, diagnostics, tests, diff editor, pseudoterminal, status bar"]
        WVC["Webviews: chat, plan, approval detail, run activity"]
    end
    HOST --> VIEWS
    HOST <-->|"validated, versioned messages"| WVC
    HOST -->|"OIDC tokens from SecretStorage"| API["AgentForge API"]
    HOST -->|"stream ticket"| TGW["Terminal stream gateway"]
    HOST -->|"openExternal exchange URL"| PRV["Preview origin"]
    API --> BK["ForgeRuntime backend executes tools"]
```

Boundaries:

- **Extension host** owns authentication, the generated API client, a per-window state store, commands, native view providers and all network calls. It is the only component that holds tokens.
- **Webviews** render UI only. They receive minimal view state, never tokens, never raw API payloads with unneeded fields, and send intent messages back. Prefer native VS Code UI (tree views, diff editor, Problems, Test Explorer, terminals, status bar, quick picks) and use webviews only for chat, plan, activity and approval detail.
- **Execution** stays in backends. For local workspaces the Phase 4 local adapter runs with an explicit, user-confirmed workspace root; the extension can display and request that registration but never widens it.
- **Shared code**: contracts from `packages/contracts`/`packages/sdk-typescript`; tokens and components from `@agentforge/ui`; the quick-action catalog from the API. No imports from `apps/web` or `apps/website`.

Contributions (names are proposals; the publisher ID and extension ID are owner decisions):

- View container `agentforge` with views: Runs, Plan, Approvals, Findings, Deployments, Evidence.
- Commands: `agentforge.signIn`, `agentforge.signOut`, `agentforge.selectOrganization`, `agentforge.selectProject`, `agentforge.selectBackend`, `agentforge.startTask`, `agentforge.openChat`, `agentforge.showPlan`, `agentforge.cancelRun`, `agentforge.reviewChanges`, `agentforge.applyApprovedPatch`, `agentforge.openApprovals`, `agentforge.runTests`, `agentforge.showFindings`, `agentforge.requestDeploymentPlan`, `agentforge.showEvidenceCoverage`, `agentforge.verifyEvidenceBundle`, `agentforge.openTerminalStream`, `agentforge.openPreview`, `agentforge.openInForgeWeb`.
- Status bar: account and organization, active backend and environment, active run state, budget usage, evidence coverage for the active run.
- Configuration: `agentforge.apiBaseUrl` (scope `application` so a workspace cannot redirect tokens to another server; no invented public default), `agentforge.webBaseUrl` (scope `application`), `agentforge.contextSharing` (`off`, `ask`, `trustedWorkspacesOnly`; default `ask`), `agentforge.defaultMode`. Settings never hold secrets.
- `capabilities.untrustedWorkspaces`: `limited`, with `restrictedConfigurations` covering every network and context-sharing setting. In untrusted workspaces: no context upload, no patch apply, read-only views.

## 9. Functional and nonfunctional requirements

Map rows to concrete `FR-EXT-*`, `NFR-EXT-*`, `NFR-SEC-*`, `NFR-PRV-*` IDs in [docs/traceability/matrix.md](../docs/traceability/matrix.md).

| Ref | Functional requirement |
|---|---|
| 11B-F01 | `AuthenticationProvider` with ID `agentforge`: Authorization Code with PKCE and state through the system browser; redirect via the extension URI handler using `vscode.env.asExternalUri`, or a loopback redirect per RFC 8252 (ADR decides, based on IdP support); device authorization grant only if the IdP supports it; tokens in `SecretStorage`; refresh rotation; sign-out revokes where supported |
| 11B-F02 | Organization, project and backend selection with capability and health display; backend switch affects new runs only |
| 11B-F03 | Chat view with explicit mode selector (Ask, Plan, Edit, Agent, Autonomous, Security, Forensics); the server enforces scopes; the UI shows the scope actually granted |
| 11B-F04 | Task plan view and activity timeline driven by SSE with resume; exact server run states; pause, resume and cancel confirmed by the server; disconnect shown distinctly from cancel |
| 11B-F05 | Workspace diff review in the native diff editor using a read-only virtual document scheme for proposed content; per-file base hash check against the local file; conflicts shown, never overwritten |
| 11B-F06 | Apply approved patch: allowed only in trusted workspaces; requires the server-side approval when policy demands one; resolves every target with `realpath` inside a workspace folder; rejects absolute paths, `..` traversal, symlink escapes, writes under `.git/` and files outside the patch manifest; applies through `WorkspaceEdit` so undo works; reports resulting file hashes to the server, labeled client-reported |
| 11B-F07 | Context sharing: before any workspace content leaves the machine, show which files and sizes will be sent; honor `.gitignore`, the AgentForge ignore file (name decided in ADR) and secret-pattern exclusions; enforce size limits; record consent per workspace |
| 11B-F08 | Diagnostics: agent review comments and ForgeShield findings as a `DiagnosticCollection` named AgentForge with severity mapping, source, finding ID and code actions to open detail or start a fix run |
| 11B-F09 | Tests: a `TestController` that shows ForgeTest results from runs with passed, failed, skipped and unavailable states, durations and artifact links; a command to request a ForgeTest run on the selected backend |
| 11B-F10 | Approvals view with badge count and notifications; detail webview shows the exact action (tool, schema version, normalized redacted arguments, resource, environment, risk, policy rule, expiry); approve or deny with reason; step-up opens the system browser when policy requires recent authentication |
| 11B-F11 | Security findings view grouped by severity and file, with evidence references and remediation text from the server |
| 11B-F12 | Deployments view: environments, deployment status, request a deployment plan (creates a server-side plan subject to approval); no cloud credentials in the extension |
| 11B-F13 | Evidence: coverage for the active run (missing sources, gaps, unverified items); read-only case summaries with links to Forge Web; `verifyEvidenceBundle` runs the Phase 2C offline verifier if installed and shows its real output and exit status |
| 11B-F14 | Terminal stream: a `Pseudoterminal` attached through a stream ticket; read-only unless the principal holds terminal write permission; truncation markers; exit code and signal |
| 11B-F15 | Previews: open the preview through a one-time exchange URL with `vscode.env.openExternal` after confirmation; optional webview with an iframe restricted to the preview origin |
| 11B-F16 | Start-task quick pick fed by the shared quick-action catalog with availability states |
| 11B-F17 | Clear "update required" state when the server no longer supports the extension's contract range |
| 11B-F18 | FR-EXT-004 (SRS 0.3): the signed-in member's assigned work items, mentions and notifications, opening the linked run, diff, artifact or approval in the existing views, with Forge Web's server-side permissions (Should). Milestone M3 |

| Ref | Nonfunctional requirement | Check |
|---|---|---|
| 11B-N01 | Lazy activation (`onCommand`, `onView`, `onUri`, `onAuthenticationRequest`); activation time recorded from VS Code's running-extensions view on the M2; target 300 ms or less | Measured |
| 11B-N02 | VSIX size target 10 MB or less with bundled output; no `node_modules` tree shipped unbundled | Package listing |
| 11B-N03 | Every webview HTML has a CSP meta tag: `default-src 'none'`; scripts only with a per-load random nonce; styles and fonts from `webview.cspSource`; images from `webview.cspSource` and `data:` only unless justified; `frame-src` only the preview origin where used | Automated HTML assertion |
| 11B-N04 | `localResourceRoots` limited to the extension's built webview directory; `enableScripts` only for views that need it; no remote scripts; no `eval` | Test and code review |
| 11B-N05 | Webview messages validated against a versioned schema; unknown types and payloads over 1 MiB rejected and logged without content | Fuzz and unit tests |
| 11B-N06 | No token or secret ever crosses into a webview or appears in logs or the output channel | Instrumented test with token canaries |
| 11B-N07 | Accessibility: native views use labels and keyboard commands; webviews meet WCAG 2.2 AA targets with zero serious or critical axe violations in light, dark and high-contrast themes; webview styles map tokens onto `--vscode-*` theme variables | Automated plus manual (VoiceOver) |
| 11B-N08 | Live updates render within 1 s of the server event on the local stack; no optimistic success states | E2E timing and assertions |
| 11B-N09 | Supported VS Code engine range declared from actual tests on the minimum and current stable versions | Test matrix record |

## 10. Contracts, domain models, serialization and versioning

- API calls use `@agentforge/sdk-typescript`. The extension sends a client identifier header (for example `X-AgentForge-Client: vscode-extension/<version>`; name per [docs/api/conventions.md](../docs/api/conventions.md)) used for audit labeling only, never for authorization.
- Webview protocol in `apps/vscode-extension/src/protocol/` as discriminated unions validated with a schema library (choose and pin; zod is a candidate):

```ts
type HostToWebview =
  | { v: 1; type: "state.snapshot"; run: RunViewLite; plan: PlanStepView[] }
  | { v: 1; type: "run.event"; seq: number; event: ActivityItemView }
  | { v: 1; type: "theme.changed"; kind: "light" | "dark" | "highContrast" | "highContrastLight" }
  | { v: 1; type: "error"; code: string; correlationId?: string };

type WebviewToHost =
  | { v: 1; type: "ui.ready" }
  | { v: 1; type: "chat.send"; text: string; mode: Mode }
  | { v: 1; type: "run.cancel"; runId: string }
  | { v: 1; type: "approval.open"; approvalId: string }
  | { v: 1; type: "diff.open"; changeId: string; path: string };
```

- Patch manifest (from the run's change artifact): `{ changeId, baseRevision, files: [{ path, baseSha256, newSha256, mode: "modify" | "create" | "delete" }], approvalId? }`. The extension recomputes hashes locally before and after applying.
- Versioning: the protocol carries `v`; host and webview bundles ship together, but persisted webview state is migrated or discarded on version change. The extension declares its supported API contract range and reacts to deprecation headers.
- Extension settings and global state are versioned with a migration function for renamed keys.

## 11. Security, privacy and trust boundaries

Trust boundaries: VS Code workspace content (untrusted, may be hostile), workspace settings (untrusted), extension host (trusted client code holding tokens), webviews (sandboxed, treated as untrusted renderers of hostile content), system browser and IdP, AgentForge API (authoritative), preview origin (isolated).

| STRIDE | Threat | Control | Test |
|---|---|---|---|
| S | Malicious workspace sets `apiBaseUrl` to an attacker server to capture tokens | Network settings scoped to `application`; restricted in untrusted workspaces; base URL change requires re-authentication and confirmation | Workspace-settings override test |
| S | OAuth callback forgery or code interception | PKCE S256, state check, single-use callback, exact redirect matching at the IdP | Mismatched state, replayed callback tests |
| T | Patch writes outside the workspace or into `.git` | `realpath` containment, manifest-only paths, symlink rejection, base hash check | Traversal and symlink fixtures |
| T | Webview sends forged commands | Schema validation, allowlisted message types, host re-checks permissions via API | Fuzz tests |
| R | Disputed approval from the extension | Server audit with actor, client label, version, correlation ID | Audit assertions |
| I | Token exposure to webviews, logs or other extensions | Tokens only in `SecretStorage` and memory; redacted logging; canary test | N06 |
| I | Uploading secrets or ignored files as context | Consent preview, ignore rules, secret patterns, size limits | Fixture repository with secrets and ignored files |
| I | Hostile Markdown or HTML in chat and plan content | No raw HTML; sanitizer; CSP; no remote resources | XSS fixture suite |
| D | Event floods or huge diffs freezing the extension host | Bounded queues, throttled rendering, large-file placeholders | Synthetic flood test |
| E | Agent mode escalates scope | Scopes enforced by the server; the extension shows granted scope and cannot grant more | Lower-privilege role tests |

## 12. Evidence, audit and forensic impacts

- Approvals, cancellations, deployment plan requests and patch-apply reports are recorded server-side with the client label (self-reported). Patch-apply reports include file hashes computed locally and are labeled client-reported, not independently verified.
- Context uploads are recorded server-side with file list, sizes and content digests per the redaction policy, so investigators can tell what left the developer's machine.
- The extension never edits evidence; offline verification output is shown verbatim with tool version.

## 13. Ordered implementation steps and file layout

1. **M1:** ADR (extension architecture: auth flow choice, extension kind, webview approach, chat UI choice, ignore file name, distribution channel proposal). Scaffold package, bundling, activation events, `AuthenticationProvider`, settings with scopes, Workspace Trust handling, API client wiring, status bar, output channel with redaction.
2. **M2:** Runs, Plan and Approvals views; chat webview with protocol; SSE client with resume; native diff review; patch apply with path safety; context-sharing consent.
3. **M3:** Diagnostics, TestController, findings, deployments, evidence coverage and verifier command, terminal `Pseudoterminal`, preview opening, quick-action quick pick.
4. **M4:** Security, accessibility and performance tests; packaging; checksum and signature through the Phase 9A pipeline; private distribution instructions; docs and evidence.

```text
apps/vscode-extension/
  package.json            # manifest: name, publisher (owner decision), engines.vscode, contributes, activationEvents, private: true
  .vscodeignore
  LICENSE                 # proprietary notice per LICENSING.md, owner approved
  THIRD_PARTY_NOTICES.md  # bundled dependency notices
  esbuild.config.mjs
  src/extension.ts
  src/auth/{provider.ts,pkce.ts,uriHandler.ts,tokenStore.ts}
  src/api/{client.ts,sse.ts,streamTickets.ts}
  src/state/store.ts
  src/views/{runs.ts,plan.ts,approvals.ts,findings.ts,deployments.ts,evidence.ts}
  src/diff/{proposedContentProvider.ts,applyPatch.ts,pathSafety.ts}
  src/diagnostics/findings.ts
  src/testing/controller.ts
  src/terminal/streamPty.ts
  src/preview/openPreview.ts
  src/context/{consent.ts,ignore.ts,secretPatterns.ts}
  src/protocol/{messages.ts,validate.ts}
  src/statusBar.ts
  webview/                # React apps: chat, plan, approval detail, activity; theme bridge CSS mapping tokens to --vscode-* variables
  test/unit/  test/integration/  test/e2e/  test/fixtures/
```

## 14. Error handling, retry, idempotency, concurrency and recovery

- Typed API error codes map to notifications or view states; never parse message text; show correlation IDs.
- Mutations carry idempotency keys per user intent; on network failure re-query state before offering retry; never auto-retry approvals, cancellations, deployment requests or patch apply.
- SSE and terminal streams reconnect with backoff (cap 30 s) and resume from the last sequence; after a gap the view resynchronizes from a snapshot and marks the gap.
- Token refresh is single-flight; concurrent requests wait for one refresh; on refresh failure the provider emits a session change and views switch to signed-out state without losing local UI state.
- Patch apply is all-or-nothing per change set: validate every file first, then apply one `WorkspaceEdit`; if VS Code reports failure, show which files changed and do not report success.
- Multiple VS Code windows: state store per window; token refresh coordinated through `SecretStorage` change events.

## 15. Test plan

| Level | Content | Label |
|---|---|---|
| Unit (Vitest) | PKCE generation, state handling, path safety (traversal, absolute, symlink, `.git`), ignore and secret pattern filtering, protocol validation, error mapping, reducer for activity events | Mock |
| Fuzz/property | Protocol validator with random and oversized messages; path-safety with generated path strings including Unicode and separators | Mock |
| Extension integration (VS Code test host) | Activation, commands registered, auth provider sign-in against the dev IdP, untrusted workspace restrictions, settings scope enforcement, diagnostics and TestController population from fixture API responses | Mock API (labeled) and live dev IdP |
| End-to-end | Sign in; start a task on a synthetic repository via the local stack with a mocked model provider; follow plan and states; approve and deny; review diff; apply approved patch; see findings and test results; open terminal stream from a real process; open preview; check evidence coverage; run verifier on a fixture bundle | Live local stack, provider mocked (label) |
| Security | CSP assertions for every webview, token canary across postMessage and logs, workspace settings override attack, callback replay, XSS fixtures, patch traversal fixtures, consent bypass attempts | Mock and live |
| Accessibility | axe on webview harness in light, dark and high-contrast; keyboard walkthrough of all commands; VoiceOver spot check | Local |
| Compatibility | Minimum declared and current stable VS Code versions | Local and CI |
| Packaging | VSIX contents listing (no env files, no source secrets), size, checksum and signature verification | CI and local |

## 16. Reproducible commands

Scripts marked (new) are created here; use actual names if they differ and record them.

```bash
pnpm install
pnpm --filter @agentforge/vscode-extension build            # (new)
pnpm --filter @agentforge/vscode-extension lint
pnpm --filter @agentforge/vscode-extension typecheck
pnpm --filter @agentforge/vscode-extension test             # (new) unit
pnpm --filter @agentforge/vscode-extension test:integration # (new) VS Code test host
pnpm --filter @agentforge/vscode-extension package          # (new) runs vsce package, never publish
code --install-extension apps/vscode-extension/<artifact>.vsix   # placeholder artifact name
shasum -a 256 apps/vscode-extension/<artifact>.vsix
# Signature verification: use the exact command documented by the Phase 9A pipeline (placeholder)
```

## 17. CI, documentation and traceability updates (same change)

- CI: build, lint, typecheck, unit, integration in a headless VS Code test host on Linux, VSIX packaging and content check, secret scan of the VSIX; pinned actions; no secrets for untrusted PRs.
- Docs: ADR; `apps/vscode-extension/README.md` (install from private VSIX, sign-in, settings, limitations); [docs/architecture/module-map.md](../docs/architecture/module-map.md); [docs/commerce/release-distribution.md](../docs/commerce/release-distribution.md) extension section (private channel only); [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md); [CHANGELOG.md](../CHANGELOG.md).
- Evidence: `docs/evidence/phase-11/11b/` with command logs, test reports, screenshots and VSIX checksum.
- Traceability: `EXT`, `SEC`, `PRV` IDs linked to tests.

## 18. Acceptance criteria and definition of done

- [ ] Sign-in works through the system browser with PKCE; tokens only in `SecretStorage`; sign-out clears them.
- [ ] Malicious workspace settings cannot redirect API calls; untrusted workspaces are read-only.
- [ ] Runs, plans, chat, approvals and diffs reflect server state; no optimistic success.
- [ ] Patch apply passes all path-safety fixtures and refuses on hash conflict.
- [ ] Diagnostics, tests, findings, deployments, evidence, terminal and previews work against the local stack or show recorded capability-unavailable states.
- [ ] 11B-F18 (FR-EXT-004): only items the test principal can read are shown, and each opens its existing view; or the requirement is deferred with Daniel's recorded acceptance.
- [ ] Webview CSP, message validation and token canary tests PASS.
- [ ] Accessibility automated results and manual gaps recorded.
- [ ] VSIX packaged, checksummed and signed through the approved pipeline (or signing recorded as BLOCKED with reason); distributed only privately.
- [ ] Docs, traceability, evidence and handoff updated; definition of done per CLAUDE.md section 12.

## 19. Review, rollback and known limitations

Review: auth provider, settings scoping, patch apply, webview security, context consent. Rollback: revert the PR; users reinstall the previous private VSIX; the server contract range check prevents an old extension from using removed endpoints. Known limitations: private distribution only, no auto-update yet, Remote Development scenarios not verified, chat in an owned webview rather than the built-in chat UI, English only.

## 20. Git delivery

Branch: `feat/vscode-extension` (or `feat/vscode-extension-m<N>` per milestone). Use [.github/pull_request_template.md](../.github/pull_request_template.md). Standing authorization: push feature branches, open PRs and merge eligible AgentForge development PRs within this scope after inspecting the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required review, bypass protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Publishing the extension publicly is not authorized. Stop at the end of 11B; the Phase 11 gate runs in its own session.

## 21. Completion and handoff report

Create `docs/planning/handoffs/<date>-11b-vscode-extension.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [docs/planning/current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md): milestones delivered, files, ADR, requirement IDs, commands and exit codes, PASS/FAIL/BLOCKED/NOT RUN results, tested VS Code versions, VSIX checksum and signature status, accessibility gaps, security test results, PR URLs and merge SHAs, next step (Phase 11 gate), recommended model and exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/11-web-vscode-extension.md and prompts/11b-vscode-extension.md completely. Execute only 11B (next incomplete milestone recorded in docs/planning/current.md): verify prerequisites, implement and test against the real local stack, package privately, record evidence, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
