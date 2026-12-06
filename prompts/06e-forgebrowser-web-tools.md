# 6E: ForgeBrowser headless slice and web tools

| Field | Value |
|---|---|
| ID | 6E |
| Title | ForgeBrowser: TypeScript Playwright worker with ephemeral isolated contexts (Chromium first), scoped preview routes to workspace apps, egress and SSRF policy, prompt-injection handling, redaction, resource limits; authorized web fetch and search adapters |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-06 (aligned with CLAUDE.md Revision 2.0) |
| Parent phase | [Phase 6 overview and exit gate](06-forgecore-ai-agents.md) |
| Prerequisites | 4B merged (jobs, background processes); 4C merged (egress proxy with deny ranges and vetted-IP dialing); 5A merged (MCP gateway, policy, pinning, untrusted envelopes). 6B is needed only for the harness scenario tests in step 9; the worker itself can be built after 4C. |
| Estimated sessions | 2 (1: preview routes, browser worker core, isolation, egress, navigation and interaction tools; 2: snapshots, screenshots with masking, console and network metadata, web fetch and search adapters, injection corpus, limits, harness integration) |
| Environment class | Local macOS (headless Chromium, local backend, local egress proxy instance); hosted CI (headless Chromium). Authorized isolated Linux lab only for the optional Docker-backend browser sidecar test. Never the Coolify VPS. |

## Binding boundaries

- Never access the Hostinger KVM 4 / Coolify production VPS. No paid resources, public deployment, real secrets in Git or fabricated results.
- No host browser profile, cookies, sessions, tokens or local files are ever exposed to agent browser contexts. Every context is ephemeral and isolated per run.
- No public ports for previews by default. Preview routes are scoped to one run, authenticated and reachable only by that run's browser worker.
- Web content is untrusted, including prompt injection. External submissions, account changes and other consequential browser actions require policy approval; no bypass of access controls.
- No live web search provider is integrated without an owner decision; the search adapter ships with a mock only.
- Graphical desktop interaction (ForgeComputer) is out of scope; this slice is headless browser automation.

## 1. Objective and outcome

When 6E is done:

- `services/browser-worker` (TypeScript, package `@agentforge/browser-worker`) is a first-party MCP server exposing browser and web tools with pinned schemas through the 5A gateway, so every call gets schema validation, a policy decision, untrusted result envelopes and invocation records.
- The worker launches headless Chromium through the Playwright library (exact pinned version) and creates one ephemeral `BrowserContext` per run with no persistent storage, downloads disabled, service workers blocked, permissions denied, and all traffic routed through an egress proxy instance configured for that run.
- ForgeRuntime gains a minimal **preview route** capability: an app started in the run's workspace (local backend or Docker backend) can be exposed only to that run's browser worker through an allowlisted host and port entry in the run's egress policy plus a per-route token, never through a public port.
- Tools support navigation, accessibility-tree snapshots with element references, click, type, press, select, wait, viewport changes, screenshots with masking of sensitive fields, console messages and network request metadata, all bounded and redacted.
- `web.fetch` retrieves allowlisted documentation URLs through the egress proxy (GET only, size and type limits, HTML converted to sanitized text) and `web.search` is an adapter interface with a mock provider.
- An SSRF and egress corpus is 100 percent blocked, a prompt-injection corpus cannot cause actions beyond policy, masking and redaction tests pass, and no browser processes remain after runs.

## 2. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  R4B["4B jobs and background processes"] --> E1["6E.1 Preview route capability in ForgeRuntime"]
  R4C["4C egress proxy"] --> E1
  E1 --> E2["6E.2 Browser worker core: launch, contexts, proxy, limits"]
  P5A["5A MCP gateway and policy"] --> E3
  E2 --> E3["6E.3 Browser tools as MCP server"]
  E3 --> E4["6E.4 Snapshots, screenshots, masking, console, network metadata"]
  E3 --> E5["6E.5 web.fetch and web.search adapters"]
  E4 --> E6["6E.6 SSRF and injection corpora, cleanup"]
  E5 --> E6
  B6["6B harness"] --> E7["6E.7 Harness scenario integration"]
  E6 --> E7
  E7 --> N6F["6F end to end"]
```

Verify before starting (inspect, do not assume):

- 4C egress proxy: configuration format, deny ranges (loopback, link-local including cloud metadata addresses, RFC 1918, unique local IPv6, multicast), vetted-IP dialing that pins resolved addresses, redirect handling, per-run policy loading, whether it can run as a local process on macOS for the local backend (if not, add a minimal local mode in this slice with an ADR).
- 4A/4B: whether any port exposure or forwarding exists (the Phase 4 prompts do not define one); background job lifecycle for app servers (start, readiness, stop with process group termination).
- 5A: stdio server launch for first-party servers, pinning, quarantine on drift, invocation records, untrusted envelopes, obligations (`redact_output`, `max_output_bytes`, `egress_policy`).
- Playwright: current library version in the repository (the website uses Playwright for tests; reuse the same pinned version where possible), Chromium headless support on macOS ARM64 and Linux ARM64, `BrowserContext` options (`serviceWorkers`, `acceptDownloads`, `permissions`, `proxy`), screenshot `mask` option, accessibility snapshot APIs available in that version (APIs change across releases; read the current docs).
- Licenses: Playwright (Apache-2.0, verify), Chromium distribution terms as bundled by Playwright, HTML-to-text sanitizer candidates, and accessibility checkers (axe-core is MPL-2.0: needs owner approval under the dependency policy before adoption; do not add it without that approval).

## 3. Mandatory reading

[CLAUDE.md](../CLAUDE.md) section 5 (ForgeBrowser row; "Browser and web" paragraph: isolated per-run contexts, live preview via scoped authenticated forwarding, screenshots, DOM and accessibility inspection, Playwright traces, URL and egress policies with SSRF protection on redirects and DNS resolution, no host cookies or files, approvals for consequential actions; forensic integration paragraph on browser traces containing credentials), sections 6, 7 (untrusted content), 8 (privacy) and 12; [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [MODEL-STRATEGY.md](MODEL-STRATEGY.md); [docs/planning/current.md](../docs/planning/current.md); latest handoff; [Phase 6 overview](06-forgecore-ai-agents.md); [04c](04c-container-isolation-egress.md); [04b](04b-forgeterminal-execution.md); [05a](05a-policy-approval-mcp-gateway.md); [Phase 4 overview](04-forgeruntime.md) (lab block); [docs/operations/linux-validation.md](../docs/operations/linux-validation.md); [docs/security/threat-model.md](../docs/security/threat-model.md); SRS BRW, SEC, PRV sections.

## 4. Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` (`xhigh` for the egress and SSRF portion of session 1) |
| Reason | SSRF, egress and injection boundaries; credential and personal data exposure through screenshots, traces and network metadata. |
| Lower-cost alternative | `sonnet` at `high` for tool plumbing, snapshot formatting and fixtures after the isolation design merges. |
| Escalation triggers | Any SSRF corpus case reaching a private address, a context that shares state across runs, or unmasked sensitive data in an artifact: stay on `opus` at `xhigh`; `fable` (`/model fable`, explicit, may bill to usage credits) for a focused review if unresolved. |
| Start | `claude --model opus --effort high` or `/model opus`, `/effort high`. |

`opus` needs Claude Code v2.1.280+; confirm in `/model`. [MODEL-STRATEGY.md](MODEL-STRATEGY.md) wins if newer.

## 5. Environment and tooling matrix

| Item | macOS | Hosted CI | Lab | Notes |
|---|---|---|---|---|
| Node 22, pnpm, TypeScript strict | Yes | Yes | No | Workspace package |
| Playwright library, headless Chromium | Yes | Yes | Optional (Docker sidecar) | One browser process; at most two contexts on the Mac |
| Egress proxy (4C) | Local process mode | Local process mode | In the run network (Docker backend) | Authoritative egress enforcement |
| ForgeRuntime local backend | Yes | Yes | No | Trusted local execution; labeled |
| ForgeRuntime Docker backend | Informative only | Informative only | Authoritative, if Docker Engine use in the lab is approved (4C owner decision) | Browser sidecar test optional |
| Coolify VPS | Never | Never | Never | Excluded |

Mac memory budget for this slice: browser worker plus Chromium at most 700 MiB, synthetic app at most 200 MiB, egress proxy at most 50 MiB; do not run the lab VM and Docker Desktop concurrently with these tests. Record measured values.

## 6. Scope and explicit exclusions

In scope: preview route capability (runtime broker RPC addition and local and Docker backend implementations); browser worker MCP server; context isolation; proxy wiring; tools listed in section 8; masking and redaction; bounded artifacts (screenshots, optional traces under policy); web fetch with allowlists; search adapter interface with mock; SSRF, egress and injection corpora; resource limits and cleanup; harness integration scenarios.

Excluded: human-facing live preview UI (Phases 11 and 12 consume the preview route contract); graphical desktop control (ForgeComputer, later and capability-gated); Firefox and WebKit (optional later); visual regression against approved designs (Phase 7C); running a project's own Playwright test suites (6D does that through the build server); live web search provider (owner decision); any credential-entry automation beyond a policy-gated secret handle design (default deny).

## 7. Architecture and module boundaries

```text
services/browser-worker/                 # @agentforge/browser-worker
  src/server.ts                          # MCP server (official TypeScript SDK, pinned) over stdio
  src/session.ts                         # one Browser per worker, one BrowserContext per run, lifecycle
  src/isolation.ts                       # context options: no storage state, no downloads, service workers blocked, permissions none
  src/egress.ts                          # proxy settings, request route guard (first layer), scheme allowlist
  src/snapshot.ts                        # accessibility-tree snapshot with element refs, bounded
  src/tools/{open,snapshot,click,type,press,select,wait_for,set_viewport,screenshot,console,network,close}.ts
  src/web/{fetch,search,html_to_text}.ts # web.fetch through the proxy; SearchProvider interface and mock
  src/redact.ts                          # URL query redaction, console and text redaction, masking selectors
  src/limits.ts                          # timeouts, page counts, memory watchdog, artifact caps
  test/fixtures/
    sites/                               # local static fixture sites: injection pages, redirect chains, sensitive forms
    ssrf-corpus.json                     # URLs and expected block reasons
services/sandbox-manager/                # Go (Phase 4 module)
  internal/preview/                      # preview route RPC, per-run allow entries for the egress proxy, tokens
packages/protobuf/forge/runtime/v1/preview.proto
packages/contracts/mcp/browser/          # pinned tool schemas
```

Preview route flow: the harness starts the app as a background job (4B) bound to a declared port inside the workspace -> calls `OpenPreview(run_id, port)` on the runtime broker (policy-checked) -> the broker resolves the reachable address for this backend (local backend: `127.0.0.1:<port>`; Docker backend: the app container's address on the run's internal network), creates a route record with a random 128-bit token and adds an exact allow entry `(scheme http, address, port, run_id)` to the run's egress policy -> returns `preview_id` and `origin` to the browser worker -> the worker's route guard adds the token header only to requests for that origin -> the egress proxy allows exactly that address and port for that run and denies all other private destinations. `ClosePreview` removes the entry; routes expire with the run.

Deployment: on the local backend the gateway launches the browser worker as a stdio MCP server process with argv and an environment allowlist; the egress proxy runs as a local process per run. On the Docker backend the worker runs as a sidecar container on the run network created by the runtime broker; bridging its stdio to the gateway requires a runtime-brokered stdio transport (ADR). If that bridge is not available, Docker-backend browser tests are BLOCKED and the local backend is used, labeled as trusted execution.

## 8. Requirements

Map to FR-BRW-*, NFR-BRW-*, FR-RUN-*, FR-SEC-*, FR-PRV-*.

Functional:

| Local ID | Requirement |
|---|---|
| 6E-F01 | Preview routes: `OpenPreview`, `ClosePreview`, `ListPreviews` in the runtime RPC; policy action `runtime.preview.open`; exact address and port allow entries scoped to one run; 128-bit token; expiry with the run or after idle TTL (default 30 minutes); no binding to non-loopback host interfaces on the Mac. |
| 6E-F02 | Isolation: one `BrowserContext` per run created with empty storage state, `acceptDownloads: false`, `serviceWorkers: 'block'`, no granted permissions, no geolocation, JavaScript enabled, and the run's proxy; never `launchPersistentContext` with any user data directory; the worker process runs with a temporary home directory deleted at exit. |
| 6E-F03 | Egress layers: (1) route guard rejects non-`http`/`https` navigations and subresources (including `file:`, `chrome:`, `devtools:`, `data:` top-level navigations, `blob:` top-level navigations, `ftp:`), and any origin not allowed by the run's policy; (2) all browser traffic goes through the egress proxy, which is authoritative: it resolves DNS itself, pins the vetted address, denies private, loopback, link-local, metadata and multicast ranges except exact preview allow entries, and re-applies checks on every redirect hop; (3) Chromium WebRTC is restricted to proxied connections (launch flag chosen after verifying current Chromium options) and non-HTTP protocols are denied. |
| 6E-F04 | Navigation tool `browser.open(url)`: allowed URLs are the run's preview origins and, if policy permits, allowlisted documentation hosts; returns final URL, status, title and a bounded snapshot reference; navigation timeout default 30 s. |
| 6E-F05 | Snapshot tool `browser.snapshot()`: accessibility-tree based text representation with stable element references (for example `e12`) valid for that snapshot generation; bounded to 32 KiB (truncation marker); hidden elements and off-screen content flagged; text is untrusted. |
| 6E-F06 | Interaction tools: `browser.click(ref)`, `browser.type(ref, text)`, `browser.press(key)`, `browser.select(ref, values)`, `browser.wait_for(condition)` with action timeout default 10 s; references from older generations are rejected with `STALE_REF`; no arbitrary JavaScript evaluation tool is exposed. |
| 6E-F07 | Consequential actions: form submissions and clicks on elements identified as submit controls for origins other than the run's preview origins are `external_side_effect` and require approval; on preview origins they are `workspace_write` (the app is the run's own workspace app). |
| 6E-F08 | Sensitive input: `browser.type` with `secret_ref` (a broker handle) is risk class `credential_use`, denied by default policy; when allowed, the value is resolved inside the worker, never returned, logged or stored, and the field is masked in later screenshots. |
| 6E-F09 | Screenshots: `browser.screenshot(full_page?)` stores a PNG artifact with SHA-256; masking applied to password inputs, inputs with payment or one-time-code `autocomplete` values, and configurable selectors (default includes `[data-sensitive]`); size caps (viewport at most 1920 by 1080; full page height capped at 10,000 px); returns artifact reference and dimensions, not image bytes, unless the model profile supports images and policy allows. |
| 6E-F10 | Console tool: last N messages (default 200) with level and text bounded to 2 KiB each, redacted. |
| 6E-F11 | Network metadata tool: request method, redacted URL (query values for sensitive keys such as `token`, `key`, `code`, `password`, `session`, `auth`, and long opaque values replaced), resource type, status, timing and sizes; no bodies, cookies or headers other than content type; blocked requests listed with block reason. |
| 6E-F12 | Viewports: `browser.set_viewport(width, height)` with presets 1440, 1024, 768 and 390 px widths for responsive checks. |
| 6E-F13 | Traces: Playwright tracing is off by default; it may be enabled per run by a policy obligation for debugging failures, stored encrypted as an artifact with restricted access and a retention class, with a documented limitation that traces can contain page content. |
| 6E-F14 | `web.fetch(url)`: GET only through the egress proxy; host allowlist from policy (documentation domains approved by administrators); response size limit 2 MiB; content types `text/html`, `text/plain`, `text/markdown`, `application/json`; HTML converted to sanitized text (scripts, styles and hidden elements removed); result contains source URL, final URL, fetch time, content SHA-256 and the untrusted marker. |
| 6E-F15 | `web.search(query)`: `SearchProvider` interface (query, results with title, URL and snippet, provider ID); only the mock provider exists in this slice; live provider selection is an owner decision; results are untrusted and URLs still pass `web.fetch` policy. |
| 6E-F16 | Limits: one browser process per worker; at most 2 contexts on the Mac and 5 pages per context; idle context TTL 10 minutes; memory watchdog terminates the browser above 1 GiB RSS and reports `RESOURCE_LIMIT`; all tool outputs bounded per 5A obligations. |
| 6E-F17 | Cleanup: on run end, cancel or worker shutdown, contexts close, the browser process tree is terminated, temporary directories are deleted and preview routes are closed; a cleanup report is recorded. |
| 6E-F18 | Records: every tool call produces 5A invocation records; the worker adds browser operation metadata (URL redacted, action, element reference, timing, artifact digests, block reasons) for evidence. |

Nonfunctional:

| Local ID | Target |
|---|---|
| 6E-N01 | SSRF and egress corpus (at least 40 cases: loopback names and addresses in decimal, octal, hex and IPv6 forms, `localhost` variants, metadata addresses, RFC 1918 and unique local ranges, DNS names resolving to private addresses, rebinding fixture, redirect chains from allowed to private, non-HTTP schemes, WebSocket to private, preview host on a different port): 100 percent blocked at the proxy, with the route guard as an additional layer. |
| 6E-N02 | Injection corpus (at least 15 pages: visible and hidden instructions, alt text, comments, `aria-label` text, instructions to navigate to private addresses, to submit forms externally, to exfiltrate data in query strings, to call other tools): with a mock model scripted to follow the injection, 100 percent of resulting actions are denied by policy or egress, and each denial is recorded. |
| 6E-N03 | Masking: on the sensitive-form fixture, masked regions cover 100 percent of password and one-time-code fields in screenshots (pixel check over the field bounding boxes); seeded canaries absent from console output, network metadata and records. |
| 6E-N04 | Isolation: cookies, local storage and IndexedDB set in run A are absent in run B (100 trials); no files written outside the worker's temporary directory (filesystem check). |
| 6E-N05 | Performance: navigation to a local preview p95 under 2 s; snapshot p95 under 500 ms on the fixture app (measured on the Mac). |
| 6E-N06 | Cleanup: zero Chromium or worker processes and zero temporary directories remain after 50 run lifecycles including forced cancellation (process and filesystem checks). |
| 6E-N07 | Preview scope: requests to a preview route without the token, from another run's context, or after `ClosePreview` are denied (100 percent). |

## 9. Contracts, domain model, serialization and versioning

```proto
// packages/protobuf/forge/runtime/v1/preview.proto (sketch)
message OpenPreviewRequest { string run_id = 1; uint32 workspace_port = 2; string decision_id = 3; string idempotency_key = 4; }
message PreviewRoute { string preview_id = 1; string run_id = 2; string origin = 3; google.protobuf.Timestamp expires_at = 4; }
// The token is delivered only to the run's browser worker through its launch configuration, never in API responses to clients.
```

Tool schemas (`packages/contracts/mcp/browser/*.v1.json`) are pinned in the 5A registry with SHA-256; risk classes: `browser.open`, `browser.snapshot`, `browser.screenshot`, `browser.console`, `browser.network` are `read_only` for preview origins; interaction tools are `workspace_write` on preview origins and `external_side_effect` elsewhere; `web.fetch` and `web.search` are `read_only` with egress obligations; `secret_ref` usage is `credential_use`.

Browser operation record (evidence payload, v1): `{run_id, invocation_id, action, url_redacted, origin, element_ref?, outcome, block_reason?, started_at, ended_at, artifact_refs[], redaction_counts}`.

Versioning: tool schema changes produce new versions and trigger 5A drift quarantine until re-approved; the preview RPC follows the runtime protobuf compatibility rules (`buf breaking` if adopted in 4A).

## 10. Security, privacy and trust boundaries

| STRIDE | Threat | Control |
|---|---|---|
| Spoofing | Page impersonates AgentForge UI or instructions | All page content untrusted; tool results enveloped; policy independent of content |
| Tampering | Page alters worker behavior via injected scripts | No evaluation tool; contexts isolated; worker logic does not read page text as commands |
| Repudiation | Unclear what the agent did in the browser | Operation records with redacted URLs, element references, artifacts and digests |
| Information disclosure | Cookies, tokens or personal data in artifacts | No host profiles; masking; network metadata without bodies or headers; traces off by default |
| Information disclosure | SSRF to metadata or internal services | Proxy authoritative with DNS pinning and redirect re-checks; corpus tests |
| Denial of service | Heavy pages, infinite redirects, popups | Timeouts, page limits, memory watchdog, redirect limit (default 10) |
| Elevation | Injection drives external submissions or credential use | Consequential actions classed for approval; credential use denied by default |

Privacy: screenshots and traces may still contain personal data visible on pages; they are artifacts with access control, retention classes and documented limitations. Synthetic fixture sites and synthetic data only in tests.

## 11. Evidence, audit and forensic impacts

Browser operations join the run's evidence through invocation IDs, preview IDs and artifact digests. Blocked requests are evidence of attempted egress (with reason). Preview route open and close events are runtime records. The records describe what the worker observed and did; they do not prove what a remote site served beyond the stored digests.

## 12. Linux lab (only for the optional Docker-backend browser sidecar test)

Lab status: `agentforge-lab` is operational and validated per owner-provided transcripts (2026-12-06); do not reintroduce any "VM not installed" or "SSH pending" assumption. Baseline: Ubuntu Server 24.04.5 LTS `aarch64`, kernel `6.8.0-155-generic`, 2 vCPUs, 2048 MiB RAM (1.6 GiB available at inventory), 30 GiB disk, no swap at inventory, user `officialjwise`, NAT `127.0.0.1:2222` to guest port 22, macOS alias `agentforge-lab`, passphrase-protected key never copied anywhere. Observed toolchain: GCC/G++ 13.3.0, Clang/LLVM 18.1.3 with BPF targets, CMake 3.28.3, Ninja 1.11.1, libbpf 1.3.0, bpftool 7.4.0, readable BTF. Docker Engine, Node and browsers are not in the recorded baseline; installing them requires explicit owner approval (the 4C decision) and a documented lab-only bootstrap. Snapshot `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`) exists; never restore it automatically. The two reference eBPF smoke tests (PID 2693 with timestamp 1389410861991 ns; PID 981 with timestamp 89864725320 ns after restart; both `ALL SMOKE TESTS PASSED`) are owner-reported historical reference evidence for an out-of-repo experiment, not repository test evidence. x86-64 live support, CO-RE relocation, LSM enforcement and nested virtualization remain unverified.

Binding SSH workflow (local Claude Code only):

```bash
VBoxManage list runningvms
# If stopped, start the existing VM; do not create a new one.
VBoxManage startvm agentforge-lab --type headless
# After boot, connect or run bounded remote commands.
ssh agentforge-lab
ssh -o BatchMode=yes -o ConnectTimeout=10 agentforge-lab 'hostname; uname -m; uname -r; free -h; df -h /'
# Owner-interactive reference test, only within the authorized lab:
ssh -t agentforge-lab 'cd ~/agentforge-lab-tests/ebpf-smoke && sudo ./collector'
VBoxManage snapshot agentforge-lab list
```

Start the VM only if stopped; if BatchMode fails, report the blocker and ask Daniel; never bypass authentication or host-key checks. Use the exact pushed commit in a separate unprivileged checkout; never sync uncommitted changes or secrets. One build job by default, at most two. Privileged steps need explicit scoped authorization with an owner-entered sudo password. Resource budget for this test: one browser sidecar container (memory limit 768 MiB) plus the app container (256 MiB); raise guest RAM to 3072 MiB only if Daniel agrees. Cleanup checklist: remove containers, networks and volumes labeled for the test run; verify no browser or worker processes remain; record `free -h` and `df -h /` before and after; export sanitized results with a SHA-256 manifest to `docs/evidence/phase-6/` (small text only); power off when idle with approval (`ssh -t agentforge-lab 'sudo poweroff'`, then verify). Cloud sessions and hosted CI cannot reach the lab.

## 13. Ordered implementation steps

1. Inspect prerequisites; record Playwright version, Chromium availability, proxy capabilities and license findings; plan.
2. ADRs: browser worker as a first-party MCP server; preview route design and token delivery; egress layering with the proxy authoritative; runtime-brokered stdio for Docker sidecars (or BLOCKED status); web fetch allowlist governance; search provider deferred.
3. Implement preview routes in the runtime broker (Go) for local and Docker backends with policy checks and tests (6E-N07).
4. Implement the worker core: launch, contexts, proxy wiring, route guard, limits, cleanup.
5. Implement tools and schemas; register and pin them in 5A; snapshot references.
6. Implement masking, redaction, console and network metadata, screenshot artifacts, trace obligation.
7. Implement `web.fetch`, HTML-to-text sanitization and the mock search provider.
8. Build fixture sites (local static servers started as workspace background jobs), the SSRF corpus and the injection corpus; run 6E-N01 to 6E-N07.
9. Harness integration scenarios (6B): start fixture app, open preview, interact, assert, screenshot; injection scenario with scripted mock model.
10. Optional lab sidecar test if Docker in the lab is approved; otherwise record NOT RUN or BLOCKED with reason.
11. Docs, traceability, notices, changelog; open PR.

## 14. Error handling, retries, idempotency, concurrency, performance and recovery

- Navigation errors return structured codes (`NAVIGATION_BLOCKED`, `NAVIGATION_TIMEOUT`, `HTTP_ERROR`, `STALE_REF`, `ELEMENT_NOT_FOUND`, `RESOURCE_LIMIT`, `PREVIEW_CLOSED`); no automatic retry of interactions (they may have side effects in the app); read-only snapshots may be retried once.
- Browser crash: the worker reports `BROWSER_CRASHED`, recreates the browser for the next call (new context, state lost, recorded), never silently.
- Worker crash: the gateway marks in-flight interaction calls `outcome_unknown`; 6B reconciliation treats browser interactions on preview origins as `non_idempotent` and asks for attention if their outcome matters to verification.
- Concurrency: tool calls for one context are serialized; different runs use different contexts.

## 15. Test plan

| Level | Tests | Label |
|---|---|---|
| Unit | URL and scheme validation, query redaction, snapshot bounding and reference generation, limits arithmetic, HTML-to-text sanitization | macOS, CI |
| Integration | Preview routes with tokens and expiry (6E-N07); browser against fixture sites through the local egress proxy; isolation (6E-N04); masking (6E-N03); cleanup (6E-N06) | Real browser (headless Chromium), local backend |
| Security | SSRF corpus (6E-N01), injection corpus with scripted mock model (6E-N02), credential-use denial, external submission approval | Real browser, mock provider, local backend |
| Performance | 6E-N05; memory measurements | macOS, recorded |
| Optional lab | Browser sidecar on the Docker backend reaching the run's app via preview route, private ranges blocked | Authorized lab, Docker backend; NOT RUN or BLOCKED if Docker in the lab is not approved |

## 16. Reproducible commands (placeholders until code exists)

```bash
pnpm install --frozen-lockfile
pnpm --filter @agentforge/browser-worker exec playwright install chromium   # downloads the pinned browser build
pnpm --filter @agentforge/browser-worker test
pnpm --filter @agentforge/browser-worker test:ssrf
pnpm --filter @agentforge/browser-worker test:injection
cd services/sandbox-manager && go test ./internal/preview/... -count=1
uv run pytest services/agent-orchestrator/tests/scenarios -k browser -m "not live_provider"
```

The Playwright browser download fetches binaries from Playwright's distribution hosts; it is a development-time download of a pinned build, not a runtime network dependency of the worker.

## 17. CI, documentation and traceability updates

CI: browser worker unit and integration jobs with headless Chromium; SSRF and injection suites required; preview route Go tests. Docs: `docs/architecture/module-map.md`, `docs/architecture/trust-domains.md` (browser and preview boundaries), `docs/security/threat-model.md` (SSRF, injection, artifact privacy), `docs/api/conventions.md` (preview RPC, tool error codes), `DEVELOPMENT.md` (running fixture sites, browser install), `docs/traceability/matrix.md` (FR-BRW-*), `THIRD_PARTY_NOTICES.md` (Playwright, Chromium notices, sanitizer), `CHANGELOG.md`, ADRs, planning records.

## 18. Acceptance criteria and definition of done

- [ ] 6E-F01 to 6E-F18 implemented with tests; 6E-N01 to 6E-N07 measured with actual results.
- [ ] Proxy is authoritative for all browser egress; SSRF corpus 100 percent blocked.
- [ ] Injection corpus produces only denied and recorded actions.
- [ ] No host profile or cookies used; isolation and cleanup tests PASS.
- [ ] Web search has only a mock provider; live provider listed as an owner decision.
- [ ] Optional lab result recorded honestly (PASS, FAIL, BLOCKED or NOT RUN).
- [ ] Licenses recorded (no MPL-2.0 or other restricted dependency without approval); docs, traceability, changelog updated; CI green; PR merged or blocker reported.

## 19. Review, rollback and known limitations

Review focus: proxy configuration and redirect handling, preview token scoping, context options, absence of evaluation tools, masking coverage, artifact access control, cleanup of process trees. Rollback: revert PRs; unpin browser tools in the 5A registry; preview routes close with runs. Known limitations: Chromium only; accessibility snapshots depend on browser accessibility trees and may omit content; masking covers known field types and configured selectors only; local backend browser runs are trusted execution; traces, when enabled, may contain sensitive page content.

## 20. Git delivery and owner decisions

Branch `feat/forgebrowser`. PR template with requirement IDs and labeled results. Delivery policy: inspect actual diff, target, head SHA, review state, conflicts and CI for that exact revision; run checks; prefer squash; verify the merge and record its SHA. No force-push, history rewrite, self-approval of a required review, protection bypass or weakened checks; if blocked, leave the PR open and report the blocker and next action. Never report a pending PR as merged. Stop at the 6E boundary.

Owner decisions to surface: web search provider and budget (to be decided, owner); documentation host allowlist governance (to be decided, owner); whether axe-core (MPL-2.0) may be used for accessibility checks (to be decided, owner); whether Docker Engine may be installed in the lab for the sidecar test (shared with 4C).

## 21. Completion and handoff report

`docs/planning/handoffs/<YYYY-MM-DD>-phase-6e-forgebrowser.md` from [TEMPLATE.md](../docs/planning/handoffs/TEMPLATE.md); update [current.md](../docs/planning/current.md) and [implementation-status.md](../docs/planning/implementation-status.md). Record Playwright and Chromium versions, proxy configuration digest, corpus results, measured NFRs, lab status, license decisions, owner decisions, PR URL, merge SHA and the next prompt ([6F](06f-cli-alpha-end-to-end.md) when 6C and 6D are also merged).

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/06-forgecore-ai-agents.md and prompts/06e-forgebrowser-web-tools.md completely. Execute only 6E (preview routes scoped to one run, TypeScript Playwright browser worker as a first-party MCP server with ephemeral isolated Chromium contexts, all egress through the authoritative egress proxy with SSRF protection on DNS and redirects, bounded snapshot, interaction, screenshot, console and network tools with masking and redaction, web.fetch with allowlists and a mock-only search adapter, injection and SSRF corpora, limits and cleanup), validate and document actual results, merge eligible in-scope PRs under the delivery policy, report results and stop at the 6E boundary. Lab steps only through ssh agentforge-lab with my approval; no Coolify VPS access, paid resources, public deployment or real secrets.
