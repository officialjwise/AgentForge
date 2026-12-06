import type { AgentState } from "@/components/agent/AgentCore";

/**
 * Synthetic script for the Forge IDE illustrative demo. Every name, file, number and result is
 * invented for the demonstration; nothing here was produced by running AgentForge.
 * All times are milliseconds from the start of the loop.
 */

export const CHAPTERS = [
  { id: "task", label: "Task", start: 0 },
  { id: "plan", label: "Plan", start: 4200 },
  { id: "read", label: "Read", start: 9000 },
  { id: "edit", label: "Edit", start: 13000 },
  { id: "test", label: "Test", start: 24500 },
  { id: "review", label: "Review", start: 33500 },
  { id: "approve", label: "Approve", start: 37500 },
] as const;

export const END = 46000;
/** The state shown when motion is reduced: the approval request with everything before it. */
export const FINAL_T = 41000;
export const TICK_MS = 50;

export function chapterEnd(i: number): number {
  return CHAPTERS[i + 1]?.start ?? END;
}

export const TASK_TEXT =
  "Add stock reservations that expire after a TTL. Follow REQ-INV-014 and keep the existing API.";

export const PLAN = [
  { text: "Read SRS-INV-001 §4.2 and the inventory module", show: 4800, run: 9000, done: 12800 },
  { text: "Add reserveStock with a row lock and a TTL", show: 5450, run: 13000, done: 21000 },
  { text: "Write tests for expiry and oversell", show: 6100, run: 21000, done: 22600 },
  { text: "Run the tests in an isolated workspace", show: 6750, run: 24500, done: 32600 },
  { text: "Review the diff with the reviewer agent", show: 7400, run: 33500, done: 37000 },
  { text: "Push the branch and open a pull request", show: 8050, run: 37500, done: Infinity },
] as const;

export type Tone = "muted" | "fg" | "success" | "danger" | "warning" | "accent";

export const FEED: Array<{ at: number; text: string; tone?: Tone }> = [
  { at: 3700, text: "Task received" },
  { at: 4400, text: "Planning 6 steps for REQ-INV-014" },
  { at: 9300, text: "Read docs/SRS-INV-001.md §4.2" },
  { at: 10600, text: "Read src/inventory/stock.ts" },
  { at: 12900, text: "Created branch feat/reservations" },
  { at: 13400, text: "Created src/reservations/reserve.ts" },
  { at: 21300, text: "Created reserve.test.ts with 6 tests" },
  { at: 22200, text: "Updated stock.ts to export lockForUpdate" },
  { at: 24700, text: "Running tests in workspace ws-7f3a" },
  { at: 28300, text: "1 test failed: expiry compared with <", tone: "danger" },
  { at: 29400, text: "Patched isExpired to use <=" },
  { at: 32600, text: "6 passed, exit 0", tone: "success" },
  { at: 34300, text: "Reviewer agent: 0 blocking, 1 suggestion" },
  { at: 35600, text: "14 evidence records linked to run-0192" },
  { at: 37600, text: "Approval requested before push", tone: "warning" },
];

export const SRS_DOC: string[] = [
  "# SRS-INV-001 Inventory service",
  "",
  "## 4.2 Reservations",
  "",
  "REQ-INV-012  Staff can reserve stock for an order.",
  "REQ-INV-014  A reservation expires after a configurable",
  "             TTL (default 15 minutes) and releases stock.",
  "REQ-INV-015  Reserving more than is available fails",
  "             with InsufficientStock.",
  "",
  "Acceptance   Expired reservations never count as",
  "             reserved stock.",
];

export const STOCK_CODE: string[] = [
  'import { db, type Tx } from "../db";',
  'import { InsufficientStock, NotFound } from "./errors";',
  "",
  "export interface StockItem {",
  "  sku: string;",
  "  available: number;",
  "}",
  "",
  "export async function getStock(sku: string) {",
  "  const item = await db.inventory.find(sku);",
  '  if (!item) throw new NotFound("sku", sku);',
  "  return item;",
  "}",
  "",
  "async function lockForUpdate(tx: Tx, sku: string) {",
  "  return tx.inventory.findForUpdate(sku);",
  "}",
];

/** Line index in STOCK_CODE that the agent changes (adds "export"). */
export const STOCK_CHANGED_LINE = 14;

export const RESERVE_CODE: string[] = [
  'import { db, type Tx } from "../db";',
  'import { InsufficientStock } from "../inventory/errors";',
  'import { lockForUpdate } from "../inventory/stock";',
  'import { addSeconds, now } from "../time";',
  "",
  "// REQ-INV-014: reservations expire after a TTL",
  "export const DEFAULT_TTL_SECONDS = 900;",
  "",
  "export async function reserveStock(input: ReserveInput) {",
  "  const ttl = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;",
  "  return db.transaction(async (tx: Tx) => {",
  "    const item = await lockForUpdate(tx, input.sku);",
  "    if (item.available < input.quantity) {",
  "      throw new InsufficientStock(input.sku, item.available);",
  "    }",
  "    await tx.inventory.decrement(input.sku, input.quantity);",
  "    const expiresAt = addSeconds(now(), ttl);",
  "    return tx.reservations.create({ ...input, expiresAt });",
  "  });",
  "}",
  "",
  "export function isExpired(r: Reservation, at = now()) {",
  "  return r.expiresAt < at;",
  "}",
];

export const FIXED_LINE = "  return r.expiresAt <= at;";
export const BUG_LINE_INDEX = 22;
export const REVIEW_COMMENT_LINE = 6;

export const RESERVE_CHARS = RESERVE_CODE.reduce((n, l) => n + l.length + 1, 0);
export const TYPE_START = 13600;
export const TYPE_END = 20800;

export interface TermLine {
  at: number;
  text: string;
  tone?: Tone;
  /** Typed command: revealed character by character from `at` over `dur` ms. */
  dur?: number;
}

export const TERMINAL: TermLine[] = [
  { at: 0, text: "~/inventory-service", tone: "muted" },
  { at: 12600, text: "$ git switch -c feat/reservations", dur: 300 },
  { at: 12950, text: "Switched to a new branch 'feat/reservations'", tone: "muted" },
  { at: 24700, text: "$ pnpm test reservations", dur: 800 },
  { at: 25800, text: "  workspace ws-7f3a · docker · egress denied", tone: "muted" },
  { at: 26300, text: "  ✓ reserves stock within ttl             12ms", tone: "success" },
  { at: 26600, text: "  ✓ rejects oversell under concurrency    48ms", tone: "success" },
  { at: 26900, text: "  ✓ releases stock on cancel               9ms", tone: "success" },
  { at: 27250, text: "  ✗ expires reservation after ttl          7ms", tone: "danger" },
  { at: 27400, text: '    expected "released", received "active"', tone: "muted" },
  { at: 27600, text: "  ✓ keeps unexpired reservations           6ms", tone: "success" },
  { at: 27800, text: "  ✓ reports remaining ttl                  5ms", tone: "success" },
  { at: 28050, text: "  Tests  1 failed | 5 passed (6)   exit 1", tone: "danger" },
  { at: 30300, text: "$ pnpm test reservations", dur: 600 },
  { at: 31100, text: "  ✓ 6 tests in src/reservations/reserve.test.ts", tone: "success" },
  { at: 32400, text: "  Tests  6 passed (6)   1.42s   exit 0", tone: "success" },
];

export function agentStateAt(t: number): AgentState {
  if (t < 3600) return "idle";
  if (t < 4200) return "thinking";
  if (t < 9000) return "planning";
  if (t < 13000) return "reading";
  if (t < 24500) return "coding";
  if (t >= 28400 && t < 30200) return "coding";
  if (t < 33500) return "testing";
  if (t < 37500) return "reviewing";
  return "awaiting";
}

export function chapterAt(t: number): number {
  let index = 0;
  CHAPTERS.forEach((c, i) => {
    if (t >= c.start) index = i;
  });
  return index;
}
