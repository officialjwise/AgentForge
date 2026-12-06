# ForgeSensor and ForgeForensics design direction

Status: Phase 0A, provisional, pending owner design review. Last updated 2026-12-06.

This document records how the ForgeSensor and ForgeForensics concept previews on the website are designed, the rules that keep them honest, and how the same design should carry into the real product surfaces in later phases. It covers FR-WEB-009 on the website and prepares the interface work for FR-SEN, FR-FOR, FR-EVD and FR-INV requirements in [SRS-AF-001](../srs/SRS-AF-001.md). Evidence semantics come from [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md). Reference handling is in the [reference study](reference-study.md).

Nothing in this document, and nothing on the website, means that ForgeSensor or ForgeForensics exists. In Phase 0A both are planned. Every view described in Section 2 shows synthetic data.

## 1. Purpose

AgentForge's differentiator is forensic readiness by design. The website has to show what that means without implying that any collection happens. Later, Forge Web, the CLI and the offline verifier have to show real evidence without overstating what it proves. One visual language should serve both, so that an investigator who learns the vocabulary from the concept previews reads the real product the same way.

## 2. What exists today (Phase 0A concept previews)

All four components live in [`apps/website/src/components/demos`](../../apps/website/src/components/demos/) and read fictional fixtures from [`src/content/forensics-demo.ts`](../../apps/website/src/content/forensics-demo.ts). They appear on the home page (evidence section) and on `/product/forensics`.

| Component | Labels shown | What it depicts |
| --- | --- | --- |
| `ForensicsShowcase` | (container) | Three tabs: Runtime sensor (ForgeSensor), Investigation (ForgeForensics), Provenance (evidence links) |
| `SensorConsole` | Concept preview, Simulated telemetry | One workspace on a fictional Linux ARM64 build node: event rate with sparkline, sequence gaps and drops, process ancestry for the workspace cgroup, network destinations with verdicts, hook status (four attached, one `unsupported`), BPF map usage and a scrolling event table with sequence numbers. A synthetic sequence gap appears in the stream |
| `InvestigationWorkbench` | Concept preview, Synthetic case | Case `CASE-0192` with a time window: source filters with counts, signature and coverage summary, a stacked time histogram with a hatched heartbeat gap, a record table (time, event, link status, tags, star), a detail pane (actor, source, sequence, hash, signature and key, link status, supporting evidence IDs), two hypotheses with support, contradiction and confidence, and a note that report export needs a signed manifest, a custody entry and case-scope approval |
| `EvidenceTimeline` | Illustrative demo | Seven linked events from task creation to staging deployment, one per layer: control plane, model gateway, runtime, Linux kernel (ForgeSensor), Git provider, CI and cloud audit; each link labeled `observed`, `corroborated`, `inferred` or `unknown` |

## 3. Information architecture for the real product

The real surfaces are built in later phases. This is the recommended structure, so that each phase builds toward the same layout.

### 3.1 ForgeSensor

| View | Content | Requirements | First phase |
| --- | --- | --- | --- |
| Collector list | Each enrolled collector: identity, version, binary digest, config version, host kernel and architecture, health, last heartbeat, last acknowledged sequence | FR-SEN-008, FR-SEN-012 | CLI in 1D; web in 11A |
| Collector detail | Hook table with status per hook, map usage, ring buffer drops, sequence gaps, spool depth, degraded-mode reason | FR-SEN-006, FR-SEN-008 | 1D, 11A |
| Workspace activity | Process ancestry for one allowlisted cgroup or workspace, selected file and connection metadata, linked run and task IDs | FR-SEN-010, FR-SEN-011 | 2C (CLI timeline), 11A |
| Event stream | Filterable table with sequence, boot ID, monotonic and UTC time, event type, workload identity | FR-SEN-006 | 11A |

### 3.2 ForgeForensics

| View | Content | Requirements | First phase |
| --- | --- | --- | --- |
| Verification report | Output of the offline verifier: canonical form, hashes, signatures, chains, checkpoints, manifests, each with pass or fail and the reason | FR-FOR-009 | 2C (CLI and JSON); rendered in 11A |
| Case list | Cases visible under the viewer's case scope, with status and legal hold | FR-INV-001 | 8B |
| Case workspace | The layout of `InvestigationWorkbench`: case header, sources and coverage, timeline with gaps, record table, record detail | FR-INV-001, FR-INV-002, FR-FOR-008 | 8B, 11A |
| Record detail | Every envelope field, with null shown as "unknown", hashes, signature and key ID, chain position, custody entries, derived records | FR-EVD-003 to FR-EVD-007, FR-FOR-006 | 8B |
| Provenance graph | Entities, activities and agents with typed edges and link status, supporting evidence IDs and method | FR-FOR-007 | 2C (data), 8B (UI) |
| Hypotheses | Each hypothesis with supporting and contradicting evidence IDs, gaps that could change it, confidence; written by people or by the read-only investigator agent with citations | FR-INV-003 | 8B |
| Custody log and export | Custody events; export request with redaction preview, manifest and approval | FR-FOR-006, FR-INV-004 | 8B |

## 4. Visual language

### 4.1 Base

- Use the shared tokens from [`packages/ui`](../../packages/ui/) (see the [brand guidelines](brand-guidelines.md#5-color)): graphite surfaces in dark, warm neutrals in light, hairline borders, the violet accent for focus and selection only.
- JetBrains Mono for every identifier, hash, sequence number, PID, address and timestamp, with tabular numerals so columns align. Inter for prose, labels and hypotheses.
- Dense but calm: tables and divided lists rather than cards, 12 to 13 px mono in tables, one accent at a time.
- Hashes are truncated in tables (`sha256:0c4e…19ab`) and shown in full, with a copy action, in the detail pane.

### 4.2 Status vocabularies

Each vocabulary is closed, always shown as text, and colored only as a secondary cue.

| Vocabulary | Values | Today |
| --- | --- | --- |
| Availability | `planned`, `in-development`, `available` | `StatusBadge`, every capability |
| Preview | "Concept preview", "Illustrative demo" | `PreviewLabel`, every mock UI |
| Simulated data | "Simulated telemetry", "Synthetic case" | `SimulatedBadge`, dashed ember border |
| Evidence link | `observed`, `corroborated`, `inferred`, `unknown` (ADR-0007) | `EvidenceTimeline`, `InvestigationWorkbench` |
| Hook status | `attached`, `unsupported` | `SensorConsole` |
| Destination verdict | `allowed`, `denied`, `observed` | `SensorConsole` |

**Decision for the link colors (applied by the main session on 2026-12-06).** The two previews disagreed during this review (`EvidenceTimeline` showed observed in green and corroborated in blue; `InvestigationWorkbench` the reverse). Both now use one mapping:

| Link | Color token | Line style in graphs | Why |
| --- | --- | --- | --- |
| `corroborated` | success | Double solid line | Strongest: independent sources agree |
| `observed` | info | Solid line | Directly recorded by one source |
| `inferred` | warning | Dashed line | Derived by a method; time proximity alone can never exceed this (ADR-0007) |
| `unknown` | muted text, neutral border | Dotted line | Not established |

The line styles make the distinction visible without color, which matters for color-vision deficiency and for printed reports.

**Extend the hook vocabulary** before real data appears. A real collector needs `attached`, `failed`, `unsupported`, `not verified` and `degraded` (FR-SEN-008), and the lab results in the root [`CLAUDE.md`](../../CLAUDE.md) show why: a kernel can report a program type as supported without that proving it works.

**Name the source of every verdict.** ForgeSensor observes; it does not enforce. A `denied` connection in a real view must say which component denied it (for example the runtime egress policy) and that the sensor observed the attempt.

### 4.3 Evidence-source colors

The previews give each source a fixed color: agent runtime `#9b8cff`, ForgeSensor `#4fc3e0`, Git provider `#5fcf8f`, CI `#e0b25a`, cloud audit `#ef86ae`. Measured on 2026-12-06 against the five token surfaces:

| Theme | Contrast range | Meets 3:1 non-text? |
| --- | --- | --- |
| Dark | 6.07 to 10.25 | Yes |
| Light | 1.56 to 2.77 | No |

They are hard-coded in the fixture module, not tokens. Color is supplementary today (each record names its source in text and the histogram is hidden from assistive technology and summarized in text), but a sighted user comparing histogram bars depends on it.

Recommendation: move them into `packages/ui` as `--af-color-source-*` tokens with a separate light set, and test them at 3:1 against every surface. Candidate light values computed on 2026-12-06, not yet applied or reviewed for color-vision distinguishability: agent `#6a5ae0` (4.06 to 5.06), sensor `#0e7c93` (3.90 to 4.86), Git `#1f8048` (3.98 to 4.95), CI `#9a6400` (4.02 to 5.00), cloud `#c03b74` (4.09 to 5.10).

Applied by the main session on 2026-12-06: the five colors are now per-theme tokens in `packages/ui` with these light values, and `packages/ui/test/tokens.test.ts` checks each at 3:1 or more against every surface in both themes. Color-vision distinguishability is still unreviewed.

### 4.4 Patterns that carry meaning

| Pattern | Rule |
| --- | --- |
| Gaps are drawn | Sequence gaps and missing heartbeats appear as hatched bars in timelines and as warning rows in event tables. A gap indicates possible omission; it never proves what was lost, and the label says so |
| Null is "unknown" | An empty field renders as the word "unknown" in muted text, never as a blank, a dash or a guessed value (FR-EVD-007) |
| Time has uncertainty | Real views show UTC time with its uncertainty and clock source, and order events partially when uncertainty overlaps (FR-EVD-004, FR-FOR-008). The previews show a single time only; this is the main gap to close before real data |
| Hypotheses stay separate | Hypotheses sit in their own panel with supporting evidence IDs, what does not support them, what a gap could change, and a confidence word. They are never merged into the record table |
| Agent claims are marked | Records that come only from an agent carry an "agent claim" tag until corroborated, as in the preview |
| Signatures are specific | Show "valid", "invalid" or "not checked" with the key ID; never a generic "verified" badge |

## 5. Honesty rules

These rules are binding for the website now and for the product later.

1. Every forensic or sensor view on the website shows both a `PreviewLabel` and a `SimulatedBadge` ("Simulated telemetry" or "Synthetic case"), visible without interaction.
2. The surrounding copy states that the website collects no telemetry and no forensic evidence, and that every record shown is synthetic (FR-WEB-009).
3. Fixture names stay obviously fictional (`acme`, `build-07`, `run_9c17`, `CASE-0192`). Fixture dates and times are examples; the labels, not the dates, carry the message that the case is synthetic.
4. No real collection is depicted as available until Phase 1 has repository-specific live evidence from the authorized local Linux lab, and no integrity or verification claim until Phase 2 evidence exists. Until then the website keeps these capabilities at `planned`.
5. In the product, mock and synthetic sources stay marked on every record (FR-SEN-003), and a degraded collector is shown as degraded, never filled in with synthetic events (FR-SEN-008).
6. No view claims legal admissibility, complete coverage or perfect attribution (FR-INV-004). Coverage limits are linked from every case and report.

## 6. Carry-forward by phase

| Phase | What to reuse | What to add |
| --- | --- | --- |
| 1B to 1D (sensor) | Hook and map vocabulary, sequence-gap display, for CLI and log output | `failed`, `not verified`, `degraded` hook states; collector identity block |
| 2C (provenance, timeline, offline verifier) | Link-status vocabulary and line styles, gap pattern, null-as-unknown | Verification report format with per-check pass or fail; partial ordering with uncertainty in the timeline output |
| 8A and 8B (findings, cases, forensic agent, reports) | `InvestigationWorkbench` layout, hypothesis panel, custody and export note | Case scope and legal hold in the header, citation links from agent summaries to evidence IDs, redaction preview on export |
| 11A (shared design system and Forge Web) | Status badges and chips promoted into the shared library (see the [component inventory](component-inventory.md#11-phase-11a-promotion-candidates)) | Source-color tokens, the unified link-status chip, real data states (loading, empty, partial, error) instead of scripted stories |

## 7. References

Daniel named Tetragon, Isovalent and Grafana Hubble material for runtime observability, and Autopsy, Timesketch, Velociraptor, TRACE and Magnet Forensics for investigation. None of these pages could be loaded in this session; the [reference study](reference-study.md#3-reachability-record-2026-12-06) records the attempts. They informed only general category patterns (a KPI strip above a process and connection view; case-centred timelines with filters and tagging), and nothing was copied. The AgentForge identity in these views is its own: the honesty labels, the four-value link status, drawn gaps and separate hypotheses are not taken from any reference.

## 8. Decisions recommended to the owner

| Decision | Recommendation |
| --- | --- |
| Link-status color mapping | Adopt Section 4.2 and change `EvidenceTimeline` to match |
| Source colors | Tokenize with a light set tested at 3:1 (Section 4.3) |
| Time uncertainty in the previews | Add an uncertainty marker to one record in `InvestigationWorkbench` in Phase 14A, so the website shows the concept before the product does |
| Verdict wording | Rename the sensor console column to show who decided, for example "egress policy: denied, observed by sensor" |
