# Project management and collaboration: requirements to reconcile

> **Imported mirror record.** Copied unchanged below this note from `officialjwise/AgentForge-Web` `docs/handoff/pm-collaboration-requirements.md` at `6182667` during the Film V2 back-port (2026-12-07). It is a proposal, not accepted requirements. Its reconciliation with SRS-AF-001 0.4 is in [2026-12-07-website-film-v2-backport.md](../2026-12-07-website-film-v2-backport.md) section 5; nothing in SRS-AF-001 changes until Daniel approves it.

**Status:** Proposal, 2026-12-07. This is for later reconciliation with `SRS-AF-001` in the main
AgentForge repository. It changes no phase or requirement there.

**Baseline:** SRS-AF-001 version 0.3 (branch `docs/srs-pm-collaboration`, REC-0B-14). That version already
specifies work items, evidence-derived progress, threads and mentions, AI summaries, run handoff,
tracker sync, Forge Web views, extension notifications and the non-widening rule (FR-LIF-007 to
FR-LIF-012, FR-AUT-006, FR-WAP-004, FR-EXT-004, NFR-SEC-006).

## Already covered (no action)

| Shown in the film or on the website | Covered by |
|---|---|
| Idea becomes requirements, milestones and tasks with owners, dependencies and blockers | FR-LIF-007, FR-LIF-009 |
| Managers assign work; agents take on what they are given | FR-LIF-007 (member or agent-role assignee; agent items are proposals) |
| The plan updates itself as code, tests and approvals land | FR-LIF-008 |
| Comments, review notes and mentions on designs, diffs and approvals | FR-LIF-010 |
| Same identity and scopes across Forge IDE, Extension, CLI and Web | FR-EXT-004, NFR-SEC-006 and the identity requirements |

## Genuinely new (proposed)

| Proposed ID | Requirement | Priority | Suggested phase | Why it is new |
|---|---|---|---|---|
| PM-NEW-1 | Milestones may carry a target date. The system shows a milestone as at risk when unfinished work items, open blockers or pending approvals remain on its dependency path. The risk is derived from recorded state, not forecast by a model, and the system states why. | Should | 7D, alongside FR-LIF-009 | SRS 0.3 has milestones but no dates or schedule risk. The film's opening line promises teams can "deliver on time". |
| PM-NEW-2 | A board view of work items grouped by state (for example Backlog, In progress, In review, Blocked), in addition to the filtered list. Moving a card requests the state change: the change still goes through FR-LIF-008, so dragging a card can never mark work done without the required evidence. | Should | 11A, extends FR-WAP-004 | FR-WAP-004 specifies filtered views but not a board. The film and the homepage workspace demo both show one. |
| PM-NEW-3 | A per-project activity feed of work-item revisions, assignments, approvals and run state changes. It shows only the entries the reader may see. | Could | 11A, extends FR-WAP-004 | Revisions exist (FR-LIF-007) but nothing specifies a readable feed. The film's Plan scene shows one. |

OD-16 (iteration planning, further trackers, email notifications) stays open. Nothing here decides
it.
