# Session 4 · Plugins and project setup

Owner direction, 23 December 2026. Design now in the Forge Web preview. Use the [Phase 5 catalogue](../../../prompts/05d-connectors-and-plugins.md) as the shared inventory. Live provider calls belong to Phase 5. No paid resources, real accounts or external writes during design.

## Entry points

Put **Plugins** in the persistent desktop sidebar and mobile navigation or its first-level menu. Link to it from workspace settings and the composer tool picker. Show the active personal workspace or organization throughout. Changing workspace clears results, pending grants and draft actions from the previous context. Preserve a new project's unsaved brief when returning from connection setup in the same workspace.

## Desktop reference flows

Use all four desktop references as layout guidance with AgentForge branding. Keep personal sidebar contents, vendor screenshots and third-party account data out of Git. The sidebar Plugins shortcut opens Explore with Plugins active. Preserve the current workspace and existing navigation.

1. **Explore directory.** Center a generous content column beside the persistent sidebar. Pair Artifacts and Plugins in the header with an underline for the active view. Group compact icon cards under AgentForge features and Apps and extensions. Show only supported destinations. Below, align a wide search box, All / Connectors / Skills segmented control, filter and Add dropdown. Use a full-width Your plugins list with inline account menus and a two-column Popular plugins list. Both have Show all. Keep dividers quiet, include a provider line and collapse to one column on narrow screens.
2. **Add menu.** Anchor to Add. Include Upload plugin, Add custom connector, Add another account with eligible provider submenu, Create a plugin, Create with AgentForge and Add marketplace. Gate each by workspace policy and actual availability. Design unavailable states with explanations. This menu grants no permission to run uploaded code or contact arbitrary servers. Support arrows, Escape and focus return. Use a drill-down sheet on touch screens. Mobile plus opens this same menu with a directory shortcut.
3. **Provider connection.** For Figma show a branded handoff with integration marks, purpose, selected account and workspace, scopes and Continue to Figma on one side, a pausable workflow preview on a subtle grid on the other. Honor reduced motion. Real sign-in takes place on the provider origin. Never reproduce its password form. Cover return, denial, expired consent and wrong account. Stack on mobile.
4. **Plugin detail.** Use Slack as the example. Back returns to the same filters and scroll position. Show logo, publisher, status, share listing and Add. Put the description, two example previews, expandable connector card, Try it chips and Related plugins in the main column. The card lists a safe public endpoint when applicable, tools, features, sign-in and Connect. A narrower rail names the publisher, data destinations, permissions, categories, listing date and documentation, support and privacy links when known. Move access details above consent on mobile. Sharing excludes account and tenant data. Try it prefills an editable prompt only.

Capture these four views including the open submenu at 1440 and 2048 px and their mobile equivalents at 390 px. Include keyboard and touch paths in the gallery.

## Pages and interaction

- **Plugins home.** Use the grouped list layout from the owner's preferred mobile reference. Back on the left, centered Plugins title, accessible plus button on the right. Follow with Search plugins, All / Connectors / Skills, On this device, Connector discovery, Your plugins and Most used with View all. The plus opens Add. Discovery suggests only permitted items and never connects them. Explain unavailable device features. Skills are reusable instructions and confer no permissions.
- **Directory.** Filter by category, provider, connection state and scope. Each row shows the permitted brand mark, name, publisher, short capability description, status and one clear action. Only show a verified badge with a known verification source. Distinguish Add from Connect. Support empty, loading, offline, restricted, expired and error states. No fabricated usage or popularity.
- **Plugin detail and connections.** Show supported operations, account, selected resources, permission changes, data shared, owner, last sync and failures. Include Connect, request access, choose account, reconnect, narrow scope, disable and confirm disconnect. Explain pending reminders and the effect of revocation. Never show credentials.
- **Organization management.** Separate personal connections from organization installations. Admins control approved providers, actions, teams, projects and resources. Members see Request access when appropriate. Personal consent cannot grant a team access. Show pending, granted, denied and revoked states and an activity history with redacted receipts.
- **Action review.** For mail show the sending account, editable To/Cc/Bcc, subject, body and attachments. Offer Save draft, Cancel and Send. Show sending, accepted, failed and uncertain outcomes. An edit invalidates approval. For tasks, events and reminders show the destination, assignees, changes, attendees, time zone, recurrence and notification effects. Show per-item results and retry only confirmed failures after review.

## New project and repository chooser

On Home and New project, before submission, offer three equally discoverable choices. Also expose connection from an existing project's repository settings. The composer may prefill the choice from a prompt.

1. **Create a new repository** — choose authorized account or organization, name, description and Private (default) or Public. Show the full destination and a distinct public disclosure warning. Require explicit confirmation of visibility. Handle policy denial, name collision and creation succeeded but connection pending. A separate review precedes any push.
2. **Connect an existing repository** — choose a connection, search authorized repositories, select branch and review granted access. Include install, request access and no results states. Never display another tenant's repositories.
3. **Start without a repository** — continue without GitHub authorization. Offer Connect later without losing work.

Include an issue composer with repository, title, body, labels, assignees, publication review and a link to the created issue.

## Review evidence

Desktop uses the existing sidebar, a wide searchable list and a detail panel. Mobile uses full-width stacked pages, rounded groups, subtle dividers and large touch targets. Reuse AgentForge tokens, typography, focus management, light and dark themes. No copied vendor UI assets. Keep focused rows clear of the bottom navigation.

Test at 320, 390, 768 and 1440 px. Cover keyboard navigation, screen readers, zoom, long names, empty states, double submit, switching tenants during review and all three repository paths. Provide a private gallery and a screen-to-operation inventory. Simulate outcomes only in clearly marked preview fixtures. Integrated builds must expose no fixture data or false success. Submit for visual review before changing accepted live flows.
