# ADR-0013: Repository hosting under the owner's personal GitHub account

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-07 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); recorded by the Claude Code migration reconciliation session |
| Approval basis | Owner decision of 2026-12-07: the repository was transferred and remains private; temporary absence of enforced branch protection on the Free plan (DEC-OPS-03) |
| Supersedes | The repository location in [ADR-0003](ADR-0003-monorepo-and-package-management.md) section 1 (`J-Wise-Tech-Solutions/AgentForge`). The rest of ADR-0003 stands |
| Related | [ADR-0003](ADR-0003-monorepo-and-package-management.md); [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [decisions.md](../planning/decisions.md) DEC-OPS-02, DEC-OPS-03, REC-0B-12 |

## Context

The development repository was created in the GitHub organization `J-Wise-Tech-Solutions`. From Phase 0A to Phase 1A no GitHub Actions run could start there: every run ended in `startup_failure` with zero jobs, which Daniel traced to an organization billing restriction (REC-0A-11, REC-0B-12). Three stacked pull requests (#3, #4, #5) could not merge, because the delivery policy requires the CI checks to pass on each exact head (DEC-0B-05).

On 2026-12-07 Daniel transferred the repository to his personal account. The transfer keeps the Git history, the pull requests and their numbers, issues and settings; GitHub redirects the old URLs to the new location.

## Decision

1. The private development repository is `officialjwise/AgentForge` (default branch `main`). It stays **private**. Changing its visibility remains an owner-only action.
2. **J-Wise Tech Solutions remains the product owner.** Hosting the repository under Daniel's personal account changes where the source is stored, not who owns AgentForge, its copyright, its proprietary license notice ([LICENSE](../../LICENSE)) or the product decisions.
3. Active documents (the constitution, contributor and development guides, prompts, current planning records, CODEOWNERS) name `officialjwise/AgentForge`. **Historical records are not rewritten**: handoffs, evidence records, append-only decision entries, changelog history and the owner's verbatim Master Prompt (DEC-0A-16) keep the URLs and names that were true when they were written. Those links still resolve through GitHub's redirect.
4. The website mirror `officialjwise/AgentForge-Web` (deployed to Vercel) is unaffected; its handoff references to `J-Wise-Tech-Solutions/AgentForge` are historical.
5. **Branch protection.** The personal Free plan does not offer branch protection or rulesets for private repositories (the API returns HTTP 403, as it did under the organization's plan). Daniel authorized this as a temporary governance exception until he upgrades to GitHub Pro (DEC-OPS-03). Until then the rules are enforced procedurally: every change reaches `main` through a pull request; a pull request merges only after every CI job passes on its exact head SHA; no force-push, history rewrite or bypass of a check. When the plan allows it, `main` gets branch protection that requires the CI checks; no subscription is bought on Daniel's behalf.

## Consequences

- Hosted CI runs on the personal account's GitHub Actions allowance. CI on pull requests uses Linux runners only; the macOS workflow stays manual (DEC-0B-12).
- Organization features are no longer available: team handles in CODEOWNERS (now `@officialjwise`), organization-level policies and organization-installed GitHub Apps. Apps that were installed on the organization no longer see this repository unless Daniel installs them on his account.
- Prompts that forbid installing a test GitHub App on the development repository (05B, 06F) and the provenance trust policy example (09A) now name the new repository.
- If the repository later moves back to an organization, a new ADR supersedes this one and the same reconciliation rule applies: update active references, keep historical ones.
