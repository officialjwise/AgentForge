# 7C: Safe design previews, wireframes and responsive validation

> **Boundaries for this session:** no access of any kind to the existing Hostinger KVM 4 / Coolify production VPS; no paid resources; no public deployment and no externally reachable preview (local loopback only); no real secrets in chat, code, fixtures, logs or Git; no fabricated test results, accessibility scores, screenshots, metrics, CI results, merges or completion claims. Preview content is untrusted code; generated HTML is never executed in a privileged editor, webview or the control-plane origin.

## 1. Header

| Field | Value |
|---|---|
| ID | 7C |
| Title | Safe previews, wireframes, responsive validation |
| Status | **Planned** |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06 |
| Parent phase | 7, read [07-software-engineering-lifecycle.md](07-software-engineering-lifecycle.md) first |
| Prerequisites | 7A merged (artifacts, render pipeline, approval binding); 6E ForgeBrowser (isolated contexts, egress policy, screenshots, Playwright traces); 4B/4C runtime forwarding primitives for app previews; 3B identity; 0A design tokens in `packages/ui` |
| Estimated sessions | 2 (session 1: preview gateway, capability model, CSP profiles, wireframe renderer, isolation tests; session 2: validation jobs, accessibility, visual comparison, embed shell, docs) |
| Environment class | Local macOS; Linux compile-only CI. No lab needed |
| Requirement areas | FR-ART-\* (previews), FR-BRW-\*, FR-LIF-\* (UI/UX gate), NFR-ART-\*, SEC-\*, PRV-\* |

## 2. Objective and outcome

Make the UI/UX stage real and safe. When 7C is done:

- Low-fidelity wireframes are structured specifications rendered by trusted AgentForge code (no model-written HTML), accessible, responsive and themed with the shared tokens.
- High-fidelity interactive previews (untrusted HTML, CSS and JavaScript bundles) and rendered artifacts (Markdown, diagrams, OpenAPI) are served only from a **sandboxed preview origin** that is a different site from the control plane, with restrictive CSP and headers, short-lived capability URLs and **no control-plane credentials** anywhere in the preview path.
- Untrusted HTML is never executed in a privileged editor or webview: a reference embed shell defines how Forge Web, the extension and Forge IDE embed previews later (Phases 11 and 12).
- Responsive Playwright validation (about 1440, 1024, 768 and 390 px), keyboard, reduced-motion, light and dark checks, console and network checks, and automated accessibility checks (targeting WCAG 2.2 AA, with manual gaps documented) run against previews and produce artifacts bound to the exact revision digest.
- Optional visual comparison of approved designs against rendered pages produces an advisory report.
- A preview, a validation report or a visual match is never an approval; the UI/UX gate still needs explicit human approval of the revision.

## 3. Dependency graph and repository prerequisites

```mermaid
flowchart LR
  A["7A artifacts and render pipeline"] --> C["7C previews and validation"]
  BR["6E ForgeBrowser"] --> C
  RT["4B/4C runtime forwarding"] --> C
  TK["0A design tokens (packages/ui)"] --> C
  C --> D["7D idea to application"]
  C --> W["11A Forge Web preview panels"]
  C --> X["11B extension and 12B IDE previews"]
```

Verify before writing code:

1. 7A merged: render jobs, sanitized outputs, media types `wireframe+json` and `preview-bundle+json` reserved, approval and gate evaluator available.
2. ForgeBrowser job API, per-job isolated contexts, egress allowlist enforcement (including redirects and DNS checks), screenshot and trace capture, and how artifacts are uploaded.
3. Whether the runtime (4B/4C) exposes an authenticated, workspace-scoped port forwarder; if not, record app previews as **Blocked** for 7D and implement static and interactive profiles only.
4. `packages/ui` token exports (CSS custom properties and typed TS) and the 0A Playwright configuration and viewport conventions.
5. Which accessibility tooling the 0A website already uses (reuse the same pinned packages where reasonable).

## 4. Mandatory reading

[CLAUDE.md](../CLAUDE.md) completely (section 2 artifact and preview rules, section 5 "Browser and web" and "Forensic integration", section 8 privacy); [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md); [docs/planning/current.md](../docs/planning/current.md); the latest handoff; [07-software-engineering-lifecycle.md](07-software-engineering-lifecycle.md); [07a-forgeartifacts.md](07a-forgeartifacts.md); [06e-forgebrowser-web-tools.md](06e-forgebrowser-web-tools.md); [docs/security/threat-model.md](../docs/security/threat-model.md); [docs/architecture/trust-domains.md](../docs/architecture/trust-domains.md); [docs/design/accessibility-plan.md](../docs/design/accessibility-plan.md) and [docs/design/component-inventory.md](../docs/design/component-inventory.md) (0A conventions); [ADR-0005](../docs/adr/ADR-0005-shared-design-tokens.md).

## 5. Recommended Claude Code model and effort

| Item | Recommendation |
|---|---|
| Model | `opus` |
| Effort | `high` |
| Reason | Origin isolation, CSP, capability URLs and webview embedding rules are security-critical; mistakes are silent |
| Lower-cost alternative | `sonnet` at `high` for session 2 (validation suites, reports, docs) after the gateway is merged |
| Escalation triggers | Any successful isolation-escape test, or uncertainty about browser cookie, storage or sandbox semantics: `opus` at `xhigh` and record the analysis in the ADR |
| Start | `claude --model opus --effort high`, or `/model opus` then `/effort high`; confirm with `/effort status` |

`opus` requires Claude Code v2.1.280+; `sonnet` v2.1.284+. Confirm availability in your own `/model` picker; plan entitlements are not assumed. See [MODEL-STRATEGY.md](MODEL-STRATEGY.md).

## 6. Environment and tooling matrix

| Step | Environment | Tooling (verify versions, pin, no `latest`) |
|---|---|---|
| Preview gateway, control plane previews module, wireframe renderer, embed shell | Local macOS | Node.js LTS, pnpm, TypeScript strict |
| Validation jobs | Local macOS through ForgeBrowser | Playwright Chromium pinned by the project; accessibility engine (for example axe-core through its Playwright integration; verify license, which is MPL-2.0 for axe-core at the time of writing, and record it); image diff library (for example pixelmatch; verify license) |
| App preview forwarding | Local macOS with the 4C Docker backend | Only if 4B/4C forwarding exists |
| CI | Linux compile-only hosted runners with headless Chromium if the CI image supports it; otherwise mark browser suites NOT RUN in CI and run locally | No secrets |
| Coolify VPS | Never | Excluded |

Memory on the 8 GiB Mac: run one browser context at a time for validation; do not run the full 7D stack while developing 7C.

## 7. Scope and explicit exclusions

In scope: preview gateway (new deployable justified by origin isolation, ADR required); preview sessions and capability URLs; preview store; CSP and header profiles `static`, `interactive`, `app`; publication of 7A render outputs and preview bundles; wireframe specification schema and trusted renderer; hi-fi bundle validator; reference embed shell; validation job (responsive, keyboard, reduced motion, color schemes, console, network, accessibility); optional visual comparison; result artifacts bound to revision digests; isolation test suite; CLI commands.

Excluded: Forge Web, extension and IDE preview panels (11A, 11B, 12B use the contracts and embed shell from here); generated application code and lifecycle orchestration (7D); production preview domain, TLS and CDN (owner decision, Phase 9 or later); graphical ForgeComputer (12B); collaborative design editing.

## 8. Architecture and module boundaries

```mermaid
flowchart TD
  USER["Authorized viewer (Forge Web / CLI / extension)"] --> CP["Control plane: previews module"]
  CP -->|"policy check, create session"| PS[("preview_sessions")]
  CP -->|"publish sanitized output or bundle"| STORE["Preview store (per-preview prefix, TTL)"]
  CP -->|"capability URL"| USER
  USER -->|"sandboxed iframe, capability URL"| GW["Preview gateway (separate site)"]
  GW -->|"read only"| STORE
  GW -->|"app profile: scoped forwarding token"| FWD["Runtime port forwarder (4B/4C)"]
  FWD --> APP["Generated app in isolated workspace"]
  BR["ForgeBrowser validation job"] -->|"egress allowlist: preview origin only"| GW
  BR --> ART["7A artifacts: screenshots, a11y, traces, reports"]
```

- **Control plane previews module** (in the control plane, expected `services/api-gateway/src/modules/previews/`): authorizes, creates preview sessions, publishes content into the preview store, issues and revokes capability URLs, records evidence. It never proxies preview content.
- **Preview gateway** (`services/preview-gateway/`, TypeScript, minimal HTTP server with no framework features it does not need): serves only from the preview store or a scoped forwarder; holds only a verification public key, a read-only preview store credential and, for app previews, per-preview forwarding tokens. It has no database access, no control-plane session handling and no cookies of its own.
- **Origins:** development uses `http://localhost:<cp-port>` for the control plane and `http://127.0.0.1:<port>` for previews, with a unique port per active preview from a bounded pool (for example 20 ports), giving per-preview storage isolation; cookies are not port-isolated, so the gateway never sets cookies and documents that limitation. Production uses a unique subdomain per preview under a dedicated registrable preview domain that is a different site from every control-plane and website domain; the domain is to be decided (owner) and is not invented here.
- **Wireframe renderer** (`packages/wireframe-render/`): pure function from validated wireframe JSON to static HTML and CSS using `packages/ui` tokens.
- **Embed shell** (`packages/preview-embed/`): minimal trusted page used by later surfaces; contains only a sandboxed iframe and a schema-validated, origin-checked message allowlist (`loaded`, `resize`); never relays preview messages to privileged APIs.
- **Validation job** (job type in the ForgeBrowser worker, expected `services/browser-worker/`).

## 9. Functional and nonfunctional requirements

| Key | Area | Requirement |
|---|---|---|
| 7C-F01 | FR-ART | Preview sessions for a subject (`artifact_revision` or `app_run`), profile, viewer, TTL (default 15 minutes, maximum 60), revocable |
| 7C-F02 | SEC | Capability URL `<preview-origin>/p/<capability>/...` with at least 256 bits of randomness, stored only as a hash, bound to one preview, one subject digest and expiry; tokens never in query strings; `Referrer-Policy: no-referrer` |
| 7C-F03 | SEC | Header profiles exactly as in section 10, applied by the gateway to every response, including errors |
| 7C-F04 | FR-ART | Publication copies only sanitized 7A render output or a validated bundle into the preview store; revocation and expiry delete the preview prefix |
| 7C-F05 | FR-ART | Wireframe specification schema with an allowlisted component vocabulary, required states (`default`, `empty`, `loading`, `error`) and breakpoints; trusted renderer outputs semantic, accessible HTML |
| 7C-F06 | FR-ART | Hi-fi bundle validator: allowed file types, size limits from 7A, safe relative paths, no inline scripts or event-handler attributes (scripts must be files), external URLs flagged |
| 7C-F07 | FR-BRW | Validation job across viewports 1440×900, 1024×768, 768×1024, 390×844, with light and dark schemes where tokens support both, and reduced motion |
| 7C-F08 | FR-BRW | Checks: horizontal overflow, console errors, uncaught page errors, blocked or failed network requests, keyboard reachability and focus visibility, accessible names, automated accessibility rules tagged for WCAG 2.0, 2.1 and 2.2 A and AA |
| 7C-F09 | FR-ART | Validation outputs stored as 7A artifacts (`screenshot`, `a11y_report`, `browser_trace`, validation report) bound to the subject revision digest, bundle manifest hash and validator version |
| 7C-F10 | FR-ART | Optional visual comparison of an approved design against a rendered page, advisory only |
| 7C-F11 | FR-LIF | UI/UX gate definition can require a passing validation report for the same revision digest, in addition to human approval |
| 7C-F12 | SEC | Embed shell contract for Forge Web, extension and IDE: sandboxed iframe only, no privileged bridge |
| 7C-F13 | FR-CLI | `forge preview open <artifact> [--revision n]`, `forge preview validate <preview-id>`, `forge preview revoke <preview-id>` |

| Key | Area | Nonfunctional requirement (verifiable) |
|---|---|---|
| 7C-N01 | SEC | Isolation suite (section 15, at least 25 escape attempts) passes 100% in Chromium; Firefox and WebKit results reported separately if run |
| 7C-N02 | SEC | Zero control-plane cookies, tokens or credentials observable from preview content in any profile (test reads `document.cookie`, storage and attempts credentialed requests) |
| 7C-N03 | NFR-ART | Revoked or expired preview returns 404 within 5 s of revocation |
| 7C-N04 | NFR-ART | Publication of a 5 MiB bundle p95 at most 2 s locally (measure and record) |
| 7C-N05 | NFR-BRW | Full validation (4 viewports × 4 states × 2 schemes) completes within 5 minutes locally with one browser context (measure and record) |
| 7C-N06 | NFR-BRW | Validation results are deterministic for the same inputs: animations disabled, bundled fonts, fixed data; repeated runs produce identical pass or fail outcomes |
| 7C-N07 | PRV | Screenshots and traces of previews contain only synthetic or project data; traces are redacted with the 6E redaction rules before storage |

## 10. Contracts, domain models and versioning

```ts
type PreviewProfile = "static" | "interactive" | "app";
interface PreviewSession {
  previewId: string; tenantId: string; projectId: string;
  subject: { kind: "artifact_revision"; artifactId: string; revisionId: string; revisionDigest: string }
         | { kind: "app_run"; runId: string; workspaceId: string; commitSha: string; port: number };
  profile: PreviewProfile;
  origin: string;                 // assigned preview origin
  capabilityHash: string;         // SHA-256 of capability, never the capability itself
  viewer: { principalId: string };
  createdAt: string; expiresAt: string; revokedAt?: string;
  bundleManifestSha256?: string;
}
```

Header profiles (the ADR records the reasoning; verify directive support in current browser documentation and adjust only to stricter values):

| Profile | Used for | Content-Security-Policy |
|---|---|---|
| `static` | Rendered Markdown, sanitized diagrams, static OpenAPI, wireframes | `default-src 'none'; img-src 'self' data:; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors <control-plane origins>; sandbox` |
| `interactive` | Hi-fi preview bundles (untrusted scripts as files) | `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors <control-plane origins>; sandbox allow-scripts allow-same-origin` |
| `app` | Generated application through scoped forwarding (7D) | Baseline enforced by the gateway: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors <control-plane origins>`; app-provided CSP may only be stricter |

All profiles also send `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: no-store` and a `Permissions-Policy` denying camera, microphone, geolocation, payment, USB, serial, Bluetooth, display capture and clipboard read. `allow-same-origin` in the `interactive` and `app` profiles is acceptable only because each preview has its own origin that is a different site from the control plane and holds nothing of value; this is the core claim the isolation suite verifies. The gateway strips `Domain` attributes from app cookies and drops `Set-Cookie` entirely in `static` and `interactive`.

Embedding contract: `<iframe src="<capability URL>" sandbox="allow-scripts" referrerpolicy="no-referrer" allow="">` for `interactive`; `sandbox` with no tokens for `static`; `app` adds `allow-same-origin allow-forms` only. Never `allow-top-navigation`, `allow-popups`, `allow-modals` or `allow-downloads`.

Wireframe specification (`application/vnd.agentforge.wireframe+json`, JSON Schema in `packages/contracts/schemas/previews/`):

```json
{
  "schemaVersion": 1,
  "screens": [{
    "id": "inventory-list",
    "title": "Inventory",
    "breakpoints": ["mobile", "tablet", "desktop"],
    "states": ["default", "empty", "loading", "error"],
    "layout": {"type": "stack", "children": [
      {"component": "header", "props": {"title": "Inventory"}},
      {"component": "search", "props": {"label": "Search items"}},
      {"component": "table", "props": {"columns": ["SKU", "Name", "Quantity"], "sampleRows": 5}},
      {"component": "pagination", "props": {}}
    ]}
  }],
  "flows": [{"from": "inventory-list", "to": "item-detail", "trigger": "Select row"}],
  "requirementLinks": ["FR-003"]
}
```

The component vocabulary (about 30 components such as header, nav, sidebar, heading, text, button, link, input, select, checkbox, form, table, list, card, tabs, modal, toast, empty-state, loading-skeleton, error-banner, image-placeholder, chart-placeholder, pagination, search, breadcrumb, footer) is versioned; unknown components fail validation. Props are typed strings, numbers or enums, never markup.

Validation report: `{schemaVersion, subject: {revisionDigest, bundleManifestSha256}, validator: {name, version, browser, browserVersion}, viewports[], results: [{viewport, state, scheme, overflowPx, consoleErrors[], pageErrors[], blockedRequests[], keyboard: {focusables, unreachable[], invisibleFocus[]}, axe: {violations: [{id, impact, count}]}, screenshotArtifactId}], manualChecksRequired[], verdict: "pass" | "fail"}`. Default pass rule: no overflow above 1 px, no console or page errors, no non-preview-origin requests, no unreachable focusables, zero `critical` or `serious` automated accessibility violations; tenant policy may tighten.

## 11. Security, privacy and trust boundaries

| STRIDE | Threat | Mitigation | Test |
|---|---|---|---|
| Spoofing | Capability guessed or replayed for another preview | 256-bit capability, hashed, bound to preview ID and origin, TTL | Wrong-preview and expired capability return 404 |
| Tampering | Bundle path traversal overwrites other preview files | Normalized relative paths, reject `..`, absolute paths, symlinks, case collisions | Traversal fixtures |
| Repudiation | Who viewed or published a preview | Evidence and audit records for publish, view-session creation, revoke | Evidence present |
| Information disclosure | Preview script reads control-plane cookies or tokens | Different site, no credentials on gateway, no cookies, `no-referrer` | Cookie and storage probes |
| Information disclosure | Preview exfiltrates data to external hosts | `connect-src 'self'`, `form-action`, sandbox without popups or top navigation, ForgeBrowser egress allowlist during validation; residual: self-navigation and DNS prefetch hints, documented | External fetch, WebSocket, form, image beacon attempts |
| Denial of service | Infinite loops, huge DOM, memory bombs in hi-fi bundles | Validation job timeouts (page 30 s, job 5 minutes), per-context memory limits where supported, bundle size limits | Pathological fixtures |
| Elevation of privilege | Preview in a privileged webview calls editor or extension APIs | Embed shell with no bridge, allowlisted messages with origin check | Fake privileged API object in parent is unreachable |
| Elevation of privilege | Preview navigates the top-level control-plane page | No `allow-top-navigation`; `frame-ancestors` restricts embedding | `top.location` attempt fails |

Privacy: previews may display personal data from the project; screenshots and traces inherit the project's classification and retention; traces are redacted before storage; never send preview content to a model provider other than the tenant-approved one when agents analyze screenshots.

## 12. Evidence, audit and forensic impacts

Record `preview.published`, `preview.session_created`, `preview.revoked`, `preview.expired`, `preview.validation_completed` with preview ID, subject digest, profile, viewer principal, validator version and result artifact digests. Validation results are derived artifacts referencing the subject digest. Screenshots used as evidence in a later investigation are referenced by digest, never edited.

## 13. Ordered implementation steps and target file layout

1. ADR (next free number): "Sandboxed preview origin, capability URLs and CSP profiles", including the production domain decision as an open owner item.
2. Contracts in `packages/contracts/src/previews/` and JSON Schemas for wireframe specs, bundle manifests and validation reports.
3. Control plane `previews` module: sessions table migration, publish, revoke, expiry sweeper (deletes preview store prefixes), evidence events.
4. `services/preview-gateway/`: `server.ts`, `capability.ts` (hash lookup against a read-only session index published with the content, or signed short-lived descriptors verified with a public key only; choose in the ADR), `profiles.ts`, `paths.ts`, `store.ts` (read-only), `forward.ts` (app profile, behind a capability check, only if 4B/4C forwarding exists), tests.
5. `packages/wireframe-render/` with snapshot tests and accessibility checks of its own output.
6. Bundle validator in `packages/artifact-render/` or a new `packages/preview-bundle/`.
7. `packages/preview-embed/` reference shell and its Playwright test page.
8. Validation job in the ForgeBrowser worker: viewport matrix, checks, accessibility engine, screenshots, redacted traces, report; optional visual comparison with masks and threshold (default 2% changed pixels, configurable, advisory).
9. Gate definition update: UI/UX gate may require a passing validation report for the same digest.
10. CLI commands, docs (`docs/security/threat-model.md` section on preview isolation, `docs/api/previews.md`), traceability.

## 14. Error handling, retry, idempotency, concurrency, performance and recovery

Publication is idempotent by `(subject digest, profile)` within a session; concurrent publishes for the same session serialize on the session row. Gateway errors use the same strict headers and never echo request content. Port pool exhaustion in development returns `PREVIEW_CAPACITY_EXHAUSTED` rather than reusing an active origin. Validation jobs are retryable; a flaky result (pass then fail on identical input) is reported as a determinism defect, not hidden by retries. Expired sessions are swept every 60 s; a crash during publication leaves an unreachable prefix that the sweeper removes. Visual comparison failures are advisory and never block on their own unless tenant policy says so.

## 15. Test plan

Label results: gateway unit, local integration, browser (Chromium; other engines separately).

- **Unit:** path normalization (traversal, encoded traversal, Unicode lookalikes, case collisions); capability hashing and expiry; header profile builder (every response, including 404 and 500); wireframe schema validation and renderer snapshots; bundle validator (inline script, `on*` attributes, external URLs, disallowed types, sizes).
- **Isolation suite (browser, at least 25 cases):** `document.cookie` empty; control-plane API fetch with credentials fails; `window.parent` and `top` property access throws; `top.location` change blocked; `window.open` blocked; form post to external host blocked; image beacon to external host blocked; WebSocket and EventSource to external host blocked; service worker registration blocked; `<base href>` ignored; `<meta http-equiv="refresh">` to external host does not move the embedding page; capability of preview A cannot fetch preview B; expired and revoked capabilities return 404; Referer header absent on subresource requests; MIME confusion (HTML served as image) not executed; SVG with script in `static` profile not executed; `postMessage` with forged commands ignored by the embed shell; storage written by preview A not visible to preview B; downloads not triggered.
- **Validation job:** fixtures with known overflow, console error, missing label, keyboard trap, invisible focus and an external request each produce the expected failing check; a clean fixture passes; identical inputs produce identical verdicts over 3 runs.
- **Accessibility of AgentForge's own renderer:** wireframe renderer output passes the automated rules with zero critical or serious violations; manual checks listed.
- **Visual comparison:** identical render yields 0% difference; a shifted element exceeds the threshold; masked dynamic regions are ignored.
- **Fixtures:** `tests/fixtures/previews/` (malicious bundles, wireframe specs, clean and broken pages); synthetic data only.

## 16. Reproducible commands

Placeholders until packages exist; verify names.

```bash
pnpm install
pnpm --filter @agentforge/wireframe-render test
pnpm --filter @agentforge/preview-gateway test
pnpm --filter @agentforge/preview-gateway dev          # local loopback only
pnpm --filter <browser-worker-package> test:e2e -- preview-isolation
pnpm --filter <browser-worker-package> test:e2e -- preview-validation
pnpm test:e2e
forge preview open <artifact-id> --revision 3          # placeholder
forge preview validate <preview-id> --viewports 1440,1024,768,390   # placeholder
forge preview revoke <preview-id>                      # placeholder
```

## 17. CI, documentation and traceability updates

CI: unit tests for gateway, renderer and validator; the isolation suite and validation fixtures in a browser job if the hosted image supports headless Chromium (otherwise mark NOT RUN in CI and require the local run evidence in the PR). Docs: ADR, `docs/api/previews.md`, threat model section, `docs/architecture/module-map.md` and `docs/architecture/trust-domains.md` (preview trust domain), `docs/traceability/matrix.md`, `docs/planning/current.md`, `docs/planning/implementation-status.md`, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md` (accessibility engine, image diff library and their licenses).

## 18. Acceptance criteria and definition of done

- [ ] Preview gateway serves all three profiles (or `app` recorded as **Blocked** with reason) with headers verified by tests on every response.
- [ ] Isolation suite passes 100% in Chromium with recorded output.
- [ ] No control-plane credential observable from any preview.
- [ ] Wireframe renderer produces accessible, responsive output from specs; no model-written HTML in wireframes.
- [ ] Validation job produces screenshots at the four viewports, accessibility reports and verdicts bound to the revision digest; determinism verified.
- [ ] Embed shell contract documented and tested for later surfaces.
- [ ] UI/UX gate can require a passing validation report; a preview alone never satisfies the gate.
- [ ] Measured publication and validation timings recorded.
- [ ] Docs, ADR, notices and traceability updated; CI green on the PR head.

## 19. Review, rollback and known limitations

Review focus: CSP and sandbox values, absence of credentials in the gateway, path handling, embed shell message handling. Rollback: revert the PR; the gateway is a separate process and can be disabled without affecting artifact storage. Known limitations: development uses loopback ports, so cookies are not isolated between previews (the gateway sets none); production preview domain, TLS and hosting are owner decisions for later phases; CSP cannot block every exfiltration channel (self-navigation, DNS prefetch hints); automated accessibility checks cover only part of WCAG 2.2 AA, so manual checks remain required; visual comparison is advisory.

## 20. Git delivery

Branch `feat/sandboxed-design-previews` (optionally `feat/preview-validation-jobs` for session 2). Use the PR template with the isolation suite output and screenshots paths. Under the standing authorization: inspect the actual diff, target branch, head SHA, review state, conflicts and CI for that exact revision; run relevant checks; prefer squash; verify the merged state and record the merge SHA. Never force-push, rewrite history, self-approve a required independent review, bypass branch protection or weaken checks. If blocked, leave the PR open and report the blocker and next action; never report a pending PR as merged. Stop after 7C.

## 21. Completion and handoff report

Write `docs/planning/handoffs/<date>-phase-7c.md` and update `docs/planning/current.md`: files changed, ADR, requirement IDs, isolation suite results by browser, validation outputs and artifact paths, measured timings, app profile status, PR URLs and merge SHAs, open owner decisions (production preview domain, accessibility pass thresholds), known issues, recommended model and effort for 7D, and the exact next-session instruction.

## 22. Session start instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff, prompts/07-software-engineering-lifecycle.md and prompts/07c-design-preview-validation.md completely. Execute only 7C (sandboxed previews, wireframes and responsive validation), validate with real browser tests, update docs and traceability, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.
