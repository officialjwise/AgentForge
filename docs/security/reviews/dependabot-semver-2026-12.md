# Dependabot alert 1: `semver` ReDoS (GHSA-rfgr-cjwv-66j6)

| Field | Value |
| --- | --- |
| Status | Investigated and reported (DEC-1D-23). No change made |
| Date | 2026-12-17 |
| Alert | Dependabot alert 1 on `main`, opened 2026-12-16, state open |
| Reviewed at | `main` lockfile and the installed packages on the Mac |

## 1. Findings

| Question | Finding |
| --- | --- |
| Advisory | GHSA-rfgr-cjwv-66j6 (CVE-2026-137201): Regular Expression Denial of Service in `semver` range parsing. Medium, CVSS 6.2 |
| Affected dependency | `semver` (node-semver) 7.5.3 |
| Affected versions | ≥ 7.0.0 and < 7.8.6 on the 7 line; fixed in 7.8.6 (also 6.3.2 and 5.7.3 on older lines) |
| Direct or transitive | **Transitive.** No workspace package depends on `semver` directly. 7.5.3 is pinned by `@remotion/cli`, `@remotion/studio-server` and `@remotion/studio` 4.0.548, all dependencies of `apps/explainer` only. The lockfile also holds `semver` 7.8.6 and 6.3.2, both fixed versions |
| Runtime or development exposure | **Development tooling.** `apps/explainer` is the source of the product explainer video. It renders and runs Remotion Studio on a developer's Mac; it is not deployed, and the website serves only the rendered video. Dependabot labels the scope "runtime" because the packages are in `dependencies`, not `devDependencies`. No AgentForge product surface or service ships them. CI installs them (`pnpm install --frozen-lockfile`) and runs the explainer's type check (`tsc`), which does not start Studio or call `semver`. CI's `pnpm audit --audit-level high` does not fail on this medium advisory |
| Reachability | **Not reachable as far as can be determined.** The advisory concerns range parsing: `new Range()`, `validRange()`, `satisfies()`, `maxSatisfying()`, `minSatisfying()` with long untrusted ranges. The shipped code of the three packages calls `semver` only in four Studio-server files, with single-version functions: `valid`, `lt`, `gt`, `lte` and `rcompare`. No range function is called. Their inputs are version strings from the npm registry, the GitHub releases API and Remotion's own version, inside a Studio server on the developer's machine. `@remotion/cli` and `@remotion/studio` have no `semver` call in their `dist`. This is a static search of the installed files, not a proof: a code path that builds a range elsewhere would change it |
| Remediation options | (1) A pnpm override, `"semver@>=7.0.0 <7.8.6": "7.8.6"` in `pnpm-workspace.yaml`, beside the existing `ws` override, removed when Remotion updates. (2) Wait for Remotion: 4.0.550 still pins 7.5.3. (3) Dismiss the alert as not reachable in development tooling, with this record as the reason |
| Compatibility | 7.5.3 to 7.8.6 is a minor upgrade within one major line, and `semver`'s API is stable across it. The override would run Remotion against a version it does not pin, so it needs a check: `pnpm install`, the explainer's `typecheck`, and Studio started once. Rendering should not be affected: `@remotion/renderer` and `@remotion/bundler` do not depend on `semver` directly |

## 2. Recommendation

Option 1, in its own small change after Daniel approves it. It follows the precedent of the `ws` override, clears the alert on `main` and has a narrow compatibility risk that can be checked. It is not part of PR #17, which contains no JavaScript dependency change. Option 3 is acceptable if Daniel prefers not to override a pinned transitive dependency of a development tool.

No dependency was upgraded and nothing outside this record was changed.
