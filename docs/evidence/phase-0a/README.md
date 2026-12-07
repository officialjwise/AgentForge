# Phase 0A evidence: public website

This file records what was actually run for Phase 0A, where it ran and what it returned. Every number below is copied from real command output. Nothing here was run on the Mac, in hosted CI or in the Linux lab unless a row says so.

## 1. Environment

| Item | Value |
|---|---|
| Environment label | Cloud container (Claude Code on the web), not the Mac, not CI, not `agentforge-lab` |
| Operating system | Linux 6.18.44 x86_64 |
| Node.js | v22.23.5 |
| pnpm | 10.28.0 (from the root `packageManager` field) |
| Next.js, React, TypeScript | 16.5.0, 19.3.1, 6.0.3 |
| Playwright, browser | 1.63.0, Chromium 158.0.8127.88 (headless) |
| axe | `@axe-core/playwright` 4.14.1 |
| Code commit tested | `05841f6424c6724624f12a78719241a4ac5a205b` (the head of PR #1, merged as `8f61f43`) for sections 2 to 5. Section 7 repeats the checks on `main` at `5064fe0` plus the documentation of PR #2 |
| Date | 2026-12-06 |

## 2. Commands and results

All commands run from the repository root. Before the end-to-end suites the production server on port 3100 was stopped (`pkill -f "next start --port 3100"`) and the site was rebuilt, so Playwright tested the current build.

| Check | Command | Exit | Result | Real output |
|---|---|---|---|---|
| Formatting | `pnpm format:check` | 0 | PASS | "All matched files use Prettier code style!" |
| Lint (ESLint 10, React Compiler rules) | `pnpm lint` | 0 | PASS | No findings |
| Type check (`next typegen` then `tsc --noEmit`) | `pnpm typecheck` | 0 | PASS | "Types generated successfully" |
| Unit tests, `packages/ui` | `pnpm test` | 0 | PASS | 1 file, 40 passed (40) |
| Unit tests, `apps/website` | `pnpm test` | 0 | PASS | 3 files, 24 passed (24) |
| Production build | `pnpm build` | 0 | PASS | 41 of 41 static pages generated; every route prerendered (no dynamic routes) |
| End-to-end, desktop 1440 and mobile 390 | `pnpm --filter @agentforge/website exec playwright test --project=desktop --project=mobile` | 0 | PASS | 246 passed (2.6m), 0 failed, 0 skipped |
| Screenshot set | `pnpm --filter @agentforge/website screenshots` | 0 | PASS | 8 passed (26.6s), 80 images written |
| Frozen-lockfile install (NFR-WEB-009) | `pnpm install --frozen-lockfile --offline` | 0 | PASS | Lockfile matches every manifest; nothing fetched |
| Dependency audit (NFR-WEB-009, same step as CI) | `pnpm audit --audit-level high` | 0 | PASS | "No known vulnerabilities found" |
| Secret pattern scan (same command as the CI `Secret scan` job) | `git grep -nIE "<CI pattern>" -- . ':!pnpm-lock.yaml'` | 1 (no match) | PASS | "No secret patterns found"; the only tracked env file is `apps/website/.env.example` |
| Offline build (NFR-WEB-012) | `unshare -n python3 -I maxrss.py pnpm build` (an empty network namespace; `curl` inside it cannot resolve any host) | 0 | PASS | 41 of 41 static pages, 15.5 s wall time |
| Build memory (NFR-WEB-011, container figure) | same run | 0 | Recorded | Largest single process peak RSS 474 MiB (`getrusage` of child processes). A cloud figure, not the 8 GiB Mac |
| Markdown link check (scratch script, every relative link in every `.md` file) | `python3 linkcheck.py .` | 0 | PASS | No broken relative links once this file and the handoff exist |

`maxrss.py` and `linkcheck.py` are scratch scripts, not part of the repository. `maxrss.py` runs the command it is given and prints the largest peak resident set size of any child process:

```python
import resource, subprocess, sys, time
t = time.time()
rc = subprocess.call(sys.argv[1:])
ru = resource.getrusage(resource.RUSAGE_CHILDREN)
print(f"exit={rc} wall_s={time.time()-t:.1f} largest_process_maxrss_mib={ru.ru_maxrss/1024:.0f}", file=sys.stderr)
sys.exit(rc)
```

### 2.1 End-to-end breakdown

| Spec | Desktop | Mobile | What it asserts |
|---|---|---|---|
| `e2e/navigation.spec.ts` | 38 | 38 | Each of the 35 registered routes renders with one `h1`, no console or hydration errors, no horizontal overflow and no request to another origin; every internal link resolves; unknown routes return 404; `robots.txt` and `sitemap.xml` are served and the preview stays `noindex`; security headers (CSP `default-src 'self'`, `connect-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`, `frame-ancestors 'none'`, no remote script source, `nosniff`, referrer policy, permissions policy, `X-Frame-Options: DENY`, no `x-powered-by`) |
| `e2e/interactions.spec.ts` | 10 | 10 | Skip link; first visit follows the OS color scheme (light and dark) and stores nothing; theme choice persists; menus open, close and navigate, Escape returns focus to the control that opened them, the mobile menu makes the rest of the page inert; lifecycle demo is keyboard operable; approval demo changes only local state; docs search filters; downloads stay unavailable; no page contains a form that collects data |
| `e2e/demos.spec.ts` | 10 | not run on mobile by design | Every preview region on every route is described by a visible "Concept preview" or "Illustrative demo" label (at least 13 regions); no cookies; Forge IDE, design studio, pipeline and forensic demos work and send no write requests; footer has all 16 groups and no social accounts; pause controls work with motion allowed; reduced motion shows a complete static state |
| `e2e/accessibility.spec.ts` | 70 | 70 | axe with `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` tags on all 35 routes in dark and light; the test fails on any violation, not only serious or critical |
| Total | 128 | 118 | 246 |

### 2.2 Unit tests

- `packages/ui/test/tokens.test.ts` (40): `tokens.css` and `tokens.ts` declare the same names and values in the dark, light, global and reduced-motion blocks; no stray declarations; breakpoints equal the Tailwind defaults; every motion token has a reduced-motion value; text contrast at least 7:1 (primary) and 4.5:1 (muted, subtle, accent, status) on every text surface; focus ring and evidence-source colors at least 3:1 on every surface in both themes.
- `apps/website/tests/unit/` (24): route registry (unique paths, a page file for every route, every docs, blog and legal slug registered); footer (16 groups in order, links only to registered routes, no social accounts); honest availability (no plan or download target marked available, no prices, every phase after 0A planned); metadata (no canonical URL and `noindex` unless both settings are configured, internal pages never indexed); and component behavior (labels render as visible text, keyboard support in the lifecycle demo and backend switcher, local-only approval demo, docs search, a download selector that never offers a working download).

## 3. Accessibility

- Automated: 140 axe runs (35 routes x 2 themes x 2 viewports), 0 violations, under reduced motion. The extra scans from the design review, including the four `scrollable-region-focusable` findings at 390 px that were then fixed, are in [accessibility-plan.md](../../design/accessibility-plan.md) section 2.2 and 7.1.
- Manual checks not done in the cloud container: screen reader pass (VoiceOver, NVDA), browser zoom to 200 and 400 percent, Windows forced colors, real touch devices, Firefox and WebKit. These are listed with their plan in [accessibility-plan.md](../../design/accessibility-plan.md) section 8.
- WCAG 2.2 AA is the target. Automated results do not prove conformance.

## 4. Performance

Measured once on an earlier build of the same day (build ID `QYIpBNWJ2RrJokU_hqntG`, before the final accessibility fixes, which changed little markup and no page weight). Local, unthrottled, single run per configuration, so these are a floor, not a phone-on-mobile-network prediction. Full method and numbers: [performance-budget.md](../../design/performance-budget.md).

| Budget | Limit | Measured | Result |
|---|---|---|---|
| Largest Contentful Paint (lab) | 2.5 s | 88 to 288 ms | PASS, with the caveat that the hero `h1` was not reported as the LCP element |
| Total Blocking Time (lab proxy) | 200 ms | approx. 0 ms | PASS (approximation) |
| Total transfer after a full scroll, home | 650 KiB | 573.8 KiB | PASS |
| Total transfer after a full scroll, other routes | 600 KiB | 532.2 to 540.0 KiB | PASS |
| Interaction to Next Paint | 200 ms | not measured | NOT RUN |
| Lighthouse | n/a | not run | NOT RUN |

## 5. Screenshots

Location: [screenshots/](screenshots/). 80 PNG files, refreshed from commit `05841f6` with reduced motion on, so every demo shows its complete static state. Full-page captures go to `apps/website/test-results/full-page/` and are not committed.

| Set | Files |
|---|---|
| Home, pricing, download, docs, forensic readiness | `<page>-<1440, 1024, 768 or 390>-<dark or light>.png` (40 files) |
| Home sections: difference, agents, design, evidence, surfaces, security | `section-<name>-<1440 or 390>-<theme>.png` (24 files) |
| Footer and company page | `footer-*.png`, `company-*.png` (8 files) |
| Mobile menu open | `mobile-menu-390-<theme>.png` |
| Product mega menu, lifecycle section, forensic investigation view | `product-menu-1440-*.png`, `lifecycle-1440-*.png`, `forensics-investigation-1440-*.png` |

Inspected in this session after the refresh: `home-1440-dark`, `mobile-menu-390-dark`, `docs-390-light` (the new "Documentation pages" disclosure), `forensics-investigation-1440-light` and `section-evidence-390-dark` (the event table scrolls inside its own labeled region).

## 6. Not verified, blocked or not run

| Item | Status | Reason | Next step |
|---|---|---|---|
| Hosted CI (GitHub Actions) | BLOCKED | Every run, on branches and on `main` (for example 47697762164, 47701230479, 47701617740 and 47711861844), ended in `startup_failure` with zero jobs, mapped to a synthetic deleted workflow named `BuildFailed`. The same happens for pushes the workflow does not even trigger on, so GitHub could not start Actions for this repository at all. The repository-scoped API cannot show the reason | Owner checks the organization's Actions settings and billing (handoff section 6), then pushes a commit so a fresh run starts |
| Live review of linear.app, cursor.com and the sensor and forensics reference sites | BLOCKED in cloud | DNS lookups for those hosts failed from the container | Local session on the Mac, see [reference-study.md](../../design/reference-study.md) |
| Run on the Mac (8 GiB) | NOT RUN | This session ran in the cloud | Owner design review with `pnpm dev` |
| Firefox and WebKit | NOT RUN | Only Chromium is configured | Add projects in Phase 14A or earlier if wanted |
| Peak memory on the 8 GiB Mac (NFR-WEB-011) and peak memory of the e2e run | NOT RUN | Only the container build figure exists (section 2) | Measure on the Mac with Activity Monitor or `/usr/bin/time -l pnpm build` |
| Production deployment, indexing, canonical origin | NOT APPLICABLE | Not authorized in Phase 0A. The preview is `noindex` | Owner decision on domain and launch |

## 7. Re-run on `main` after the merge

Daniel merged PR #1 (merge commit `8f61f43`). `main` then gained `5064fe0` (author name "Bot"), which adds `output: "standalone"` to `apps/website/next.config.ts` and a root `Dockerfile`. The whole suite was rerun on `main` at `5064fe0` with this PR's documentation on top (no code from this PR), in the same cloud container.

| Check | Command | Exit | Result | Real output |
|---|---|---|---|---|
| Formatting | `pnpm format:check` | 0 | PASS | All matched files use Prettier code style |
| Lint | `pnpm lint` | 0 | PASS | No findings |
| Type check | `pnpm typecheck` | 0 | PASS | Clean |
| Unit tests | `pnpm test` | 0 | PASS | `packages/ui` 40 passed, `apps/website` 24 passed |
| Production build | `pnpm build` | 0 | PASS | 41 of 41 static pages; `.next/standalone/apps/website/server.js` produced, the path the Dockerfile starts |
| End-to-end and accessibility | `pnpm --filter @agentforge/website exec playwright test --project=desktop --project=mobile` | 0 | PASS | 246 passed (1.9m), 0 failed. The Playwright web server still uses `next start`, which now logs: "`next start` does not work with `output: standalone` configuration". So this run tests `next start`, not the server the Dockerfile runs |
| Standalone server smoke test (what the Dockerfile's `CMD` runs) | copy `.next/standalone` and `.next/static`, then `PORT=3300 node apps/website/server.js`; `curl` six paths | n/a (server stopped after the check) | PASS | `/`, `/pricing`, `/product/forensics`, `/docs/api` and `/robots.txt` return 200, `/does-not-exist` returns 404, the page CSS returns 200; CSP, `X-Frame-Options: DENY` and `X-Robots-Tag: noindex, nofollow` present |
| Docker image | `docker build .` | n/a | NOT RUN | No Docker daemon in the container. The image, its non-root user and its health check are untested |

Recommendation: point the Playwright `webServer` at the standalone server (`node .next/standalone/apps/website/server.js` after copying `.next/static`), so the e2e suite tests the artifact that would be deployed. Not changed here because it belongs with the deployment work of `5064fe0`.
