# Handoff: 3E-1, 3E-2 and the preview part of 3E-3, staff console shell and fixture previews

| Field | Value |
|---|---|
| Date | 2026-12-21 (session end); updated 2026-12-22 with restart instructions (section 12) for a possible coordinated restart |
| Phase or subphase | 3E-1 (shell), 3E-2 (fixture previews) and the fixture part of 3E-3 (configuration), plus the further modules and the redesign Daniel approved for the preview (prompt: the Phase 3E prompt, recorded in coordination records not yet published) |
| Environment | macOS local (Apple M2, 8 GiB); no lab, no cloud |
| Branch | `feat/3e-staff-console` (worktree `<3E worktree>`) |
| Starting `main` SHA | `ca951cc` (`origin/main`); branch base `439c2b2`, 20 local commits ahead of `origin/main` and unpublished |
| Ending state | Local commits only, listed in section 8. Not pushed; no PR, no hosted CI, no merge (DEC-1D-116, recorded in coordination records not yet published and Daniel's instruction for this session) |
| Model and effort used | `opus`, as launched; Claude Code 2.1.337. No model switch happened |

Written for: Daniel and the coordinating session (Session 1).

## 1. Scope executed and scope not executed

- Executed:
  - **3E-1:** `apps/admin` on the shared tokens and primitives. Staff environment band, a collapsible sidebar with an icon rail and grouped navigation, a mobile drawer, a top bar (breadcrumbs, Cmd+K / Ctrl+K command palette, notifications, profile menu), a centered, searchable settings dialog (profile, appearance, notifications, accessibility, language and region, shortcuts, security information) in which only settings that work can be changed; the rest are shown read-only with the reason, and a "Preview tools" menu (persona, data state, reset) that exists only in the fixture-preview build.
  - **3E-2:** a distinct dashboard for each of the nine platform roles; approvals queue and decision workspace; staff and role grants; organizations; audit trail and detail; recovery; delegated access and break-glass. Every screen covers loading, empty, error, stale, unavailable and denial states.
  - **3E-3, fixture part:** configuration registry, a per-key workspace (value, history, compare, audit), change with reason, approval by class, activation, rollback, protected controls that no setting can disable, secrets write or rotate only, open owner decisions that cannot be set.
  - **Further modules (Daniel's approval; synthetic data under DEC-1D-140, recorded in coordination records not yet published):** infrastructure (pools, workers, allocation, incidents, maintenance), security (events, tool registry, abuse cases, policy defaults, signing keys), finance (ledger, adjustments, plans without prices, subscriptions, invoices), AI operations (rollout, evaluations, models, agent manifests, provider credentials), releases, support with the consent flow, and staff authentication walkthroughs that collect no credential.
  - **Redesign:** a semi-dark graphite and violet theme with light and system modes, Inter and JetBrains Mono, one data grid (search, filters, sorting, column visibility, pagination, row actions, empty and error states) used on every list, copyable truncated identifiers, tabbed detail workspaces, accessible charts with a table alternative.
  - **Isolation:** two build modes, with fixture code absent from the integrated build (ADR-0036), enforced by unit and e2e tests.
  - **Tests:** 115 unit tests run. The Playwright suites and gallery are committed (`f212c42`) but not yet run (section 6). The integrated checks use 114 values derived from the synthetic dataset; DEC-1D-140 applies to the isolated preview only and relaxes no integrated or production isolation check.
- Deliberately not executed:
  - **3E-3** against the real 3A registry contract and 3C, and **3E-4** (staff sign-in, a real approved action, self-approval and wrong-realm access rejected, audit verified through the API). Both need 3C, which needs 3A and 3B.
  - Any change to `packages/ui`, `apps/web`, `apps/website`, shared contracts, the backend or shared planning records.
  - Push, PR, hosted CI and merge.
  - Builds, Playwright and the gallery, held by the coordinating session for the DEC-1D-136 (recorded in coordination records not yet published) lab window (section 6).

## 2. Starting state and discrepancies

| Expected (prompt) | Actual | Reconciliation |
|---|---|---|
| Worktree `feat-3e-staff-console`, branch `feat/3e-staff-console`, base `439c2b2`, after 3D-1 | Exactly that. The base carries 3D-1's unpublished commits (an unpublished 3D commit, `c086588`, `50dd065`, `0afa045`, `439c2b2`) | None of them is published by this session. 3E's publication depends on 3D's (section 9) |
| "No simulated monitoring, infrastructure, AI usage, billing or cost data" | Daniel allowed synthetic infrastructure, finance, AI usage, worker and operations metrics in the isolated preview only, labelled synthetic, with unavailable states in integrated builds and tests that enforce this | DEC-1D-140, recorded by the coordinator on `docs/phase-1d-closeout` (a coordination commit not yet published). Prompt 3E's boundary line has not been amended; amending it is the coordinator's |
| "Excluded: panels for services of later phases ... until they supply real data" | Daniel asked for the remaining modules and role dashboards | Built in the preview only. In the integrated build every route is unavailable. 11C still owns the real panels (DC-ADM-008) |
| 3E-3 over the 3A registry contract | No registry contract exists yet | Configuration keys are fixtures shaped after ADR-0018 (Proposed). They are replaced when 3A and 3C supply the registry |
| Virtual WebAuthn authenticators in tests | No sign-in exists in 3E-1 to 3E-3 | NOT APPLICABLE until 3E-4. The walkthroughs collect nothing |
| No prices | The first fixture set (`f216992`) carried synthetic per-seat amounts in the XTS test currency | Removed in `cd29c38` with Daniel's approval. They remain in `f216992`'s history, so this branch must not be published commit by commit (section 9) |

## 3. Files changed, decisions, ADRs and requirements

- Files:
  - `apps/admin/` (new package `@agentforge/admin`): routes, shell, screens, console components, domain rules, preview runtime and fixtures, unit tests, Playwright specs and configuration, README and a scoped `CLAUDE.md`.
  - `pnpm-lock.yaml`: the `apps/admin` importer only (70 added lines, no version change).
  - `docs/adr/ADR-0036-staff-console-foundation-and-preview-isolation.md` (Proposed). ADR-0037 and ADR-0038 of this session's block are unused.
  - `docs/evidence/phase-3e/README.md`; this handoff.
- Decisions and ADRs: ADR-0036 (Proposed; acceptance is Daniel's); DEC-1D-140 (recorded by the coordinator). Nothing else is decided here.
- Requirements: the preview illustrates parts of FR-ADM-001 (separate application), FR-ADM-003 (the matrix), FR-ADM-005 (no self-approval; incompatible roles), FR-ADM-007 (action classes), FR-ADM-008 (no tenant content), FR-ADM-012 and FR-ADM-013 (delegated access, break-glass), FR-ADM-014 (organization suspension), FR-ADM-016 (versioned configuration) and FR-ADM-026 (approvals inbox). **No requirement is satisfied:** each needs server enforcement through 3C, and FR-ADM-025 needs real monitored signals. The traceability matrix is not changed by this session.

## 4. Commands and results

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Lint | macOS | working tree on `509b59b` | `pnpm --filter @agentforge/admin lint` | 0 | PASS | |
| Typecheck | macOS | same | `pnpm exec tsc --noEmit` in `apps/admin` | 0 | PASS | includes the e2e specs |
| Format | macOS | same | `{ git ls-files apps/admin; git ls-files --others --exclude-standard apps/admin; } \| xargs npx prettier --check --ignore-unknown` | 0 | PASS | |
| Unit tests | macOS | `4a736ce` | `pnpm exec vitest run --maxWorkers=1` in `apps/admin` | 0 | PASS | 6 files, 115 tests |
| Fixture-literal mutation | macOS | `4a736ce` | the old literals restored in `AuthFlow.tsx`, isolation tests run, file restored | 1, then 0 | PASS | the new test named both literals |
| Matrix mutation | macOS | `509b59b` | row 3's Owner cell set to `X`, tests run, restored | 1, then 0 | PASS | the cell-by-cell test caught the change |
| Lint, typecheck | macOS | `88ca201` | `pnpm --filter @agentforge/admin lint`; `… typecheck` | 0, 0 | PASS | window of 2026-12-22 |
| Unit tests | macOS | `88ca201` | `pnpm --filter @agentforge/admin test -- --maxWorkers=1` | 0 | PASS | 8 files, 130 tests, including pricing (`d23a64f`) and CSP |
| Preview build, baseline | macOS | `9000dc6` | `/usr/bin/time -l pnpm --filter @agentforge/admin build:preview` | 0 | PASS | 11.99 s, 564 MB; for the nonce cost comparison |
| Preview build | macOS | `88ca201` | the same | 0 | PASS | 10.85 s, 590 MB; every route dynamic |
| Preview e2e | macOS | `88ca201` | `pnpm --filter @agentforge/admin test:e2e` | 1 | FAIL | 67 passed, 84 failed, 2 skipped; the same 84 fail on the `9000dc6` build (control), so none comes from the nonce change; evidence README |
| Preview e2e, after fixes | macOS | `165dfdf` | `pnpm --filter @agentforge/admin test:e2e` | 0 | PASS | 166 passed, 2 skipped by design |
| Integrated e2e, after fixes | macOS | `165dfdf` | `pnpm --filter @agentforge/admin test:integrated` | 0 | PASS | 37 of 37 |
| Unit tests, after fixes | macOS | `165dfdf` | `vitest run --maxWorkers=1` | 0 | PASS | 138 of 138 |
| Integrated build | macOS | `88ca201` | `/usr/bin/time -l pnpm --filter @agentforge/admin build` | 0 | PASS | 10.96 s, 610 MB |
| Integrated e2e | macOS | `88ca201` | `pnpm --filter @agentforge/admin test:integrated` | 0 | PASS | 34 of 34, isolation and CSP |
| CSP nonce spec | macOS | `88ca201` | in both e2e runs above | | PASS | 6 of 6 in each build; the fixture's four injected cases all blocked |
| Private gallery | macOS | `88ca201` | `pnpm --filter @agentforge/admin gallery` | 0 | PASS | 75 screenshots, 16 before-and-after pairs, private folder |

Evidence files: [docs/evidence/phase-3e/README.md](../../evidence/phase-3e/README.md).

## 5. Security, privacy and evidence impact

- New trust boundary: none in operation. `apps/admin` is a separate app with its own origin, shares no cookie, storage key or session with `apps/web` or `apps/website`, and connects to no other origin (`connect-src 'self'`).
- Data handled: synthetic only. No credential, recovery code, secret or tenant content is collected, stored or displayed. Secrets appear only as write or rotate actions; their references are not rendered.
- Preview decisions are simulations in browser state. They explain refusals and are never evidence of server enforcement. The integrated build contains none of them (ADR-0036).
- Residual risks:
  - The integrated build depends on a Turbopack alias. A build with another bundler would include fixture code. The integrated bundle search is the control, so it must pass before any integrated build is used.
  - `'unsafe-inline'` scripts remain in the CSP until 3E-4.
- Threat model: TH-14, TH-15 and TH-19 are unchanged. Nothing implemented here mitigates them, because the mitigations are server-side (3C).
- Evidence produced: none (no forensic records).

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Preview e2e: 84 failures found by the first run | Fixed 2026-12-22; final run at `165dfdf`: 166 passed, 0 failed, 2 skipped | none | evidence README, fix window |
| 3E-3 over the registry, 3E-4 | BLOCKED | 3A registry contract, 3B, 3C | prompt 3E sections 2 and 5 |
| Root `pnpm format:check` scanned `apps/admin/.next-dev`, `.next-preview` and `.next-integrated` when they existed | Resolved in the 3E reconciliation commit on the publication branch | `.prettierignore` gains `apps/admin/.next-*/`; the coordinator's earlier change, in a coordination commit not yet published, did not reach `main` | none |
| Manual screen-reader pass; WebKit and Firefox; performance | NOT RUN | Manual session | |

## 6A. Deferred capabilities review

Register: [docs/planning/deferred-capabilities.md](../deferred-capabilities.md), read at the base `439c2b2`. This session does not reconcile it, because the register is a shared record. The coordinator applied the rows below in register version 0.41 (a coordination commit not yet published): a status note on DC-ADM-008 and the new DC-WEB-002 (recorded in coordination records not yet published). The NOT RUN row waits for the 3E boundary.

| Register ID | Change in this slice | Disposition | Record |
|---|---|---|---|
| DC-ADM-001 (dual control, single operator) | none; the preview shows the single-operator hold and the class C refusal | unchanged | ADR-0036 section 4 |
| DC-ADM-006 (configuration proposals, OD-33) | none; keys without a matrix row stay read-only | unchanged | `src/domain/config.ts` |
| DC-ADM-007 (Should-priority capabilities) | none; maintenance and governance views exist in the preview only | unchanged | this handoff |
| DC-ADM-008 (panels without a port at 11C) | updated by the coordinator (status note, register 0.41): in 3E every panel exists in the preview with synthetic data (DEC-1D-140) and is unavailable in the integrated build | deferred to 11C | DEC-1D-140; ADR-0036 |
| DC-ADM-009 and DC-ADM-010 (thresholds, durations) | none; no value is used anywhere | unchanged | ADR-0036 section 5 |
| DC-WEB-002 (new): promotion of console components to `packages/ui` | added by the coordinator (register 0.41) | deferred pending 3D's review | ADR-0036 section 7 |
| New: 3E Playwright, integrated isolation and gallery runs | ran 2026-12-22; add a register row for the 84 preview e2e failures if still open at the boundary | integrated PASS, preview FAIL | section 6 |

## 7. Lab cleanup checklist

NOT APPLICABLE: no Linux work.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| none | local commits `f216992`, `96ea28a`, `cd29c38`, `08b6853`, `aff6d9c`, `b6db49e`, `e7aae80`, `3169531`, `4e7d0c4`, `509b59b`, `43ce172` (documentation, ADR-0036, this handoff), `4a736ce` (fixture values out of the step-up walkthrough), `8dc627e` and `bb1a8c3` (records), `3a78959` (fixture-isolation list derived from the dataset; a pool identifier and the currency code no longer written in screens), `f212c42` (Playwright suite and gallery, not yet run), `7b0c9b0` and `d117e4d` (records), and the commit that adds section 12's restart instructions | not run | not applicable | none | local only, not pushed. Daniel approved the publication strategy and, on 2026-12-22, a backup push of the rebuilt `publish/3e-staff-console` under the conditions of section 9.1; nothing is pushed yet. The 18 commits from `f216992` to `d117e4d` carry an author address from the global Git configuration; under DEC-1D-151 (recorded in coordination records not yet published) they are not rewritten, later commits use the repository's identity, and the clean candidate carries it |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| ADR-0036 | Stays Proposed (Daniel, 2026-12-21) | Accept later; it keeps fixture code out of integrated builds and ties the console to the permission matrix by test |
| How 3E is published, after 3D | **Strategy approved by Daniel (2026-12-21):** a clean branch from `main`, as for 3A and 2A, whose history excludes `f216992`; `feat/3e-staff-console` stays local for traceability. Candidate plan agreed with Session 1: base is the accepted `main` after 3D merges; only the `apps/admin` lockfile importer is regenerated, and any other lockfile change stops the build for Session 1; Session 1 verifies independently before any push (ancestry and private-ref reachability, gitleaks over the range, no `f216992` content such as per-seat amounts, a diff against the local tip on the 3E paths, dangling links). Rebuild method: section 9.1 (Daniel, 2026-12-22). **A6 approved by Daniel with conditions (2026-12-22, section 9.1):** the base is the updated `main` after 3D merges and its required post-merge checks pass, with the exact SHA agreed with Session 1. A clean branch on a `main` without 3D cannot build, because `apps/admin` uses 3D's `@agentforge/ui/react`, `components.css` and `workspace.css`; 3D's `packages/ui` work is never copied into a 3E commit. In the candidate, the private folder paths in this handoff and in `apps/admin/README.md` become neutral placeholders | A push of `publish/3e-staff-console` as a remote feature-branch backup is authorized once every condition of section 9.1 is met; no PR, merge, force push, deployment or unapproved paid CI |
| DC-WEB-002: promotion of console components to `packages/ui` | Agreed with Session 4 (3D, owner of `packages/ui`) on 2026-12-21, nothing moved: Tooltip first, then Tabs, then Toaster with a converged confirm dialog (API review), then CopyValue; DataGrid consolidated with DataTable in 11A M1; charts, Kpi, Guarded and kit stay in `apps/admin`. Couplings to remove before promotion: the console `Outcome` type and `next/link` in Toaster, lucide icons in CopyValue, action classes in ActionDialog, CSS in the app stylesheet | One shared visual system, owned by 3D; Daniel asked for coordination and no uncoordinated migration |
| Prompt 3E's "no simulated data" line and DEC-1D-140 | Done by the coordinator: the line now notes DEC-1D-140's isolated-preview exception (a coordination commit not yet published) | The prompt and the decision record agree again |
| Visual acceptance of the redesign | Daniel's, from the private gallery | Not claimed here |
| OD-17, OD-18, OD-19, OD-21 | Decide before 3C as already planned | The console holds or refuses the affected flows until then |

### 9.1 Publication authorization and rebuild method

Daniel's decisions of 2026-12-22: the rebuild method, then the approval of amendment A6 with conditions after his review of the proposal through `26121d0`.

- **Branch and base:**
  - Build `publish/3e-staff-console` from the updated `main` after 3D has merged and its required post-merge checks have passed. Agree the exact base SHA with Session 1 before rebuilding.
  - `feat/3e-staff-console` stays local and unchanged, and is never pushed.
  - Eligible local verification may run in this session's window before 3D merges; the rebuild waits for the base.
- **Rebuild, one for one:**
  - This session (owner of `apps/admin`) rebuilds the 20 commits from `f216992` to `26121d0` individually, in their original order, with their messages and Claude co-author trailers, and no unnecessary squashing. Local commits made after `26121d0` (this record and the verification evidence) are rebuilt the same way.
  - Author and committer are both the DEC-1D-151 identity. Original author dates are kept; committer dates are the actual rebuild time.
  - No original commit object is reachable from the candidate.
- **Content changes, and only these:**
  - Pricing: the rebuilt first commit leaves out the historical plan amounts and the price-change proposal that `f216992` carried. The rebuilt `cd29c38` adds only the infrastructure screens, under an accurately revised message. Subscription prices stay configurable through the future governed configuration and billing mechanisms; the console never hardcodes a commercial price.
  - Lockfile: the rebuilt first commit regenerates the `apps/admin` lockfile entry against the new base, preserving every unrelated workspace dependency.
  - Paths: private filesystem paths become placeholders in the commits that add them.
  - Documentation: one additional reconciliation commit replaces the local commit IDs that the documents cite with the rebuilt ones.
    - Historical evidence keeps the original tested revision distinct from the rebuilt publication revision. No record implies that a test ran against a rebuilt commit unless it did.
    - References to commits owned by other sessions are reconciled with those sessions and their verified publication history.
    - The private mapping from local to rebuilt IDs stays outside Git.
- **Verification before publication:**
  - this session checks:
    - the complete outgoing history;
    - author and committer identities;
    - no original private feature commit in the ancestry;
    - no personal address, private filesystem path, private evidence, credential or unapproved commercial pricing;
    - secret scanning and the applicable license checks;
    - functional equivalence with the local implementation;
    - compatibility with the integrated 3D workspace;
    - the console's lint, typecheck, tests and builds;
    - the applicable browser and accessibility checks;
    - exclusion of preview-only functionality from the integrated build.
  - Session 1 then verifies the candidate independently.
- **Push:**
  - Once every condition is met, push `publish/3e-staff-console` to the intended repository as a remote feature-branch backup. Before the push, confirm the repository's visibility and the publication restrictions that apply.
  - Use an explicit branch refspec, and verify that the remote head equals the approved local head.
  - No force push, PR, merge, deployment or unapproved paid CI.
- **Discrepancy:** if a material discrepancy appears, preserve the original work and report the specific issue.
- **Status on 2026-12-22:**
  - Base: none exists yet. 3D's PR, merge and post-merge checks come first, and each needs Daniel; Session 1 sends the SHA when it exists.
  - Rehearsal: the private rebuild tools rebuilt the 22 commits onto the local base `439c2b2`, creating commit objects only (no ref, checkout or push). The checks that need no build passed, and a negative control on the original commits failed as it should. This is a rehearsal, not a result for the publication candidate. It also showed that `f216992`'s invoice amounts were multiples of the removed per-seat price, so the price removal covers them too, as `cd29c38`'s message already describes.
  - References, 3D: Session 4 supplied the mapping of the five cited 3D commits to `publish/3d-customer-web`. It was verified here by comparing each commit's patch, and is kept with the private mapping.
  - References, Session 1: two of Session 1's coordination commits are cited; neither is published.
  - References, records: the 3E documents cite DEC-1D-116, DEC-1D-118 (recorded in coordination records not yet published), DEC-1D-136, DEC-1D-140, DEC-1D-151, DC-WEB-002, the Phase 3E prompt (recorded in coordination records not yet published) and the Phase 3 dashboard design (recorded in coordination records not yet published). These exist only on the unpublished coordination branch, not on `origin/main` or `publish/3d-customer-web`.
- **Coordination citations, decided by Daniel on 2026-12-22 (amendment A2, third option; DEC-1D-156 (5), itself recorded in coordination records not yet published):**
  - The reconciliation commit cites those decisions and Session 1's commits as recorded in coordination records not yet published, instead of naming an unpublished commit ID or a path that the published branch lacks.
  - The 3E publication waits for no coordination publication. No private coordination history is published with it.
  - The citations are reconciled when the coordination documents are published.
  - ADR-0036 to ADR-0038 and the A6 conditions above are unchanged.

### 9.2 Staff sessions and settings move to 3B (DEC-1D-160, recorded in coordination records not yet published)

DEC-1D-160 (6) and (8), recorded in coordination records not yet published, move foundational browser sessions into 3B as a backend for frontend. That includes a separate staff instance on the administration entry point. 3B also introduces typed authentication and session settings keys whose invariants no setting can weaken; their governance is coordinated with 3C and 3E. Checked on 2026-12-22, at the request of Session 1, which passes any conflict to Session 2. Nothing has been changed yet: each item is a wording or label change, made when 3E-4 is planned or with the next verified change.

- **No conflict.**
  - ADR-0036 section 1: the console is a separate app with its own origin and shares no cookie, storage key, session or token audience with `apps/web` or `apps/website`. This matches the strict customer and staff separation.
  - The console implements no session, cookie, token or sign-in handling. The integrated build renders "Staff sign-in is not available yet", and the walkthroughs collect nothing.
  - The configuration fixtures contain no authentication or session key (the 15 keys cover approvals, recovery, break-glass, finance, managed execution, security policy, flags, interface defaults, support and AI routing). Protected controls that no setting can weaken, and read-only keys without a matrix row (OD-33), fit 3B's non-weakenable invariants.
- **Assumptions to revise.**
  - The 3E-4 scope is worded as the console's own staff sign-in: section 1 ("3E-4 (staff sign-in, a real approved action ...)"), section 11 ("3E-4 (staff sign-in, step-up, an approved action through the API)") and ADR-0036's "Finalize in" row. It becomes integration with the staff session instance (3B module, mounted by 3C).
  - Owning phases name 3C and 3E-4 for sessions without 3B: `apps/admin/README.md` ("Server enforcement, sessions, step-up and the audit hash chain are 3C and 3E-4"), `apps/admin/CLAUDE.md` ("sign-in is not available until 3C and 3E-4") and `src/domain/panels.ts`, where the session walkthroughs panel has `owningPhase: "3C, 3E-4"`. These should name 3B (module), 3C (staff instance and realm) and 3E-4 (console integration).
  - `apps/admin/README.md` says the CSP keeps `'unsafe-inline'` scripts until staff sessions bring nonces in 3E-4. The nonce is the console's own (below), so the README should say it waits only for that change.
  - 3E-3 is planned over the 3A registry contract and 3C (section 1, section 3). 3B's authentication and session keys will also appear in the console's registry. Their bounds and invariants are 3B's, and the console must render them without offering a value outside them.
- **Session 2's answers, relayed by Session 1 on 2026-12-22** (Session 2's 3B preparation handoff, section G, itself recorded in coordination records not yet published):
  - Ownership: 3B builds the web-session module once, with the realm as a parameter, and ships only the customer instance. The staff instance belongs to 3C: the same module mounted on the administration entry point, with the staff realm and its own origin, cookie, store and audience (ADR-0017). 3E-4 is worded as integration with the staff session instance (3B module, mounted by 3C). Owning phases: 3B for the module and the customer instance, 3C for the staff instance and realm, 3E-4 for the console integration.
  - Step-up: 3B provides the mechanism (re-authentication with `acr_values` and `max_age`, `auth_time` and `acr` recorded in the session, a new session ID after step-up, the RFC 9470 challenge). 3C decides and enforces which administrative actions need fresh MFA, with the window and the level (phishing-resistant for production staff), checks it server-side on every class A, B and C call and answers `401 auth.step_up_required`. The console only reacts to the challenge (staff sign-in with the requested values, then a retry) and never decides by itself. This matches the 3E matrix and `src/domain/decide.ts`.
  - CSP nonce: the console supplies it. `apps/admin` middleware generates a nonce per response and sets the CSP header; the session endpoints return only JSON and redirects. `'unsafe-inline'` can be dropped without waiting for 3B or 3C, at the cost of dynamic rendering for the pages that use the nonce. Not done here: it changes the integrated and preview builds, so it is a proposed follow-up for Daniel, verified in an allocated window like any other change.

- **Decided by Daniel on 2026-12-22 (DEC-1D-161, recorded in coordination records not yet published):**
  - The 3B, 3C and 3E-4 split above is approved. Staff and customer authentication stay separate in realm, issuer, origin, cookie, audience and session store. Non-sensitive interface preferences may stay in `localStorage`; authentication and session material never does.
  - Administrative step-up is enforced by the server. The console never grants a privilege itself and never bypasses a required challenge.
  - 3E-4 requirement: an automatic retry of an administrative action after step-up must not duplicate a business operation. The retry reuses the original request's idempotency key, so the server can recognise it as the same operation.
  - The CSP nonce change is approved for this session's verification window, before the six steps, so that they cover it. It covers both builds where they apply:
    - a fresh, unpredictable nonce per HTML response, matched by the CSP header and every authorised script;
    - no hardcoded or reused value;
    - no shared caching of a response that carries a nonce;
    - existing security headers kept, and no other directive weakened;
    - development-only allowances kept out of shipping builds;
    - framework scripts, hydration and the console's functions checked under the enforced policy;
    - unauthorised inline scripts shown to be blocked, using controlled local test fixtures;
    - dynamic rendering documented, and its performance and resource impact measured.
  - The A6 publication conditions, the individual commit history and the pricing restrictions are unchanged.

## 10. Model and effort

`opus`, as launched; Claude Code 2.1.337. No escalation and no model switch.

## 11. Recommended next model and effort

- 3E-4 (staff sign-in, step-up, an approved action through the API): `opus` `high` (prompt 3E section 4). It needs 3C; run it in this worktree on a branch rebased by the coordinator onto the accepted `main`.
- Presentational follow-ups on the preview: `sonnet` `medium`.
- Per DEC-1D-118, no model switch or new session is started by this session.

## 11A. Workstream ownership

- This workstream: Session 5, Phase 3E, branch `feat/3e-staff-console`, worktree `<3E worktree>`, owned paths `apps/admin/`, `docs/evidence/phase-3e/`, this handoff and ADR-0036 (ADR block ADR-0036 to ADR-0038).
- Shared files changed: `pnpm-lock.yaml` (the `apps/admin` importer only), flagged to the coordinator.
- Shared files not changed by this session. The coordinator applied the suggested changes in a coordination commit not yet published: root `.prettierignore` (`apps/admin/.next-*/`), the `docs/adr/README.md` index (ADR-0036 Proposed; ADR-0037 and ADR-0038 unused), the deferred-capabilities register (0.41) and prompt 3E (DEC-1D-140 note). The lockfile importer is regenerated on the integrated tree after 3D merges, by whoever integrates last.
- Conflicts found: none with Session 4's `apps/web` or `packages/ui`. DC-WEB-002 was reviewed with Session 4 (section 9).
- Processes: the dev server on 127.0.0.1:3300 (`pnpm dev` 69599, `next dev` 69625, `next-server` 10252 and its workers 10292 and 10323) was stopped on 2026-12-21 at the coordinator's request, which Daniel authorized, to free memory for the lab window. Tests use ports 3301 (preview) and 3302 (integrated); verification runs only in a window the coordinator allocates. Checked again on 2026-12-22: no process of this session runs (no dev server, build, test, browser or container), and ports 3300 to 3302 have no listener.

## 12. Restart and next-session instruction

A fresh session resumes from Git alone:

- **Where:** worktree `<3E worktree>`, branch `feat/3e-staff-console`. The head is the commit that adds this section (`git log -1`), with a clean working tree. Base `439c2b2` (3D-1's unpublished commits); `origin/main` was `ca951cc` when this was written.
- **Verified** (section 4): lint, typecheck, format, 115 unit tests, the fixture-literal and matrix mutation checks. Commits from `f212c42` on changed only the e2e specs, a test script and documentation, so rerun lint, typecheck and the unit tests at the head first.
- **Ran on 2026-12-22** (section 4): the nonce change's checks and measurement, the pricing test, and the six steps. Pending (section 6): fixing the 84 preview e2e failures, in another coordinated window.
- **Window of 2026-12-22:** steps 0 to 6 below ran; results are in section 4 and the evidence README. They stay here as the procedure for the next window.
- **Next step, only when Session 1 opens this session's window** (it comes after Session 4's). Run these one at a time, from the root, checking memory pressure before each:
  0. The CSP nonce change (DEC-1D-161, ADR-0036 section 8), written before the window and committed as validation pending. Its checks come first, under identical conditions before and after:
     - baseline: `git switch --detach 9000dc6`, `pnpm --filter @agentforge/admin build:preview` (time and peak memory with `/usr/bin/time -l`, and the route table), serve it on 3301 with `start:preview`'s variables, record the server's `ps -o rss=`, run `node apps/admin/scripts/measure-render.mjs http://127.0.0.1:3301 50`, record the memory again, stop the server; then `git switch feat/3e-staff-console`;
     - the same build, server, measurement and memory readings at the head (that build is step 1's);
     - lint, typecheck and the unit tests (`tests/unit/csp.test.ts`, and `pricing.test.ts` from `d23a64f`);
     - `e2e/csp.spec.ts` runs in step 2 (preview) and step 4 (integrated).
  1. `pnpm --filter @agentforge/admin build:preview`
  2. `pnpm --filter @agentforge/admin test:e2e` (serves on 3301). Fix failing locators or real defects, then rebuild and rerun.
  3. `pnpm --filter @agentforge/admin build`
  4. `pnpm --filter @agentforge/admin test:integrated` (serves on 3302). No synthetic identifier, organization name, amount or other value of the dataset may reach the integrated build.
  5. The gallery, with `AF_ADMIN_GALLERY_DIR=<private folder>/<commit>_<time>` and `AF_ADMIN_GALLERY_BEFORE=<private folder>/before-ee3205b`. The private folder is outside Git, as `apps/admin/README.md` states.
  6. Record the actual commands, exit codes and results in `docs/evidence/phase-3e/README.md` and this handoff. Commit locally and stop.
- **Standing holds:**
  - Never push this branch or any branch whose history contains an original 3E commit. The only authorized push is `publish/3e-staff-console`, as a backup, once section 9.1's conditions are met. No PR, hosted CI, merge, force push or deployment.
  - Build `publish/3e-staff-console` only on the updated `main` after 3D merges and its post-merge checks pass, at a base SHA agreed with Session 1 (section 9.1).
  - Coordination-only records are cited as recorded in coordination records not yet published (section 9.1); the publication adds no dependency on them.
  - ADR-0036 stays Proposed. DEC-1D-140 applies to the isolated preview only and relaxes no integrated or production isolation check.
  - No change to `packages/ui`, `apps/web` or any other shared file. DC-WEB-002 moves at 11A M1 with Session 4. In the lockfile only the `apps/admin` importer changes; any other line stops the work for Session 1.
  - The CSP nonce change (section 9.2) is implemented first in this session's window, before the six steps.
  - Never stop another session's processes. A plain `git commit` uses the DEC-1D-151 identity; keep the Claude co-author trailer. DEC-1D-118: no subagents, new sessions or model changes.

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, apps/admin/CLAUDE.md, this handoff and ADR-0036. Every 3E check passed at `289f0fd` (evidence README); the integrated build is a temporary integration boundary, not a working console. Open: (1) diagnose the intermittent chart-bar offset in a coordinator-allocated window; (2) the A6 rebuild of `publish/3e-staff-console` once Session 1 supplies the base after 2A, DC-WEB-003 (recorded in coordination records not yet published) and 3D merge (section 9.1, private tools); (3) a PR and conditional merge only after Daniel confirms DEC-1D-171 (recorded in coordination records not yet published) to this session directly; (4) 3E-4 against 3C (`apps/admin/docs/3e-4-integration-inventory.md`). Do not push `feat/3e-staff-console`.
