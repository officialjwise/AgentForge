# Security policy

**Product:** AgentForge (proprietary, J-Wise Tech Solutions)
**Repository visibility:** Public for the time being, as a [recorded exception](docs/security/repository-visibility-exception.md)
**Last updated:** 2026-12-30 (reporting channel)

## 1. Reporting a vulnerability

**Do not report vulnerabilities in public.** Never open a public issue, pull request, discussion, comment or any other publicly visible item that describes a vulnerability, a working exploit or exposed secret material. Issues and pull request comments can be read by everybody while the repository is public, and by every collaborator when it is private, and they may be copied elsewhere.

**Reporting channel.** Use GitHub's private vulnerability reporting for this repository: open its **Security** tab and choose **Report a vulnerability**, or go to [the report form](https://github.com/officialjwise/AgentForge/security/advisories/new). You need a GitHub account. The report is visible to you and to the people who maintain this repository, not to the public.

1. Send the details only through that form.
2. If the form is not available to you, send the repository owner, J-Wise Tech Solutions, only a short note on GitHub that asks for a private channel, and include no technical details until one is agreed.
3. If you believe a credential has been exposed, say so at the start of the report so that rotation can start immediately.

GitHub offers this form for public repositories. If this repository becomes private again, this section is changed first.

**What to include:**

- Affected component, file paths and the exact commit SHA or branch.
- Description of the issue and its security impact.
- Reproduction steps using synthetic data only.
- Any evidence you collected (sanitized: no real secrets, personal data or customer data).
- Whether you believe the issue is being exploited or a secret has been exposed.

**What happens next.** The owner acknowledges, assesses, fixes and decides on disclosure. Response-time commitments are **to be decided by the owner** and are not promised here. Fixes follow the normal delivery process in [CONTRIBUTING.md](CONTRIBUTING.md), with security-sensitive details kept out of public or broadly shared locations until the owner decides otherwise.

## 2. Supported versions

AgentForge has **no released versions**. Nothing has been distributed to customers, and no binary, package or extension is published. The public website is online; it has no accounts and no backend.

| Version | Supported |
|---|---|
| Released versions | None exist |
| `main` branch (pre-release development) | Security fixes are applied here |

When releases begin (Phase 13 for a private release, Phase 14 for commercial distribution), this table will list each release line and its support status, and release artifacts will be signed with checksums, SBOMs and a revocation procedure (see [ADR-0011](docs/adr/ADR-0011-release-distribution-and-signing.md)).

## 3. Scope

**In scope:**

- Source code, configuration, CI workflows and documentation in this repository.
- The public website in `apps/website` and the design tokens in `packages/ui`, when run locally.
- Future AgentForge components as they are implemented (sensor, forensic engine, control plane, runtime, MCP gateway, agents, clients).
- Supply-chain issues in dependencies used by this repository.

**Out of scope, and not to be tested:**

- The existing Hostinger KVM 4 server running Coolify and production applications, except the explicitly approved public website deployment/runtime in its isolated Coolify application (DEC-OPS-01). Do not scan, probe, administer, or test the host or access other applications. No platform/backend deployment, security testing, privileged workloads, or unrelated data access is authorized there.
- Third-party services, including GitHub, model providers, cloud providers and package registries. Report issues in those services to their owners.
- Any system you are not explicitly authorized to test. AgentForge security testing happens only in owned or authorized environments (for example the local Linux lab) with synthetic data.
- Denial-of-service testing, social engineering and physical attacks.

## 4. Secret handling rules

These rules apply to every contributor and every Claude Code session.

1. **Never commit secrets.** API keys, tokens, passwords, private keys, certificates, signing keys, session cookies and connection strings stay out of Git, including history, tests, fixtures, screenshots and documentation.
2. **Use placeholders.** When a phase needs configuration, add a `.env.example` with placeholder values only. Real values live in a local, Git-ignored `.env` file or, in deployed environments, in a secret manager. Phase 0A needs no environment variables.
3. **Never paste secrets into Claude Code** or any AI tool, chat, issue or PR. Sessions must never request real secrets.
4. **Redact output.** Before sharing terminal output, logs, traces or screenshots, remove credentials, tokens, personal data and internal hostnames that are not needed.
5. **No secrets in clients.** Provider keys, signing keys and service credentials are never embedded in the website, web bundles, the CLI, the extension, the IDE, logs or customer artifacts.
6. **Signing keys** stay out of source code and client applications. Production signing and encryption use provider-managed KMS.
7. **Short-lived and scoped.** Prefer OIDC and short-lived credentials (for example GitHub Actions OIDC in later phases) over long-lived secrets. CI workflow tokens use least privilege.
8. **Lab credentials.** The SSH private key for `agentforge-lab` is passphrase-protected and never leaves the Mac. Lab Git access uses a separately scoped credential enrolled by the owner. Never configure unrestricted passwordless sudo; never capture the owner's sudo password.
9. **If a secret is committed or exposed:** treat it as compromised. Report it privately to the owner at once and rotate or revoke it. Removing it from Git history requires a history rewrite, which is never done without explicit owner approval (force-pushing is otherwise forbidden). Rotation, not deletion, is the actual fix.
10. **Low-entropy secrets** are redacted, not hashed; a hash of a short secret is not a safe substitute for redaction.

`.gitignore` excludes `.env` files (except `.env.example`), private keys, certificates and generated `vmlinux.h` headers. Do not weaken these entries.

## 5. Security principles in the product design

AgentForge is designed so that security and forensic readiness are present from the first commit. The main commitments, all of which are **Planned** except where the Phase 0A website applies them, are:

- Deterministic policy decisions before every externally consequential action; a model cannot override policy or grant itself privileges.
- Least privilege, deny-by-default egress, no ambient cloud credentials, tenant isolation at every boundary.
- Untrusted content (repository files, web pages, tool output, MCP responses) is handled as data, including against prompt injection.
- Separation of duties: evidence writers and readers are separate from administration and deployment identities; agents cannot approve their own work.
- Independent, signed, append-only evidence with explicit residual risk: a fully compromised host can falsify events, and signing cannot make a dishonest source truthful.
- No security certification, compliance status or legal admissibility is claimed. Any such claim requires independent review and owner approval.

For the Phase 0A website specifically: no external analytics or trackers, no live forms that collect personal data, no real authentication or payment integration, and no fabricated operational status.

## 6. Related documents

- [docs/security/threat-model.md](docs/security/threat-model.md): threat model
- [docs/architecture/trust-domains.md](docs/architecture/trust-domains.md): trust domains, identities and boundary crossings
- [ADR-0007 evidence semantics and integrity](docs/adr/ADR-0007-evidence-semantics-and-integrity.md)
- [docs/operations/linux-validation.md](docs/operations/linux-validation.md): privilege minimization and lab-only testing rules
- [docs/operations/environment-matrix.md](docs/operations/environment-matrix.md): where secrets and privileged tests are allowed
- [CLAUDE.md](CLAUDE.md) section 8: forensic readiness, evidence and security requirements
