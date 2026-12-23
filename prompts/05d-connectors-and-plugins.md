# Phase 5D · Plugins, projects and reviewed actions

| Field | Value |
|---|---|
| ID | 5D |
| Title | Plugins catalogue, projects, tasks, reminders and reviewed actions |
| Status | **Planned** (owner scope amendment of 2026-12-23, DEC-1D-196; inside the Phase 5 gate; not started) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision | 1.0, 2026-12-23 |
| Parent phase | [Phase 5 overview and exit gate](05-forgemcp-git-infrastructure.md) |
| Prerequisites | 5A merged (gateway, policy, approval binding); 5B merged (repository and issue creation, GitHub Issues); 5C merged (connector conventions, the PostgreSQL restrictions the data group preserves); 3B and 3C (personal and organization workspaces, roles) |
| Requirements | FR-MCP-006 to FR-MCP-010; consumed by FR-GIT-006 and FR-GIT-007 (5B) and FR-AUT-005 and FR-AUT-006 (10B) |
| Estimated sessions | Re-estimated per provider group before execution |
| Environment class | Local macOS; hosted CI; mocked providers and recorded fixtures by default. No Linux lab |
| Model and effort | See [MODEL-STRATEGY.md](MODEL-STRATEGY.md) section 7 |

## Binding boundaries

- No access of any kind to the existing Hostinger KVM 4 / Coolify production VPS. The Coolify connector of the hosting group is tested only against a separately approved test instance, never that host (CLAUDE.md section 4).
- Each live provider account, sandbox, paid plan, OAuth application or live write needs Daniel's separate authorization naming the account, scope and any cost. Without it the test is recorded Blocked, never passed.
- Payment providers run in test mode only: no live keys, collection, refunds or payouts.
- No real secrets in chat, code, fixtures, logs or Git. Provider tokens stay server-side in the secret broker or local ignored configuration.
- No fabricated deliveries, receipts, test results or coverage.

Owner scope amendment, 23 December 2026. Status **Planned**. Read the [phase gate](05-forgemcp-git-infrastructure.md), 5A through 5C and the [Session 4 design brief](../docs/planning/handoffs/phase-3d-plugins-and-repositories.md). Preserve all existing restrictions and approval rules. This amendment moves adapter delivery into Phase 5. Phases 7, 9 and 10 consume the tested capabilities. Later deployment and automation privileges remain separate.

## Required catalogue

Every named integration is required for the Phase 5 gate. Implement in groups, record coverage per provider and never substitute a generic HTTP client, mock or directory entry for a working adapter. One gateway can serve several products. Use supported MCP servers or typed first-party adapters over documented provider APIs. Check permissions, terms and supported operations during implementation.

| Group | Required providers or tools | Minimum capability |
| --- | --- | --- |
| 5B and 5C foundations | Filesystem/workspace, Git, GitHub, build/test, PostgreSQL, evidence/forensics | Preserve existing controls. Include repository and issue creation in 5B. |
| Source control | GitLab, Bitbucket | Discover authorized repositories, connect, inspect changes and propose reviewed merge requests or pull requests. |
| Project work | ClickUp, Jira, Linear, Asana, Trello, monday.com, Notion, GitHub Issues | Manage projects and tasks, subtasks, assignees, dates, status, comments, links and reminders using native equivalents. Document provider differences. |
| Mail | Gmail, Outlook Mail | Search authorized threads, draft, edit, reply and send from the selected account on explicit Send. |
| Calendar | Google Calendar, Outlook Calendar | Find availability, create, reschedule and cancel events, invite attendees and manage reminders. |
| Messaging | Slack, Microsoft Teams, Discord, Telegram | Select an authorized conversation and send a reviewed team update. Scope history to permitted channels. |
| Documents | Google Drive, Google Docs, Google Sheets, Google Slides, Confluence | Search, read and create or update selected files, pages, sheets or presentations with revision checks. |
| Data | Supabase, Neon, MongoDB, Redis, Firebase | Scoped schema discovery and limited read-only queries with masking, time and row limits. Preserve PostgreSQL restrictions. |
| Infrastructure | AWS, Kubernetes, Google Cloud, Azure, DigitalOcean | Read-only inventory and health. |
| Hosting | Vercel, Netlify, Render, Coolify, Railway | Read-only project and deployment status in approved test environments. |
| Design | Figma, Canva, Penpot | Import authorized design context and export supported assets. |
| Diagrams | draw.io, Excalidraw, Miro, Lucidchart | Generate editable diagrams, import and export supported formats, review before remote publication. |
| Local diagram tools | Mermaid, PlantUML, Graphviz | Generate versioned source and safe local previews with network and external includes disabled. |
| Observability | Sentry, Datadog, Grafana | Read scoped incidents, dashboards and metrics with redaction. |
| Payments | Stripe, Paystack | Read-only transaction status in test mode. No collection, refunds or payouts. |

## Execution requirements

- **FR-MCP-006.** Maintain a versioned catalogue with provider ID, publisher, transport, tool schemas, account types, capabilities, approved destinations, scopes, risk, limits and evidence per operation. Enforce the 5A gateway for every invocation. Unsupported combinations must be explicit. If provider constraints block required coverage, seek an owner amendment before claiming completion.
- **FR-MCP-007.** Support personal and organization installations, multiple accounts, resource selection, access requests, grants, reconnect and revocation. Separate provider consent from AgentForge login. Store secrets server-side, isolate by tenant and principal, reject callback replay and recheck membership and policy on execution. Disable affected jobs upon revocation. Discovery only lists authorized entries. Skills confer no grants.
- **FR-MCP-008.** Persist AgentForge projects, tasks, ownership, status, dependencies, due dates and reminders even without a repository. Map external IDs and versions. Handle conflict, cancellation, recurrence, time zones, daylight changes, restart and missed occurrences. Deduplicate each occurrence. A reminder can notify its owner under the approved schedule. It cannot independently authorize a message or change.
- **FR-MCP-009.** Render an editable draft in AgentForge. Show sender, recipients including Cc and Bcc, subject, body and attachments. Send calls the provider directly after developer review. Cancel sends nothing. For other actions use precise verbs and preview changes, notifications and destinations. Bind a single-use approval to workspace, actor, account, destination, operation and exact content. Editing or expiry invalidates it. Require any additional organization approvals. Treat retrieved material as untrusted data.
- **FR-MCP-010.** Persist an operation ID before dispatch. Record redacted receipts, provider IDs and per-item outcomes. Distinguish accepted from delivered. Reconcile uncertain responses before retrying. Never blindly repeat a write. Respect rate limits, timeouts and cancellations. Keep tokens and message bodies out of telemetry.

## End-to-end acceptance

1. From a project brief create a ClickUp project with two subtasks under a parent, assign a selected member, set a due date and schedule a Friday reminder in Africa/Accra. Show links and sync completion. Test a partial failure, duplicate event and revoked member. Reconcile without duplicating successful tasks.
2. Draft a team update with task links. Edit recipients, cancel once and then send a reviewed revision to an approved test inbox. Confirm a single provider receipt. Repeat across mail providers. Exercise calendar changes, invitation effects and team messages separately.
3. Prove all three repository paths, private and public confirmation, issue creation, denied scopes and account separation. Render a diagram locally and preserve editable source through Phase 7. Prove Phase 10 can consume typed events and reminder schedules without overriding policy.
4. For every catalogue entry publish a capability matrix, setup and teardown guide, contract tests and authorized isolated integration evidence. Include cross-tenant denial, revoked grants, malicious content, repeated submission and failure recovery. Keep credentials private. Use paid services, external accounts and live writes only with separate authorization. Mark unavailable tests Blocked.
5. Update API documentation, Postman examples with empty secret variables, traceability, security review and handoff. Attach results to the exact candidate. Run the Phase 5 gate only after all groups are verified.
