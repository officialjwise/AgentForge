# ADR-0012: Public documentation boundary

| Field | Value |
|---|---|
| Status | Proposed |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner); proposed by the Claude Code initialization session |
| Finalize in | Phase 0B (directory rule and review workflow), Phase 14B (documentation site and publishing pipeline) |
| Related | [`docs/commerce/public-docs-boundary.md`](../commerce/public-docs-boundary.md); [`docs/public/README.md`](../public/README.md); [ADR-0009](ADR-0009-proprietary-licensing-and-code-oss-upstream.md); [threat model](../security/threat-model.md); [SRS-AF-001](../srs/SRS-AF-001.md) FR-DOC-*, NFR-DOC-001, FR-WEB-016, CON-001 |

## Context

AgentForge is developed in a private monorepo. The `docs/` tree holds private engineering material: the SRS, ADRs, threat model, API conventions, operations runbooks, lab details, planning records, commerce planning and phase prompts. Customers will need public documentation: quickstarts, IDE, CLI and extension setup, API, SDK and MCP references, supported models and backends, cloud setup, troubleshooting, security, privacy and forensic coverage limits, release notes and examples.

`CLAUDE.md` states that public docs are an approved projection of `docs/public`, not the private repository; that the website keeps public content separate from private engineering documentation; and that customer documentation must redact sensitive internal details and publish only an approved subset. Mixing the two creates real risks: leaked lab and infrastructure details, unfixed vulnerability descriptions, unapproved pricing or compliance statements, and claims about capabilities that do not exist yet.

The Phase 0A website has a documentation entry point (FR-WEB-016) but no public documentation exists yet. `docs/public` is an empty projection for now.

## Decision

1. **Single public source.** Only content under `docs/public/` can be published to customers. The future documentation site (`apps/docs-site`, Phase 14B) builds exclusively from `docs/public/` and fails the build if configured to read any other path (FR-DOC-001).
2. **No copying by reference.** Public pages do not include, import or transclude private files. When private material is the basis for a public page, a reviewer writes a public version and records the private source path in review metadata, not in the published output.
3. **Review gate.** A page enters `docs/public/` through a pull request that passes the review workflow in [`docs/commerce/public-docs-boundary.md`](../commerce/public-docs-boundary.md): technical accuracy, redaction check, claim check against the [implementation status](../planning/implementation-status.md), and owner approval for any statement about pricing, legal terms, compliance, security commitments or availability.
4. **Per-page metadata.** Each page carries front matter with review status, reviewer, product version range, the capability status it describes and the last verified date. The docs build publishes only pages whose status is `approved`.
5. **Automated checks.** CI for `docs/public/` runs a link checker, executes or validates code examples, scans for secrets and for a deny-list of private identifiers (lab hostnames, SSH aliases, internal user names, internal ports, private repository paths), and runs an accessibility check on the built site (FR-DOC-003, NFR-DOC-001). These checks are introduced in Phase 14B; until then `docs/public/` holds only its README.
6. **Versioning.** Public documentation is versioned by product release. Unreleased capabilities are not documented as available; planned capabilities may be described only with an explicit status label.
7. **Website relationship.** The marketing website (`apps/website`) keeps its own typed content for marketing pages. Its documentation entry point links to the documentation site once it exists; until then it explains that public documentation is not yet available. The website never reads private `docs/`.
8. **Licensing of public docs.** Public documentation remains proprietary J-Wise content unless the owner chooses a documentation license (OD-14). Code samples may later receive a separate permissive license by owner decision so customers can reuse them.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Publish selected folders of the private `docs/` tree | One mis-tagged file leaks private material; the boundary becomes a convention rather than a structural rule. |
| Separate public documentation repository from day one | Adds synchronization overhead before any public content exists; a separate repository may still be chosen in Phase 14B if hosting or access control requires it. |
| Generate public docs automatically from private docs with filters | Filtering prose is unreliable; redaction needs human review. |
| Third-party hosted documentation platform | May be considered in Phase 14B; requires owner approval, terms review and confirmation that only `docs/public/` content is uploaded. |

## Consequences

### Positive

- A structural boundary makes accidental publication of private material unlikely and easy to detect in review.
- Customer-facing claims are checked against verified implementation status.

### Negative and risks

- Some duplication between private engineering docs and their public versions; drift is managed by review metadata and the last verified date.
- The review gate adds time before documentation ships.

## Follow-ups

- Phase 0B: keep `docs/public/README.md` as the empty projection with this rule; add the deny-list draft to the boundary document.
- Phase 14B: build `apps/docs-site`, publishing pipeline, CI checks, versioning and search; first approved quickstart set.
- Phase 14A: connect the website's documentation entry point to the documentation site.

## Owner decisions pending

- Documentation hosting (self-hosted static site versus a third-party platform) and origin (OD-14, OD-03).
- Named reviewers for technical, security and legal review.
- License for public documentation and for code samples (OD-14).
- Whether planned capabilities may be described in public documentation before release, and with what labels.

## References

- [`CLAUDE.md`](../../CLAUDE.md) section 1 ("Customer documentation and operations", "Architecture and sequencing")
- Owner-provided master initialization prompt, Revision 2.0, section 5
