# Forge Web: plugins and repositories, screen-to-operation inventory

Status: design-side inventory, prepared without integrating anything. It lists, for every plugins
and repository screen drawn in the customer preview (apps/web, synthetic data only), the operations
a real build would need and the states the screen already draws. It is the input for the contracts of
Phase 5 ([5D](../../../prompts/05d-connectors-and-plugins.md), FR-MCP-006 to FR-MCP-010; 5A for the
gateway, policy and approval binding; 5B for repository and issue creation). It is not a contract:
the operation names below are working labels, and nobody edits the connector, grant, reminder or
reviewed-action contracts before Phase 5. Identity, organizations, workspaces and membership stay
with the control plane (3B and 3C). Nothing here is connected or accepted.

The design brief is [docs/planning/handoffs/phase-3d-plugins-and-repositories.md](../../../docs/planning/handoffs/phase-3d-plugins-and-repositories.md).

## How the preview stands in for the server

- Screens read through `src/preview/plugins.tsx` (an in-memory store per tab and per workspace) and
  `src/data/preview.ts`. Screens never import `src/fixtures`.
- Every provider answer is chosen in a dashed box labelled "Preview: … (simulated)". A real build has
  no such box: the answer comes from the provider and is reconciled by the server.
- Only preview routes import any of it. The integrated build is checked by `pnpm test:isolation`,
  which fails on any preview string, including the plugin catalogue's.
- Leaving a workspace drops pending connection setup, the New project brief, the tools picked for the
  next task and unsent edits to reviewed actions. Connections, requests and policy stay.

## Screens

Operations are written `area.verb`. "Read" means a query the screen issues on load; "write" an action
a person takes. The approval column says what the server must bind before it acts.

### Explore (`/:org/plugins`), directory (`/:org/plugins/directory`), phone home

| Need | Operation | Notes |
| --- | --- | --- |
| The catalogue, filtered | read `catalogue.list` (kind, category, provider, state, scope, text) | Versioned catalogue (FR-MCP-006). Only entries this person may see. Filters stay in the address |
| This person's plugins | read `plugins.mine` | Personal connections, organization installations they may use, added skills |
| Featured entries | read `catalogue.featured` | Chosen by people, never ranked by use. "Popular" stays an open owner decision |
| Most used (phone) | read `plugins.usage.mine` | Counts from this person's own activity only |
| Add a skill | write `plugins.add` | A skill grants nothing. A skill that runs code is added inactive, after a warning |
| Remove from my plugins | write `plugins.remove` | |

States drawn: loading, error, offline (actions off, links blocked), empty search, restricted (needs
approval), requested, attention (expired or failed connection), planned, inactive.

### Add menu and sheet

| Item | Operation | Gate drawn |
| --- | --- | --- |
| Upload plugin | none yet | Policy flag `allowUpload`; even when allowed: not available yet |
| Add custom connector | none yet | Policy flag `allowCustomConnectors`; not available yet |
| Add another account | starts `connections.begin` with a new account | Only providers already connected and accepting several accounts |
| Create a plugin | none yet | Not available yet |
| Create with AgentForge | opens a new task with a prefilled, editable prompt | No operation until the person starts the task |
| Add marketplace | none yet | Policy flag `allowMarketplaces`; not available yet |

### Plugin detail (`/:org/plugins/:plugin`)

| Need | Operation | Approval or rule |
| --- | --- | --- |
| Listing | read `catalogue.get` | Publisher and verification source only when known; nothing invented |
| Connections of this plugin | read `connections.list(plugin)` | Account, owner (personal or organization), status, resources, scopes, connected by and at, last sync, failure, pending reminders. Never a credential |
| Narrow access | write `connections.narrow(scopes)` | Can only remove scopes. Widening is a new consent at the provider |
| Turn off or on | write `connections.pause` / `connections.resume` | Jobs that depend on it stop while off |
| Disconnect | write `connections.revoke` | Confirmation lists the effects: jobs disabled, reminders not sent, data at the provider stays |
| Request access | write `access.request(plugin, reason)` | Members only; personal consent never grants a team |
| Share listing | none | Copies name and description; no workspace, account or address |
| Try it | none | Opens a new task with the words filled in |

### Connection handoff (`/:org/plugins/:plugin/connect`)

| Step | Operation | Rule |
| --- | --- | --- |
| Continue to the provider | write `connections.begin(plugin, account?, owner, return)` returns the provider address | Organization installation only for owners and admins in a managed workspace. Return path relative to the workspace only |
| Provider answers | server callback `connections.complete` | Consent at the provider's own origin; replayed or late callbacks refused (FR-MCP-007) |
| Back in AgentForge | read `connections.status(attempt)` | Outcomes drawn: approved, denied, expired, wrong account (with "Use other instead") |

The workflow demo beside it is labelled "Illustrative demo", can be paused, and is hidden under
reduced motion.

### Manage plugins (`/:org/plugins/manage`)

| Need | Operation | Who |
| --- | --- | --- |
| Organization installations | read `installations.list` | Not shown in a personal workspace |
| Policy: approved providers, actions, teams, projects | read `policy.get`; write `policy.approve`, `policy.remove` | Owners and admins |
| Policy flags | write `policy.set(flag)` | Owners and admins |
| Requests | read `access.requests`; write `access.decide(granted, denied, revoked)` | Nobody decides their own; a decided request cannot be decided again |
| Activity | read `plugins.activity` | Redacted receipts only |

### Actions to review (`/:org/plugins/actions`, `/:org/plugins/actions/:action`)

| Need | Operation | Rule (FR-MCP-009, FR-MCP-010) |
| --- | --- | --- |
| List and open | read `actions.list`, `actions.get` | Proposed by a task; shows the task and workspace |
| Edit | write `actions.edit(revision)` | Each edit makes a new revision and withdraws the review |
| Review | write `actions.approve(revision)` | Bound to workspace, actor, account, destination, operation and exact content. Refused for a mail with no valid recipient |
| Send | write `actions.dispatch(revision, idempotency key)` | Only the approved revision; one dispatch while one is in flight. Operation ID persisted before dispatch |
| Save draft (mail) | write `actions.saveDraft` | Draft at the provider |
| Cancel | write `actions.cancel` | Sends nothing |
| Outcome | read `actions.status` | Sending, accepted, failed, uncertain. Accepted is not delivered. An uncertain result is locked until checked; nothing is sent again by itself |
| Retry | write `actions.dispatch` on the failed items | Only confirmed failures, after a new review; accepted items never repeat |

Kinds drawn: mail (From account, To, Cc, Bcc, subject, body, attachments), event (calendar,
title, times, time zone, attendees, recurrence, notification effect), task changes (destination,
per item: change, assignee, due date, result), reminder (destination, text, first time, time zone,
recurrence, who is notified).

### New project, project repositories, issue composer

| Screen | Need | Operation | Rule |
| --- | --- | --- | --- |
| New project | Owners the GitHub App can use | read `github.owners` | Installed or not; may create or not, by policy |
| New project, create | Create the repository | write `github.repo.create(owner, name, description, visibility)` | Private by default; public only after its own disclosure confirmation. Name collision, policy denial, failure and "created, connection pending" drawn. Nothing pushed: a separate review precedes any push |
| New project, connect | Search and choose | read `github.repositories(query)`, `github.branches(repo)` | Only this workspace's installations. States: install, request access, no results |
| New project, none | Nothing | | No GitHub authorization. Connect later from the project |
| New project, any | Leaving for GitHub setup | none | The brief is kept in this workspace and restored on return; cleared on a workspace switch |
| Project, Repositories tab | Add a repository | the same create and connect operations | |
| Issue composer | Publish | write `github.issue.create(repo, title, body, labels, assignees)` | Publication review that resets on any edit; public repositories warned. The link to the created issue is simulated in the preview |

### Entry points

Sidebar and phone navigation (Plugins), workspace settings (Integrations: Open Plugins, Manage plugins
and policy, Actions to review), the composer's Tools menu (toggles for this person's plugins, Browse
plugins) and the composer's repository menu (create, connect).

## Catalogue in the preview

All 53 providers of the 5D catalogue outside the 5B and 5C foundations are listed, in its groups.
Eight are drawn in detail (GitHub, Slack, Gmail, Google Calendar, Linear, Figma, plus Notion and Google
Drive as planned). The rest are planned rows that claim nothing: no publisher, verification, endpoint
or examples. Data, infrastructure, hosting, observability and payments are read-only, payments in
test mode. Mermaid, PlantUML and Graphviz are local only.

## Open for the owner

- "Featured" instead of "Popular" (no usage is fabricated).
- Neutral monograms until brand marks are licensed.
- No documentation, support or privacy links until they exist.
- Share copies text only; there is no tenant-free listing address yet.
- The issue link is simulated.
