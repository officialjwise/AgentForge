import type {
  Agent,
  Change,
  Conversation,
  Environment,
  OutputLine,
  Project,
  Repository,
  Review,
  Task,
  TestRun,
} from "@/preview/types";
import { D, H, ago } from "./time";

export const MODEL_PROFILES = [
  { id: "anthropic-balanced", label: "Anthropic · balanced (sample profile)" },
  { id: "anthropic-deep", label: "Anthropic · deep reasoning (sample profile)" },
  { id: "google-balanced", label: "Google · balanced (sample profile)" },
] as const;

export const projects: Project[] = [
  { id: "p-inv", orgId: "org-northwind", slug: "inventory-sync", name: "Warehouse inventory synchronisation and demand forecasting", description: "Keeps stock levels in step across three sample warehouses and forecasts reorder points.", status: "active", visibility: "organization", ownerId: "u-ada", createdAt: ago(300 * D), updatedAt: ago(18) },
  { id: "p-billing", orgId: "org-northwind", slug: "billing-portal", name: "Billing portal", description: "Customer-facing invoices and account pages.", status: "needs-attention", visibility: "organization", ownerId: "u-kwame", createdAt: ago(250 * D), updatedAt: ago(3 * H) },
  { id: "p-pipeline", orgId: "org-northwind", slug: "data-pipeline", name: "Data pipeline", description: "Nightly ingestion and deduplication jobs.", status: "needs-attention", visibility: "private", ownerId: "u-kwame", createdAt: ago(240 * D), updatedAt: ago(2 * H) },
  { id: "p-mobile", orgId: "org-northwind", slug: "mobile-checkout", name: "Mobile checkout", description: "Checkout flow for the sample mobile app.", status: "active", visibility: "organization", ownerId: "u-tomas", createdAt: ago(200 * D), updatedAt: ago(2 * D) },
  { id: "p-design", orgId: "org-northwind", slug: "design-system", name: "Design system", description: "Tokens and components shared by every Northwind product.", status: "active", visibility: "organization", ownerId: "u-tomas", createdAt: ago(180 * D), updatedAt: ago(3 * D) },
  { id: "p-docs", orgId: "org-northwind", slug: "docs-site", name: "Customer documentation site", description: "Public help centre (sample).", status: "active", visibility: "organization", ownerId: "u-chidi", createdAt: ago(60 * D), updatedAt: ago(8 * D) },
  { id: "p-legacy", orgId: "org-northwind", slug: "legacy-importer", name: "Legacy order importer", description: "Retired importer kept for reference.", status: "archived", visibility: "private", ownerId: "u-kwame", createdAt: ago(390 * D), updatedAt: ago(70 * D) },
  { id: "p-h-site", orgId: "org-harbor", slug: "studio-site", name: "Studio website", description: "Portfolio site for Harbor & Pine (sample).", status: "active", visibility: "organization", ownerId: "u-mei", createdAt: ago(200 * D), updatedAt: ago(1 * D) },
  { id: "p-h-booking", orgId: "org-harbor", slug: "booking-service", name: "Booking service", description: "Client booking and reminders.", status: "active", visibility: "organization", ownerId: "u-jonas", createdAt: ago(150 * D), updatedAt: ago(4 * H) },
  { id: "p-o-fleet", orgId: "org-orbit", slug: "fleet-tracker", name: "Fleet tracker", description: "Vehicle positions for the sample fleet.", status: "active", visibility: "organization", ownerId: "u-ravi", createdAt: ago(280 * D), updatedAt: ago(1 * D) },
  { id: "p-o-routes", orgId: "org-orbit", slug: "route-optimiser", name: "Route optimiser", description: "Daily route planning.", status: "active", visibility: "organization", ownerId: "u-ravi", createdAt: ago(250 * D), updatedAt: ago(6 * H) },
];

export const stressProject: Project = {
  id: "p-stress",
  orgId: "org-northwind",
  slug: "emea-crm-modernisation-programme",
  name: "Northwind enterprise-wide customer relationship management modernisation programme for Europe, Middle East and Africa regional operations including legacy data migration",
  description: "Stress case for long values: a very long name, a long identifier and a long description that must wrap or truncate without breaking any layout in the workspace preview.",
  status: "needs-attention",
  visibility: "private",
  ownerId: "u-zoe",
  createdAt: ago(10 * D),
  updatedAt: ago(40),
};

const sha = (seed: string) => seed.padEnd(40, "0").slice(0, 40);

export const repositories: Repository[] = [
  {
    id: "r-inv", orgId: "org-northwind", projectId: "p-inv", fullName: "northwind/inventory-sync", provider: "github", language: "TypeScript", defaultBranch: "main",
    connection: "connected", connectionDetail: "Synced through the GitHub App.", lastSyncAt: ago(4),
    branches: [
      { name: "main", headSha: sha("4f1c2ab9e0"), updatedAt: ago(5 * H), ahead: 0, behind: 0, protected: true },
      { name: "feat/sync-retry", headSha: sha("9a7e310c55"), updatedAt: ago(18), ahead: 3, behind: 0, protected: false },
      { name: "release/1.8", headSha: sha("b2d94e1f07"), updatedAt: ago(5 * H), ahead: 0, behind: 2, protected: true },
    ],
  },
  {
    id: "r-forecast", orgId: "org-northwind", projectId: "p-inv", fullName: "northwind/forecast-models", provider: "github", language: "Python", defaultBranch: "main",
    connection: "connected", connectionDetail: "Synced through the GitHub App.", lastSyncAt: ago(11),
    branches: [
      { name: "main", headSha: sha("77c01d9e2a"), updatedAt: ago(1 * D), ahead: 0, behind: 0, protected: true },
      { name: "fix/forecast-rounding", headSha: sha("3e5f8a11bc"), updatedAt: ago(40), ahead: 1, behind: 0, protected: false },
    ],
  },
  {
    id: "r-billing", orgId: "org-northwind", projectId: "p-billing", fullName: "northwind/billing-portal", provider: "github", language: "TypeScript", defaultBranch: "main",
    connection: "connected", connectionDetail: "Synced through the GitHub App.", lastSyncAt: ago(30),
    branches: [
      { name: "main", headSha: sha("c0ffee1234"), updatedAt: ago(2 * D), ahead: 0, behind: 0, protected: true },
      { name: "chore/deps-dec", headSha: sha("d15ea5e001"), updatedAt: ago(9 * H), ahead: 1, behind: 4, protected: false },
    ],
  },
  {
    id: "r-pipeline", orgId: "org-northwind", projectId: "p-pipeline", fullName: "northwind/data-pipeline", provider: "github", language: "Go", defaultBranch: "main",
    connection: "not_connected", connectionDetail: "Disconnected by Kwame Mensah. Agents cannot read or change this repository until it is reconnected.", lastSyncAt: ago(6 * D),
    branches: [{ name: "main", headSha: sha("ab12cd34ef"), updatedAt: ago(6 * D), ahead: 0, behind: 0, protected: true }],
  },
  {
    id: "r-mobile", orgId: "org-northwind", projectId: "p-mobile", fullName: "northwind/mobile-checkout", provider: "github", language: "Kotlin", defaultBranch: "main",
    connection: "error", connectionDetail: "The installation token expired. Reconnect to resume sync.", lastSyncAt: ago(2 * D),
    branches: [{ name: "main", headSha: sha("feedc0de99"), updatedAt: ago(2 * D), ahead: 0, behind: 0, protected: true }],
  },
  {
    id: "r-design", orgId: "org-northwind", projectId: "p-design", fullName: "northwind/design-system", provider: "github", language: "TypeScript", defaultBranch: "main",
    connection: "connected", connectionDetail: "Synced through the GitHub App.", lastSyncAt: ago(2 * H),
    branches: [{ name: "main", headSha: sha("5eed5eed01"), updatedAt: ago(3 * D), ahead: 0, behind: 0, protected: true }],
  },
  {
    id: "r-docs", orgId: "org-northwind", projectId: "p-docs", fullName: "northwind/docs-site", provider: "github", language: "MDX", defaultBranch: "main",
    connection: "pending", connectionDetail: "Waiting for an organization owner to approve the GitHub App installation.", lastSyncAt: null,
    branches: [],
  },
  {
    id: "r-h-site", orgId: "org-harbor", projectId: "p-h-site", fullName: "harbor-pine/studio-site", provider: "github", language: "TypeScript", defaultBranch: "main",
    connection: "connected", connectionDetail: "Synced through the GitHub App.", lastSyncAt: ago(1 * H),
    branches: [{ name: "main", headSha: sha("a1b2c3d4e5"), updatedAt: ago(1 * D), ahead: 0, behind: 0, protected: true }],
  },
  {
    id: "r-h-booking", orgId: "org-harbor", projectId: "p-h-booking", fullName: "harbor-pine/booking-service", provider: "github", language: "TypeScript", defaultBranch: "main",
    connection: "connected", connectionDetail: "Synced through the GitHub App.", lastSyncAt: ago(4 * H),
    branches: [
      { name: "main", headSha: sha("0badc0ffee"), updatedAt: ago(4 * H), ahead: 0, behind: 0, protected: true },
      { name: "feat/confirmation-email", headSha: sha("e1e2e3e4e5"), updatedAt: ago(5 * H), ahead: 2, behind: 0, protected: false },
    ],
  },
  {
    id: "r-o-routes", orgId: "org-orbit", projectId: "p-o-routes", fullName: "orbit-freight/route-optimiser", provider: "github", language: "Rust", defaultBranch: "main",
    connection: "connected", connectionDetail: "Synced through the GitHub App.", lastSyncAt: ago(6 * H),
    branches: [{ name: "main", headSha: sha("f0f0f0f0f0"), updatedAt: ago(6 * H), ahead: 0, behind: 0, protected: true }],
  },
];

export const agents: Agent[] = [
  { id: "software-engineer", name: "Software engineer", summary: "Implements scoped changes with tests in an isolated workspace and branch.", responsibilities: ["Implement frontend, backend and native changes", "Write and run tests", "Open a reviewable change"], authority: "Scoped workspace and branch. Cannot merge, deploy or approve its own work.", tools: ["Workspace files", "Code search", "Test runner", "Git (branch only)"], defaultModel: "anthropic-balanced", availability: "first_runtime", phase: "Phase 6" },
  { id: "code-reviewer", name: "Code reviewer", summary: "Reviews changes for correctness, maintainability and performance.", responsibilities: ["Read diffs and context", "Suggest review comments"], authority: "Read-only by default. Suggestions only; a human decides.", tools: ["Workspace files (read)", "Code search"], defaultModel: "anthropic-deep", availability: "later_phase", phase: "Phase 7" },
  { id: "qa", name: "QA", summary: "Reproduces issues and verifies acceptance criteria.", responsibilities: ["Write tests", "Reproduce reported issues", "Verify acceptance"], authority: "Test workspace only. No production writes.", tools: ["Test runner", "Browser (isolated)"], defaultModel: "anthropic-balanced", availability: "later_phase", phase: "Phase 7" },
  { id: "architect", name: "Architect", summary: "Drafts system, data and API designs with trade-offs.", responsibilities: ["Architecture views", "API and event contracts", "ADRs"], authority: "Draft only. Needs your approval before anything is built.", tools: ["Workspace files (read)", "Artifacts"], defaultModel: "anthropic-deep", availability: "later_phase", phase: "Phase 7" },
  { id: "product-analyst", name: "Product analyst", summary: "Turns an idea into a requirements brief and backlog.", responsibilities: ["Discovery questions", "Requirements", "Traceability"], authority: "Draft only.", tools: ["Artifacts"], defaultModel: "anthropic-balanced", availability: "later_phase", phase: "Phase 7" },
  { id: "ui-ux", name: "UI/UX designer", summary: "Designs flows, wireframes and safe previews.", responsibilities: ["User journeys", "Wireframes", "Design tokens"], authority: "Draft only. Previews run in a sandboxed origin.", tools: ["Artifacts", "Preview renderer"], defaultModel: "google-balanced", availability: "later_phase", phase: "Phase 7" },
  { id: "security", name: "Security", summary: "Threat models and authorized scans within an explicit scope.", responsibilities: ["Threat modelling", "Dependency review", "Authorized scans"], authority: "Explicit authorized scope only. No external targets.", tools: ["Scanners (via adapters)", "Workspace files (read)"], defaultModel: "anthropic-deep", availability: "later_phase", phase: "Phase 8" },
  { id: "devops", name: "DevOps / SRE", summary: "Plans infrastructure, builds, deployments and rollbacks.", responsibilities: ["Deployment plans", "Rollback plans", "Cost estimates"], authority: "Short-lived environment grants, each with approval.", tools: ["Build", "Deploy plans"], defaultModel: "anthropic-balanced", availability: "later_phase", phase: "Phase 9" },
  { id: "forensic-investigator", name: "Forensic investigator", summary: "Queries evidence and reconstructs timelines for a case.", responsibilities: ["Evidence queries", "Timelines", "Reports with uncertainty"], authority: "Read-only case scope. Export needs approval. Never edits evidence.", tools: ["Evidence (read, case-scoped)"], defaultModel: "anthropic-deep", availability: "later_phase", phase: "Phase 8" },
];

const out = (minutesAgo: number, kind: OutputLine["kind"], text: string): OutputLine => ({ at: ago(minutesAgo), kind, text });

export const tasks: Task[] = [
  {
    id: "t-142", orgId: "org-northwind", projectId: "p-inv", repoId: "r-inv", branch: "feat/sync-retry",
    title: "Add retry with backoff to the warehouse sync client",
    prompt: "The warehouse sync client gives up after the first timeout. Add retries with exponential backoff and jitter, capped at 30 seconds, and cover it with unit tests.",
    agentId: "software-engineer", model: "anthropic-balanced", effort: "high", permissionMode: "edit", status: "completed",
    createdBy: "u-ada", createdAt: ago(52), updatedAt: ago(18), attempt: 1, conversationId: "c-142", changeId: "ch-88", testRunIds: ["tr-301", "tr-302"],
    evidenceIds: ["ev-1001", "ev-1002", "ev-1003", "ev-1004"], usage: { inputTokens: 184_200, outputTokens: 12_850 },
    steps: [
      { label: "Plan the change", status: "done", detail: "3 files, 1 new module" },
      { label: "Inspect the sync client and its tests", status: "done" },
      { label: "Edit the retry policy", status: "done", detail: "src/sync/retry.ts, src/sync/client.ts" },
      { label: "Run unit tests", status: "done", detail: "1 failure: jitter above the cap" },
      { label: "Fix the jitter bound", status: "done" },
      { label: "Rerun unit tests", status: "done", detail: "48 passed" },
      { label: "Open change CH-88 for review", status: "done" },
    ],
    output: [
      out(51, "plan", "Plan: add a retry module with exponential backoff and full jitter; use it from the sync client; add unit tests."),
      out(49, "tool", "read src/sync/client.ts (214 lines)"),
      out(48, "tool", "search \"fetchStockLevels\" → 3 matches"),
      out(44, "tool", "create src/sync/retry.ts"),
      out(43, "tool", "edit src/sync/client.ts (+9 −3)"),
      out(41, "tool", "create test/sync/retry.test.ts"),
      out(35, "tool", "run tests: sync"),
      out(31, "output", "✗ retry › caps jitter at the maximum delay: expected 31250 to be ≤ 30000"),
      out(30, "plan", "The jitter is added after the cap. Apply the cap after jitter."),
      out(28, "tool", "edit src/sync/retry.ts (+1 −1)"),
      out(24, "tool", "run tests: sync"),
      out(22, "output", "✓ 48 passed (sync/retry, sync/client)"),
      out(18, "result", "Opened change CH-88 on feat/sync-retry. Ready for review."),
    ],
  },
  {
    id: "t-145", orgId: "org-northwind", projectId: "p-inv", repoId: "r-forecast", branch: "fix/forecast-rounding",
    title: "Investigate the flaky forecast rounding test", prompt: "test_reorder_point_rounding fails about one run in ten. Find out why and propose a fix.",
    agentId: "software-engineer", model: "anthropic-balanced", effort: "medium", permissionMode: "plan", status: "running",
    createdBy: "u-kwame", createdAt: ago(40), updatedAt: ago(3), attempt: 1, conversationId: "c-145", changeId: null, testRunIds: [], evidenceIds: [], usage: { inputTokens: 61_400, outputTokens: 2_100 },
    steps: [
      { label: "Plan the investigation", status: "done" },
      { label: "Reproduce the failure", status: "active", detail: "Run 14 of 50" },
      { label: "Propose a fix", status: "pending" },
    ],
    output: [out(39, "plan", "Plan: run the test 50 times with a fixed seed sweep; compare failing seeds."), out(30, "tool", "run tests: test_reorder_point_rounding × 50"), out(3, "output", "Run 14 of 50: 1 failure so far (seed 7731)")],
  },
  {
    id: "t-139", orgId: "org-northwind", projectId: "p-inv", repoId: "r-inv", branch: null,
    title: "Draft the API contract for stock reservations", prompt: "Propose a REST contract for reserving stock across warehouses, with idempotency and expiry.",
    agentId: "architect", model: "anthropic-deep", effort: "high", permissionMode: "plan", status: "awaiting_approval",
    createdBy: "u-ada", createdAt: ago(4 * H), updatedAt: ago(3 * H), attempt: 1, conversationId: "c-139", changeId: null, testRunIds: [], evidenceIds: [], usage: { inputTokens: 40_900, outputTokens: 6_700 },
    steps: [
      { label: "Gather requirements", status: "done" },
      { label: "Draft the contract", status: "done" },
      { label: "Your approval of the draft", status: "active", detail: "Waiting for you" },
    ],
    output: [out(4 * H - 5, "plan", "Plan: three endpoints (create, confirm, release), Idempotency-Key header, 15-minute hold."), out(3 * H, "result", "Draft ready: docs/api/stock-reservations.md (not written until you approve).")],
  },
  {
    id: "t-137", orgId: "org-northwind", projectId: "p-billing", repoId: "r-billing", branch: "chore/deps-dec",
    title: "Upgrade billing portal dependencies", prompt: "Upgrade the December dependency batch and keep the test suite green.",
    agentId: "software-engineer", model: "anthropic-balanced", effort: "medium", permissionMode: "edit", status: "failed",
    createdBy: "u-kwame", createdAt: ago(10 * H), updatedAt: ago(9 * H), attempt: 2, conversationId: "c-137", changeId: "ch-86", testRunIds: ["tr-298"], evidenceIds: [], usage: { inputTokens: 98_000, outputTokens: 7_400 },
    steps: [
      { label: "Upgrade dependencies", status: "done" },
      { label: "Run unit tests", status: "failed", detail: "2 failures in invoice formatting" },
      { label: "Fix failures", status: "skipped", detail: "Stopped: step budget reached" },
    ],
    output: [out(10 * H - 2, "tool", "update 14 packages"), out(9 * H + 20, "output", "✗ 2 failed in invoices/format"), out(9 * H, "result", "Stopped: the step budget for this run was reached. Retry with a higher budget or fix manually.")],
  },
  {
    id: "t-131", orgId: "org-northwind", projectId: "p-mobile", repoId: "r-mobile", branch: null,
    title: "Add validation to the checkout address form", prompt: "Validate postcode and phone number formats on the address step.",
    agentId: "software-engineer", model: "google-balanced", effort: "low", permissionMode: "edit", status: "cancelled",
    createdBy: "u-tomas", createdAt: ago(2 * D), updatedAt: ago(2 * D - 30), attempt: 1, conversationId: "c-131", changeId: null, testRunIds: [], evidenceIds: [], usage: { inputTokens: 12_000, outputTokens: 900 },
    steps: [{ label: "Plan the change", status: "done" }, { label: "Edit the form", status: "skipped", detail: "Cancelled by Tomás Herrera" }],
    output: [out(2 * D - 30, "note", "Cancelled by Tomás Herrera before any file was changed.")],
  },
  {
    id: "t-128", orgId: "org-northwind", projectId: "p-pipeline", repoId: "r-pipeline", branch: null,
    title: "Generate tests for pipeline deduplication", prompt: "Add table-driven tests for the deduplication stage.",
    agentId: "software-engineer", model: "anthropic-balanced", effort: "medium", permissionMode: "ask", status: "needs_attention",
    createdBy: "u-chidi", createdAt: ago(6 * D), updatedAt: ago(6 * D - 10), attempt: 1, conversationId: "c-128", changeId: null, testRunIds: [], evidenceIds: [], usage: { inputTokens: 5_200, outputTokens: 300 },
    steps: [{ label: "Read the repository", status: "failed", detail: "Repository disconnected" }],
    output: [out(6 * D - 10, "note", "Needs attention: northwind/data-pipeline is not connected, so the agent cannot read it.")],
  },
  {
    id: "t-201", orgId: "org-harbor", projectId: "p-h-booking", repoId: "r-h-booking", branch: "feat/confirmation-email",
    title: "Add a booking confirmation email template", prompt: "Create the confirmation email template and its rendering test.",
    agentId: "software-engineer", model: "anthropic-balanced", effort: "medium", permissionMode: "edit", status: "completed",
    createdBy: "u-mei", createdAt: ago(5 * H), updatedAt: ago(4 * H), attempt: 1, conversationId: "c-201", changeId: null, testRunIds: [], evidenceIds: [], usage: { inputTokens: 33_000, outputTokens: 4_100 },
    steps: [{ label: "Create the template", status: "done" }, { label: "Run rendering test", status: "done", detail: "3 passed" }],
    output: [out(4 * H, "result", "Template added on feat/confirmation-email.")],
  },
  {
    id: "t-301", orgId: "org-orbit", projectId: "p-o-routes", repoId: "r-o-routes", branch: null,
    title: "Benchmark the route optimiser", prompt: "Measure solve time on the three sample route sets.",
    agentId: "software-engineer", model: "anthropic-balanced", effort: "medium", permissionMode: "plan", status: "queued",
    createdBy: "u-ravi", createdAt: ago(6 * H), updatedAt: ago(6 * H), attempt: 1, conversationId: "c-301", changeId: null, testRunIds: [], evidenceIds: [], usage: { inputTokens: 0, outputTokens: 0 },
    steps: [{ label: "Waiting for a runner", status: "pending" }], output: [],
  },
];

export const conversations: Conversation[] = [
  {
    id: "c-142", orgId: "org-northwind", projectId: "p-inv", taskId: "t-142", title: "Retry with backoff for the sync client", updatedAt: ago(18),
    messages: [
      { id: "m1", author: "user", authorName: "Ada Example", at: ago(52), kind: "text", body: "The warehouse sync client gives up after the first timeout. Add retries with exponential backoff and jitter, capped at 30 seconds, and cover it with unit tests." },
      { id: "m2", author: "agent", authorName: "Software engineer agent", at: ago(51), kind: "plan", body: "Plan:\n1. Add src/sync/retry.ts with exponential backoff and full jitter.\n2. Use it in fetchStockLevels and pushAdjustments.\n3. Add unit tests for the delay schedule, the cap and the give-up path.\nFiles I expect to change: src/sync/client.ts, src/sync/retry.ts (new), test/sync/retry.test.ts (new)." },
      { id: "m3", author: "agent", authorName: "Software engineer agent", at: ago(50), kind: "approval", body: "Approve edits to 3 files on feat/sync-retry? No other file will be written." },
      { id: "m4", author: "user", authorName: "Ada Example", at: ago(46), kind: "text", body: "Approved. Keep the public API of the client unchanged." },
      { id: "m5", author: "agent", authorName: "Software engineer agent", at: ago(30), kind: "text", body: "The first test run found the jitter could exceed the cap (31 250 ms). I now apply the cap after jitter and reran the tests." },
      { id: "m6", author: "agent", authorName: "Software engineer agent", at: ago(18), kind: "result", body: "Done. 48 tests pass. Change CH-88 is open for review; the public API of the client is unchanged.", links: [{ label: "Change CH-88", href: "/changes/ch-88" }, { label: "Review R-51", href: "/reviews/r-51" }, { label: "Test run TR-302", href: "/tests/tr-302" }, { label: "Evidence for T-142", href: "/evidence?task=t-142" }] },
    ],
  },
  {
    id: "c-145", orgId: "org-northwind", projectId: "p-inv", taskId: "t-145", title: "Flaky forecast rounding test", updatedAt: ago(3),
    messages: [
      { id: "m1", author: "user", authorName: "Kwame Mensah", at: ago(40), kind: "text", body: "test_reorder_point_rounding fails about one run in ten. Find out why and propose a fix." },
      { id: "m2", author: "agent", authorName: "Software engineer agent", at: ago(39), kind: "plan", body: "Plan: run the test 50 times with a seed sweep, compare failing seeds, then propose a fix. Plan mode: I will not edit files." },
    ],
  },
  {
    id: "c-139", orgId: "org-northwind", projectId: "p-inv", taskId: "t-139", title: "Stock reservation API contract", updatedAt: ago(3 * H),
    messages: [
      { id: "m1", author: "user", authorName: "Ada Example", at: ago(4 * H), kind: "text", body: "Propose a REST contract for reserving stock across warehouses, with idempotency and expiry." },
      { id: "m2", author: "agent", authorName: "Architect agent", at: ago(3 * H), kind: "approval", body: "Draft ready: three endpoints with an Idempotency-Key header and a 15-minute hold. Approve to write docs/api/stock-reservations.md." },
    ],
  },
  {
    id: "c-137", orgId: "org-northwind", projectId: "p-billing", taskId: "t-137", title: "December dependency upgrade", updatedAt: ago(9 * H),
    messages: [
      { id: "m1", author: "user", authorName: "Kwame Mensah", at: ago(10 * H), kind: "text", body: "Upgrade the December dependency batch and keep the test suite green." },
      { id: "m2", author: "agent", authorName: "Software engineer agent", at: ago(9 * H), kind: "result", body: "Stopped: the step budget was reached with 2 failing tests in invoices/format.", links: [{ label: "Test run TR-298", href: "/tests/tr-298" }, { label: "Change CH-86", href: "/changes/ch-86" }] },
    ],
  },
  { id: "c-131", orgId: "org-northwind", projectId: "p-mobile", taskId: "t-131", title: "Checkout address validation", updatedAt: ago(2 * D), messages: [{ id: "m1", author: "user", authorName: "Tomás Herrera", at: ago(2 * D), kind: "text", body: "Validate postcode and phone number formats on the address step." }, { id: "m2", author: "system", authorName: "AgentForge", at: ago(2 * D - 30), kind: "text", body: "Task cancelled before any file was changed." }] },
  { id: "c-128", orgId: "org-northwind", projectId: "p-pipeline", taskId: "t-128", title: "Deduplication tests", updatedAt: ago(6 * D), messages: [{ id: "m1", author: "user", authorName: "Chidi Okafor", at: ago(6 * D), kind: "text", body: "Add table-driven tests for the deduplication stage." }, { id: "m2", author: "system", authorName: "AgentForge", at: ago(6 * D - 10), kind: "text", body: "The repository is not connected, so the agent cannot read it. Reconnect it, then retry." }] },
  { id: "c-ideas", orgId: "org-northwind", projectId: "p-design", taskId: null, title: "Dark-mode contrast questions", updatedAt: ago(3 * D), messages: [{ id: "m1", author: "user", authorName: "Tomás Herrera", at: ago(3 * D), kind: "text", body: "Which of our tokens fail AA on the new graphite surface?" }, { id: "m2", author: "agent", authorName: "Software engineer agent", at: ago(3 * D - 5), kind: "text", body: "Two pairs fall below 4.5:1: muted text on surface-3 and the warning badge on surface-2. Ask mode: I made no changes." }] },
  { id: "c-201", orgId: "org-harbor", projectId: "p-h-booking", taskId: "t-201", title: "Confirmation email template", updatedAt: ago(4 * H), messages: [{ id: "m1", author: "user", authorName: "Mei Lin", at: ago(5 * H), kind: "text", body: "Create the confirmation email template and its rendering test." }, { id: "m2", author: "agent", authorName: "Software engineer agent", at: ago(4 * H), kind: "result", body: "Template added; 3 rendering tests pass." }] },
  { id: "c-301", orgId: "org-orbit", projectId: "p-o-routes", taskId: "t-301", title: "Route optimiser benchmark", updatedAt: ago(6 * H), messages: [{ id: "m1", author: "user", authorName: "Ravi Shankar", at: ago(6 * H), kind: "text", body: "Measure solve time on the three sample route sets." }] },
];

const ctx = (o: number, n: number, text: string) => ({ kind: "context" as const, old: o, new: n, text });
const add = (n: number, text: string) => ({ kind: "add" as const, old: null, new: n, text });
const del = (o: number, text: string) => ({ kind: "del" as const, old: o, new: null, text });

export const changes: Change[] = [
  {
    id: "ch-88", orgId: "org-northwind", projectId: "p-inv", repoId: "r-inv", taskId: "t-142", title: "Retry warehouse sync calls with capped exponential backoff",
    branch: "feat/sync-retry", base: "main", status: "open", author: "Software engineer agent (for Ada Example)", createdAt: ago(18), reviewId: "r-51", testRunIds: ["tr-301", "tr-302"],
    files: [
      {
        path: "src/sync/retry.ts", status: "added", additions: 18, deletions: 0,
        hunks: [{ header: "@@ -0,0 +1,18 @@", lines: [
          add(1, "export interface RetryPolicy {"), add(2, "  attempts: number;"), add(3, "  baseDelayMs: number;"), add(4, "  maxDelayMs: number;"), add(5, "}"), add(6, ""),
          add(7, "/** Full jitter, then the cap: the delay never exceeds maxDelayMs. */"),
          add(8, "export function delayFor(attempt: number, policy: RetryPolicy, random = Math.random): number {"),
          add(9, "  const exponential = policy.baseDelayMs * 2 ** attempt;"),
          add(10, "  return Math.min(policy.maxDelayMs, Math.round(random() * exponential));"),
          add(11, "}"), add(12, ""),
          add(13, "export const defaultPolicy: RetryPolicy = {"), add(14, "  attempts: 5,"), add(15, "  baseDelayMs: 500,"), add(16, "  maxDelayMs: 30_000,"), add(17, "};"), add(18, ""),
        ] }],
      },
      {
        path: "src/sync/client.ts", status: "modified", additions: 9, deletions: 3,
        hunks: [
          { header: "@@ -1,6 +1,7 @@", lines: [ctx(1, 1, 'import { request } from "./http";'), add(2, 'import { defaultPolicy, delayFor } from "./retry";'), ctx(2, 3, 'import type { StockLevel } from "./types";'), ctx(3, 4, ""), ctx(4, 5, "export class SyncClient {"), ctx(5, 6, "  constructor(private readonly baseUrl: string) {}"), ctx(6, 7, "")] },
          { header: "@@ -41,9 +42,15 @@ export class SyncClient {", lines: [
            ctx(41, 42, "  async fetchStockLevels(warehouse: string): Promise<StockLevel[]> {"),
            del(42, "    const response = await request(`${this.baseUrl}/stock/${warehouse}`);"),
            del(43, "    if (!response.ok) throw new SyncError(response.status);"),
            del(44, "    return response.json();"),
            add(43, "    for (let attempt = 0; ; attempt++) {"),
            add(44, "      const response = await request(`${this.baseUrl}/stock/${warehouse}`);"),
            add(45, "      if (response.ok) return response.json();"),
            add(46, "      if (!isRetryable(response.status) || attempt + 1 >= defaultPolicy.attempts) {"),
            add(47, "        throw new SyncError(response.status);"),
            add(48, "      }"),
            add(49, "      await sleep(delayFor(attempt, defaultPolicy));"),
            add(50, "    }"),
            add(51, "  }"),
            ctx(45, 52, ""),
          ] },
        ],
      },
      {
        path: "test/sync/retry.test.ts", status: "added", additions: 14, deletions: 0,
        hunks: [{ header: "@@ -0,0 +1,14 @@", lines: [
          add(1, 'import { describe, expect, it } from "vitest";'), add(2, 'import { defaultPolicy, delayFor } from "../../src/sync/retry";'), add(3, ""),
          add(4, 'describe("retry", () => {'), add(5, '  it("grows exponentially before jitter", () => {'), add(6, "    expect(delayFor(3, defaultPolicy, () => 1)).toBe(4_000);"), add(7, "  });"),
          add(8, '  it("caps jitter at the maximum delay", () => {'), add(9, "    expect(delayFor(10, defaultPolicy, () => 1)).toBeLessThanOrEqual(30_000);"), add(10, "  });"),
          add(11, '  it("can return zero with zero jitter", () => {'), add(12, "    expect(delayFor(2, defaultPolicy, () => 0)).toBe(0);"), add(13, "  });"), add(14, "});"),
        ] }],
      },
    ],
  },
  {
    id: "ch-86", orgId: "org-northwind", projectId: "p-billing", repoId: "r-billing", taskId: "t-137", title: "December dependency batch", branch: "chore/deps-dec", base: "main", status: "draft", author: "Software engineer agent (for Kwame Mensah)", createdAt: ago(9 * H), reviewId: "r-49", testRunIds: ["tr-298"],
    files: [{ path: "package.json", status: "modified", additions: 3, deletions: 3, hunks: [{ header: "@@ -12,9 +12,9 @@", lines: [ctx(12, 12, '  "dependencies": {'), del(13, '    "date-lib": "3.6.0",'), add(13, '    "date-lib": "4.1.0",'), del(14, '    "money-format": "2.2.1",'), add(14, '    "money-format": "3.0.0",'), del(15, '    "ui-kit": "8.4.2"'), add(15, '    "ui-kit": "8.5.0"'), ctx(16, 16, "  },")] }] }],
  },
  {
    id: "ch-84", orgId: "org-northwind", projectId: "p-design", repoId: "r-design", taskId: null, title: "Raise muted text contrast on graphite surfaces", branch: "fix/muted-contrast", base: "main", status: "merged", author: "Tomás Herrera", createdAt: ago(3 * D), reviewId: "r-47", testRunIds: ["tr-290"],
    files: [{ path: "tokens/color.json", status: "modified", additions: 1, deletions: 1, hunks: [{ header: "@@ -20,3 +20,3 @@", lines: [ctx(20, 20, '  "text": {'), del(21, '    "muted": "#8b8f99",'), add(21, '    "muted": "#a6abb6",'), ctx(22, 22, '    "subtle": "#6f7480"')] }] }],
  },
];

export const reviews: Review[] = [
  {
    id: "r-51", orgId: "org-northwind", changeId: "ch-88", status: "awaiting", reviewers: ["u-kwame", "u-ada"], requestedAt: ago(18),
    comments: [
      { id: "rc1", author: "Kwame Mensah", at: ago(12), body: "Should 429 responses honour Retry-After instead of our own delay?", path: "src/sync/client.ts", line: 46, resolved: false },
      { id: "rc2", author: "Ada Example", at: ago(10), body: "Good test for the zero-jitter edge case.", path: "test/sync/retry.test.ts", line: 11, resolved: true },
    ],
    decisions: [],
  },
  { id: "r-49", orgId: "org-northwind", changeId: "ch-86", status: "changes_requested", reviewers: ["u-kwame"], requestedAt: ago(9 * H), comments: [{ id: "rc1", author: "Kwame Mensah", at: ago(3 * H), body: "money-format 3 changes rounding; the two failures are real. Pin 2.x for now.", path: "package.json", line: 14, resolved: false }], decisions: [{ by: "Kwame Mensah", decision: "changes_requested", at: ago(3 * H), note: "Two real failures." }] },
  { id: "r-47", orgId: "org-northwind", changeId: "ch-84", status: "approved", reviewers: ["u-ada"], requestedAt: ago(3 * D), comments: [], decisions: [{ by: "Ada Example", decision: "approved", at: ago(3 * D - 40), note: "Contrast verified with the token tests." }] },
];

const passed = (name: string, ms: number) => ({ name, status: "passed" as const, durationMs: ms });

export const testRuns: TestRun[] = [
  {
    id: "tr-301", orgId: "org-northwind", projectId: "p-inv", changeId: "ch-88", taskId: "t-142", label: "Unit tests · feat/sync-retry · attempt 1", trigger: "Agent run T-142", status: "failed", startedAt: ago(35), durationMs: 4_820,
    suites: [
      { name: "sync/retry", framework: "Vitest", cases: [passed("grows exponentially before jitter", 3), { name: "caps jitter at the maximum delay", status: "failed", durationMs: 4, failure: { message: "expected 31250 to be less than or equal to 30000", detail: "at test/sync/retry.test.ts:9:51\n  delayFor(10, defaultPolicy, () => 1) returned 31250\n  The cap is applied before jitter is added." } }, passed("can return zero with zero jitter", 2)] },
      { name: "sync/client", framework: "Vitest", cases: [passed("fetches stock levels", 12), passed("throws SyncError on 4xx", 6), { name: "streams large responses", status: "skipped", durationMs: 0 }] },
    ],
  },
  {
    id: "tr-302", orgId: "org-northwind", projectId: "p-inv", changeId: "ch-88", taskId: "t-142", label: "Unit tests · feat/sync-retry · attempt 2", trigger: "Agent run T-142", status: "passed", startedAt: ago(24), durationMs: 4_610,
    suites: [
      { name: "sync/retry", framework: "Vitest", cases: [passed("grows exponentially before jitter", 3), passed("caps jitter at the maximum delay", 3), passed("can return zero with zero jitter", 2)] },
      { name: "sync/client", framework: "Vitest", cases: [passed("fetches stock levels", 11), passed("throws SyncError on 4xx", 5), { name: "streams large responses", status: "skipped", durationMs: 0 }] },
    ],
  },
  {
    id: "tr-298", orgId: "org-northwind", projectId: "p-billing", changeId: "ch-86", taskId: "t-137", label: "Unit tests · chore/deps-dec", trigger: "Agent run T-137", status: "failed", startedAt: ago(9 * H + 25), durationMs: 18_300,
    suites: [{ name: "invoices/format", framework: "Jest", cases: [passed("formats whole amounts", 4), { name: "rounds half-cent amounts up", status: "failed", durationMs: 5, failure: { message: "expected \"10.05\", received \"10.04\"", detail: "at invoices/format.test.ts:22\n  money-format 3.0.0 uses banker's rounding." } }, { name: "formats negative credit notes", status: "failed", durationMs: 4, failure: { message: "expected \"−5.00\", received \"-5.00\"", detail: "at invoices/format.test.ts:31\n  The minus sign changed from U+2212 to U+002D." } }] }],
  },
  {
    id: "tr-290", orgId: "org-northwind", projectId: "p-design", changeId: "ch-84", taskId: null, label: "Token contrast checks · fix/muted-contrast", trigger: "Push by Tomás Herrera", status: "passed", startedAt: ago(3 * D), durationMs: 2_100,
    suites: [{ name: "tokens/contrast", framework: "Vitest", cases: [passed("text on canvas meets 4.5:1", 2), passed("muted text on panels meets 4.5:1", 2)] }],
  },
];

export const environments: Environment[] = [
  { id: "env-inv-dev", orgId: "org-northwind", projectId: "p-inv", name: "inventory-sync · development", tier: "development", status: "healthy", url: "https://dev.inventory.example.test", region: "Sample region A", autoDeploy: true, protected: false, currentDeploymentId: null, updatedAt: ago(1 * H),
    variables: [{ key: "SYNC_BASE_URL", value: "https://warehouse-dev.example.test", secret: false, source: "environment" }, { key: "SYNC_MAX_RETRIES", value: "5", secret: false, source: "project" }, { key: "SYNC_API_TOKEN", value: null, secret: true, source: "secret store" }] },
  { id: "env-inv-staging", orgId: "org-northwind", projectId: "p-inv", name: "inventory-sync · staging", tier: "staging", status: "degraded", url: "https://staging.inventory.example.test", region: "Sample region A", autoDeploy: true, protected: false, currentDeploymentId: "d-77", updatedAt: ago(5 * H),
    variables: [{ key: "SYNC_BASE_URL", value: "https://warehouse-staging.example.test", secret: false, source: "environment" }, { key: "SYNC_MAX_RETRIES", value: "5", secret: false, source: "project" }, { key: "SYNC_API_TOKEN", value: null, secret: true, source: "secret store" }, { key: "DATABASE_URL", value: null, secret: true, source: "secret store" }] },
  { id: "env-inv-prod", orgId: "org-northwind", projectId: "p-inv", name: "inventory-sync · production", tier: "production", status: "healthy", url: "https://inventory.example.test", region: "Sample region A", autoDeploy: false, protected: true, currentDeploymentId: "d-76", updatedAt: ago(4 * D),
    variables: [{ key: "SYNC_BASE_URL", value: "https://warehouse.example.test", secret: false, source: "environment" }, { key: "SYNC_MAX_RETRIES", value: "5", secret: false, source: "project" }, { key: "SYNC_API_TOKEN", value: null, secret: true, source: "secret store" }, { key: "DATABASE_URL", value: null, secret: true, source: "secret store" }] },
  { id: "env-billing-staging", orgId: "org-northwind", projectId: "p-billing", name: "billing-portal · staging", tier: "staging", status: "unknown", url: "https://staging.billing.example.test", region: "Sample region A", autoDeploy: true, protected: false, currentDeploymentId: null, updatedAt: ago(2 * D),
    variables: [{ key: "PORTAL_ORIGIN", value: "https://staging.billing.example.test", secret: false, source: "environment" }] },
  { id: "env-h-booking", orgId: "org-harbor", projectId: "p-h-booking", name: "booking-service · production", tier: "production", status: "healthy", url: "https://booking.example.test", region: "Sample region B", autoDeploy: false, protected: true, currentDeploymentId: "d-120", updatedAt: ago(1 * D),
    variables: [{ key: "MAIL_FROM", value: "bookings@example.test", secret: false, source: "environment" }, { key: "MAIL_API_KEY", value: null, secret: true, source: "secret store" }] },
];
