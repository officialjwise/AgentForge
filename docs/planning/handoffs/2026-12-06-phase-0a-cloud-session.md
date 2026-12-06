# Handoff: 0A Public website first (initial cloud session)

| Field | Value |
|---|---|
| Date | 2026-12-06 (session end) |
| Phase or subphase | 0A (prompt: [`prompts/00a-public-website-first.md`](../../../prompts/00a-public-website-first.md)) |
| Environment | Cloud container (Claude Code on the web), Linux 6.18.44 x86_64. Not the Mac, not `agentforge-lab`, not the Coolify VPS |
| Branch | `claude/relaxed-brown-cywr67` (merged as [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1)); close-out records on `claude/phase-0a-records-179660092720067` ([PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2)). The second branch exists because the first had already merged and force-pushing is not allowed |
| Starting `main` SHA | `fa6bd6ba7e1e25b4a4b4141765ee9fca4f928f7a` (the empty initial commit) |
| Ending state | [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) **merged by Daniel** on 2026-12-06 at 21:04:53 UTC, merge commit `8f61f436344ef6c8140be5e67f2e91d673fc58d3` (merge commit, not squash), with hosted CI never having run. [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) (these records) is **open**: blocked only because GitHub Actions cannot start any run in this repository (section 6) |
| Model and effort used | Not recorded here: model identifiers are kept out of repository files by session policy. Claude Code on the web |

## 1. Scope executed and scope not executed

- Executed: repository initialization (pnpm monorepo, root standards, formatting, CI workflow); engineering documentation (SRS-AF-001, architecture, ADR-0001 to ADR-0012, threat model, API conventions, traceability, planning, operations including the local Linux lab, commerce boundaries, design docs); independently executable prompts for every phase and subphase; the full Phase 0A website in `apps/website` with shared tokens in `packages/ui`; the owner's visual enhancement pass; a design and accessibility review and the fixes it found; verification, screenshots and evidence.
- Deliberately not executed: Phase 0B and everything after it; any native code; any access to `agentforge-lab` (not reachable from the cloud by design) or to the existing Coolify production VPS (excluded); any deployment, domain, billing, analytics, form or account; any merge without CI on the head SHA.

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Empty private repository | One initial commit with no files of substance | Built the foundation on a feature branch |
| Reference sites reviewable | linear.app, cursor.com and the sensor and forensics references failed DNS or were refused by the proxy | REC-0A-04; live review moved to the local session (section 12) |
| Branch protection with required checks | `main` unprotected; rulesets return HTTP 403 on the current plan | Open owner decision "Branch protection" in [decisions.md](../decisions.md#open-owner-decisions) |
| Hosted CI runs on every PR | Every run ends in `startup_failure` before any job starts, on `main` too | REC-0A-11; section 6 below |
| The session merges after CI passes | Daniel merged [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) himself four minutes after it opened, before CI could run | His decision as owner; recorded. The records in this handoff were then rebuilt on `main` in [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) |
| `main` holds only reviewed session work | `main` gained `5064fe0` (author name "Bot", 22:42 UTC) adding DEC-OPS-01 (website-only Coolify deployment), edits to `CLAUDE.md`, `SECURITY.md` and the threat model, a `Dockerfile` and `output: "standalone"` | REC-0A-12. Not authored, verified or acted on by this session; no deployment performed. Website checks rerun on top of it (section 4) |

All other discrepancies (REC-0A-01 to REC-0A-10) are recorded in [decisions.md](../decisions.md#discrepancies-found-and-reconciled).

## 3. Files changed, decisions, ADRs and requirements

- Files: 341 files changed between the starting SHA and `05841f6`, across the root standards, `apps/website`, `packages/ui`, `docs/`, `prompts/` and `.github/`. Full list in the PR diff.
- Decisions: DEC-0A-01 to DEC-0A-18 and REC-0A-01 to REC-0A-12 in [decisions.md](../decisions.md). ADRs: [docs/adr/](../../adr/).
- Requirements: FR-WEB-001 to FR-WEB-038, NFR-WEB-001 to NFR-WEB-012, FR-BRD-001 to FR-BRD-006 and NFR-BRD-001, with verification status in the [traceability matrix](../../traceability/matrix.md).

## 4. Commands and results

All in the cloud container at code commit `05841f6`. Details and per-spec counts: [docs/evidence/phase-0a/README.md](../../evidence/phase-0a/README.md).

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| Formatting | Cloud container | `05841f6` | `pnpm format:check` | 0 | PASS | All matched files use Prettier code style |
| Lint | Cloud container | `05841f6` | `pnpm lint` | 0 | PASS | No findings |
| Type check | Cloud container | `05841f6` | `pnpm typecheck` | 0 | PASS | Route types generated, `tsc --noEmit` clean |
| Unit tests | Cloud container | `05841f6` | `pnpm test` | 0 | PASS | `packages/ui` 40 passed, `apps/website` 24 passed |
| Production build | Cloud container | `05841f6` | `pnpm build` | 0 | PASS | 41 of 41 static outputs |
| End-to-end and accessibility | Cloud container | `05841f6` | `pnpm --filter @agentforge/website exec playwright test --project=desktop --project=mobile` | 0 | PASS | 246 passed (2.6m), 0 failed |
| Screenshots | Cloud container | `05841f6` | `pnpm --filter @agentforge/website screenshots` | 0 | PASS | 8 passed, 80 images |
| Frozen-lockfile install | Cloud container | `05841f6` | `pnpm install --frozen-lockfile --offline` | 0 | PASS | Lockfile matches |
| Dependency audit | Cloud container | `05841f6` | `pnpm audit --audit-level high` | 0 | PASS | No known vulnerabilities found |
| Secret pattern scan | Cloud container | `05841f6` | the CI `git grep` pattern | 1 (no match) | PASS | No secret patterns found |
| Offline build | Cloud container, empty network namespace | `05841f6` | `unshare -n python3 -I maxrss.py pnpm build` | 0 | PASS | 41 of 41 pages; largest process peak RSS 474 MiB |
| Hosted CI | GitHub Actions | every commit, `main` included | push and `pull_request` events | n/a | BLOCKED | `startup_failure`, zero jobs (section 6) |
| Full rerun on `main` plus these records | Cloud container | `main` `5064fe0` plus PR #2 docs | format, lint, typecheck, test, build, e2e | 0 for each | PASS | 40 + 24 unit tests, 41 of 41 pages, e2e 246 passed (1.9m). E2E still runs `next start`, which Next warns is unsupported with standalone output |
| Standalone server smoke test | Cloud container | same | `node apps/website/server.js` on port 3300, six `curl` requests | n/a | PASS | 200 on five routes, 404 on an unknown route, security and `noindex` headers present. Docker image NOT RUN (no daemon) |
| Live reference review | Cloud container | n/a | WebFetch and `curl` | n/a | BLOCKED | DNS failure or proxy refusal |

Evidence files: [docs/evidence/phase-0a/README.md](../../evidence/phase-0a/README.md), [screenshots](../../evidence/phase-0a/screenshots/), [accessibility-plan.md](../../design/accessibility-plan.md), [performance-budget.md](../../design/performance-budget.md).

## 5. Security, privacy and evidence impact

- The website is static, sets no cookies, makes no third-party requests and has no forms. The CSP and other headers are asserted by the e2e suite.
- Accepted risks needing owner acceptance: AR-0A-01 (`'unsafe-inline'` in the CSP for Next.js inline scripts) and AR-0A-02 (actions pinned by major tag, not SHA, until 0B). See [threat model section 9.3](../../security/threat-model.md).
- No forensic evidence was produced. All sensor and investigation data on the site is synthetic and labeled as such.
- No secrets were used or committed. The CI secret-scan job exists but has not run (section 6).
- The Vercel GitHub app has access to this repository: a Vercel check suite is queued on every commit (0 check runs). No deployment was observed, but the deployments API returned 403 to this session, so absence is not proven.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| Hosted CI | BLOCKED | GitHub could not start Actions. All runs (for example 47697762164 and 47701230479 on the branch, 47701617740 and 47711861844 on `main`) ended in `startup_failure` with 0 jobs, attributed to a synthetic, deleted workflow named `BuildFailed` (ID 443354036), including pushes that `ci.yml` does not trigger on. That pattern means a repository or organization setting stopped Actions before it read the workflow. Most likely causes, in order: Actions disabled or limited to an allow list in the organization or repository settings; a billing problem or a $0 spending limit with the private-repository minutes used up; a GitHub-side fault. This session cannot read those settings (the endpoints return 403) | Owner checks Organization settings > Actions > General (allow all actions, or at least `actions/*` and `pnpm/action-setup`), Repository settings > Actions > General, and Organization settings > Billing. Then push a new commit to the branch; a fresh run starts on its own (startup failures cannot be re-run). If it still fails, contact GitHub Support with a run ID |
| Live reference comparison | BLOCKED in cloud | Normal internet access | Local session (section 12) |
| Run and review on the Mac | NOT RUN | The Mac | `pnpm install`, then `pnpm dev` ([current.md](../current.md) section 3) |
| Firefox, WebKit, screen reader, zoom, forced colors | NOT RUN | Manual tooling | [accessibility-plan.md](../../design/accessibility-plan.md) section 8 |
| Interaction to Next Paint, Lighthouse, peak memory on the Mac | NOT RUN | Measurement on the Mac | [performance-budget.md](../../design/performance-budget.md) section 7 |
| Live kernel validation of any AgentForge code | NOT APPLICABLE | No native code exists yet | Phase 1B in `agentforge-lab` |

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE. This session did no Linux lab work and cannot reach `agentforge-lab`. The lab facts carried into the docs are the owner-reported baseline: Ubuntu 24.04.5 LTS, `aarch64`, kernel `6.8.0-155-generic`, snapshot `AgentForge-Lab-Baseline-v1` (UUID `eabdba9d-2ea0-4a9e-ab9c-e4c66844e611`), and the two owner-reported smoke tests (PID 2693 and 1389410861991 ns; PID 981 and 89864725320 ns after restart). Those are historical reference evidence, not repository test results.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| [J-Wise-Tech-Solutions/AgentForge#1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) | `05841f6424c6724624f12a78719241a4ac5a205b` | BLOCKED (`startup_failure`, 0 jobs); all CI steps passed locally at this SHA | Merge commit (by Daniel) | `8f61f436344ef6c8140be5e67f2e91d673fc58d3` | Merged 2026-12-06 21:04:53 UTC |
| [J-Wise-Tech-Solutions/AgentForge#2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) | The commit that adds this text | BLOCKED (same cause) | Squash, when eligible | none | Open with the CI blocker |

The commit `3e2dd45` on `claude/relaxed-brown-cywr67` was pushed after [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) merged and is superseded by [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2); it is not on `main`.

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Hosted CI cannot start | Fix the Actions setting or billing (section 6), then let the next session confirm green runs on `main` and [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) | Until then nothing in this repository is checked by CI |
| Merge [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) before CI works | Wait for CI. It changes documentation and screenshots only, so there is no urgency; if you want it merged now anyway, merge it yourself as you did [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) | The constitution leaves a CI-blocked PR open; only the owner can waive that |
| E2E against the deployed artifact | Change the Playwright `webServer` command to start `.next/standalone/apps/website/server.js` (with `.next/static` copied next to it), in the same PR as any further deployment work | Today the suite tests `next start`, which Next says does not support standalone output; the smoke test shows the standalone server works, but nothing checks it continuously |
| Provenance of `5064fe0` ("Bot", DEC-OPS-01) | Confirm it was your own change. If it was not, revert it before any deployment work | It widens the Coolify exclusion in the constitution |
| Vercel app access to this repository | Remove this repository from the Vercel GitHub app's access until Phase 14 | Prevents an accidental public preview deployment |
| Accepted risks AR-0A-01 and AR-0A-02 | Accept both for the private preview | Both are bounded and have a fix scheduled (14A and 0B) |
| Brand, origin, legal drafts, contact channel, 0B start, branch protection | As recommended in [decisions.md](../decisions.md#open-owner-decisions) | Unchanged by this handoff |

## 10. Model and effort

Not recorded in repository files (session policy). [MODEL-STRATEGY.md](../../../prompts/MODEL-STRATEGY.md) recommends `sonnet` at `medium` for 0A; this initial session also wrote the whole documentation and prompt set, which is heavier work.

## 11. Recommended next model and effort

For the 0A owner review follow-up: `sonnet` at `medium`, escalating to `opus` at `high` if the live comparison leads to structural redesign. For 0B, once authorized: `opus` at `high` on the Mac, as MODEL-STRATEGY.md says.

## 12. Next-session instruction

Run on the Mac, in VS Code's terminal, from an up-to-date `main`:

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/00a-public-website-first.md completely. Continue 0A from the remaining steps in the latest handoff only: confirm CI is green on main and merge PR #2 if it is still open and eligible; run the site locally; compare it live, page by page, against https://linear.app/ and https://cursor.com/home for typography, grid, pacing, demos and conversion paths, and against the sensor and forensics references in docs/design/reference-study.md for the ForgeSensor and ForgeForensics previews; record what you saw and what should change in reference-study.md without copying layouts, assets or copy; apply only the changes I approve, keep simulated data clearly labeled, rerun the checks, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary. Do not start Phase 0B.
