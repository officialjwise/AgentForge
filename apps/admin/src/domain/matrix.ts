import { ROLE_IDS, type RoleId } from "./roles";

/**
 * The platform permission matrix, transcribed from docs/security/platform-administration.md
 * section 6 (the reviewed source until 3C publishes its versioned matrix file in
 * packages/contracts). tests/unit/matrix.test.ts parses that document and fails on any difference,
 * cell by cell. This module is display and preview logic only: the administration API decides.
 */

export type ActionClass =
  "read" | "routine" | "A" | "B" | "C" | "D" | "consent" | "ceremony" | "B or C²" | "D to read";

/** Verbs as the record defines them. */
export type Verb = "R" | "W" | "X" | "P" | "A" | "K" | "rot" | "own";

export interface MatrixRow {
  row: number;
  action: string;
  cls: ActionClass;
  /** Raw cell text per role, exactly as in the record, in ROLE_IDS order. */
  cells: Record<RoleId, string>;
}

const COLS: readonly RoleId[] = ROLE_IDS;

function r(row: number, action: string, cls: ActionClass, raw: string): MatrixRow {
  const parts = raw.split("|").map((p) => p.trim());
  if (parts.length !== COLS.length)
    throw new Error(`matrix row ${row}: expected ${COLS.length} cells`);
  const cells = Object.fromEntries(COLS.map((role, i) => [role, parts[i] as string])) as Record<
    RoleId,
    string
  >;
  return { row, action, cls, cells };
}

// Columns: Owner | Super | Infra | Security | Finance | AI Ops | Release | Support | Auditor
export const MATRIX: readonly MatrixRow[] = [
  r(1, "Platform overview (aggregates)", "read", "R | R | R | R | R | R | R | R | R"),
  r(
    2,
    "Organization and user directory (operational metadata)",
    "read",
    "R | R | — | R | R | — | — | R | R",
  ),
  r(3, "Suspend an organization", "A", "— | X | — | X | — | — | — | — | R"),
  r(4, "Reinstate an organization", "B", "A | P | — | P, A | — | — | — | — | R"),
  r(5, "Disable a user, revoke sessions", "A", "— | X | — | X | — | — | — | P | R"),
  r(6, "Reset a customer user's MFA enrollment", "C", "A | P | — | P, A | — | — | — | — | R"),
  r(7, "Appoint staff to a role not listed in row 8", "B", "A | P | — | — | — | — | — | — | R"),
  r(
    8,
    "Grant Platform Owner, Super Administrator or Security Administrator; widen an existing principal's authority",
    "C",
    "A | P | — | — | — | — | — | — | R",
  ),
  r(9, "Grant to oneself; approve one's own proposal", "D", "— | — | — | — | — | — | — | — | —"),
  r(
    10,
    "Activate a provider that changes where data flows",
    "C",
    "A | — | — | A | — | P | — | — | R",
  ),
  r(
    11,
    "Activate, stage or roll back a reviewed model or routing version",
    "B",
    "— | — | — | A | — | P | — | — | R",
  ),
  r(
    12,
    "Disable a model, provider or agent version in an emergency",
    "A",
    "— | — | — | X | — | X | — | — | R",
  ),
  r(
    13,
    "Re-enable a model, provider or agent version disabled for cause",
    "B",
    "— | — | — | A | — | P | — | — | R",
  ),
  r(14, "Rotate a provider credential", "A", "— | — | — | rot | — | rot | — | — | R"),
  r(
    15,
    "Activate or roll back a reviewed agent manifest that does not widen permissions",
    "B",
    "— | — | — | A | — | P | — | — | R",
  ),
  r(
    16,
    "Activate an agent manifest that widens permissions",
    "C",
    "A | — | — | A | — | P | — | — | R",
  ),
  r(17, "Cordon or drain a pool; scale in", "A", "— | — | X | X | — | — | — | — | R"),
  r(
    18,
    "Scale within approved ceilings; remove a cordon",
    "routine",
    "— | — | W | — | — | — | — | — | R",
  ),
  r(19, "Lower a capacity ceiling or spending limit", "A", "— | — | X | — | X | — | — | — | R"),
  r(20, "Raise a capacity ceiling or spending limit", "B", "A | — | P | — | P, A | — | — | — | R"),
  r(
    21,
    "Stop new managed admission, globally or for a tenant",
    "A",
    "— | — | X | X | X | — | — | — | R",
  ),
  r(22, "Resume managed admission", "routine", "— | — | W | W | — | — | — | — | R"),
  r(23, "Define or change a compute profile", "B", "A | — | P | — | A | — | — | — | R"),
  r(24, "Run and workspace operational metadata", "read", "— | — | R | R | — | — | — | R | —"),
  r(25, "Cancel or quarantine a run or workspace", "A", "— | — | X | X | — | — | — | K | R"),
  r(26, "Release a workspace from quarantine", "B", "— | — | — | P, A | — | — | — | — | R"),
  r(
    27,
    "Read tenant content through delegated access",
    "consent",
    "— | — | — | — | — | — | — | K | R¹",
  ),
  r(28, "Break-glass access to tenant content", "C", "A | — | — | P, A | — | — | — | — | R¹"),
  r(29, "Evidence and case data", "D", "— | — | — | — | — | — | — | — | —"),
  r(
    30,
    "Evidence vault health, coverage and custody metadata",
    "read",
    "R | — | R | R | — | — | — | — | R",
  ),
  r(31, "Plans, quotas and entitlement definitions", "B", "A | — | — | — | P | — | — | — | R"),
  r(
    32,
    "Assign a pre-commercial entitlement or limit to a tenant (FR-MEX-029)",
    "B",
    "A | P | — | — | P | — | — | — | R",
  ),
  r(33, "Refund, credit or entitlement override", "B or C²", "A | — | — | — | P | — | — | P | R"),
  r(34, "Cost ledger and margin", "read", "R | — | R³ | — | R | R³ | — | — | R"),
  r(35, "Tighten a platform policy default", "A", "— | — | — | X | — | — | — | — | R"),
  r(36, "Broaden a platform policy default", "C", "A | — | — | P | — | — | — | — | R"),
  r(
    37,
    "Approve a tool-registry pin; re-approve a drifted tool (5A-F05, 5A-F11)",
    "B",
    "A | — | — | P, A | — | — | — | — | R",
  ),
  r(
    38,
    "Platform security incidents and abuse cases",
    "routine",
    "R | — | R | W | — | — | — | R | R",
  ),
  r(
    39,
    "Release metadata and pre-release channels",
    "routine",
    "— | — | — | R | — | — | W | — | R",
  ),
  r(40, "Promote a release to a stable channel", "B", "A | — | — | — | — | — | P | — | R"),
  r(41, "Revoke a release", "A", "— | — | — | X | — | — | X | — | R"),
  r(42, "Signing keys", "D to read", "— | — | — | rot | — | — | — | — | —"),
  r(
    43,
    "Feature flag not marked security-sensitive",
    "routine",
    "— | W | W | W | — | W | W | — | R",
  ),
  r(44, "Feature flag marked security-sensitive", "B", "— | P | P | A | — | P | P | — | R"),
  r(45, "Maintenance mode on", "A", "— | — | X | X | — | — | — | — | R"),
  r(
    46,
    "Maintenance mode off; announcements and status incidents",
    "routine",
    "— | W | W | W | — | — | — | P | R",
  ),
  r(47, "Support tickets and redacted diagnostics", "routine", "— | — | — | — | — | — | — | W | R"),
  r(48, "Data export and deletion requests", "B", "A | — | — | A | — | — | — | P | R"),
  r(49, "Platform audit trail", "read", "R | own | own | R | own | own | own | own | R"),
  r(50, "Audit export", "B", "A | — | — | A | — | — | — | — | P"),
  r(
    51,
    "Owner bootstrap; governed recovery",
    "ceremony",
    "section 7, 8 | — | — | — | — | — | — | — | R",
  ),
  r(
    52,
    "Read a secret; modify or delete evidence; disable audit; general database access; internal execution bypass",
    "D",
    "— | — | — | — | — | — | — | — | —",
  ),
];

export function matrixRow(row: number): MatrixRow {
  const found = MATRIX.find((m) => m.row === row);
  if (!found) throw new Error(`unknown matrix row ${row}`);
  return found;
}

/** Parses a raw cell into its verbs. Footnote marks are dropped; "section 7, 8" is the ceremony. */
export function verbsOf(cell: string): Set<Verb> {
  const out = new Set<Verb>();
  const clean = cell.replace(/[¹²³]/g, "").trim();
  if (clean === "—" || clean === "") return out;
  if (clean.startsWith("section")) return out; // ceremony, not an API verb
  for (const token of clean.split(",").map((t) => t.trim())) {
    if (["R", "W", "X", "P", "A", "K", "rot", "own"].includes(token)) out.add(token as Verb);
  }
  return out;
}

/**
 * True when any of the roles has a non-empty cell on the row: a verb, or the bootstrap and
 * recovery ceremony ("section 7, 8"), which is participation without an API verb.
 */
export function participates(roles: readonly RoleId[], row: number): boolean {
  const m = matrixRow(row);
  return roles.some((role) => {
    const clean = m.cells[role].replace(/[¹²³]/g, "").trim();
    return clean !== "—" && clean !== "";
  });
}

/** Union of verbs a set of roles holds on one row. */
export function verbsFor(roles: readonly RoleId[], row: number): Set<Verb> {
  const m = matrixRow(row);
  const out = new Set<Verb>();
  for (const role of roles) for (const v of verbsOf(m.cells[role])) out.add(v);
  return out;
}

/** Roles that hold a given verb on a row. */
export function rolesWith(row: number, verb: Verb): RoleId[] {
  const m = matrixRow(row);
  return ROLE_IDS.filter((role) => verbsOf(m.cells[role]).has(verb));
}

/** True when the cell carries a footnote that narrows it (¹ record only, ³ own domain cost only). */
export function cellNote(row: number, role: RoleId): "record_only" | "own_domain_cost" | null {
  const cell = matrixRow(row).cells[role];
  if (cell.includes("¹")) return "record_only";
  if (cell.includes("³")) return "own_domain_cost";
  return null;
}

export const CLASS_LABEL: Record<string, string> = {
  read: "Read",
  routine: "Routine",
  A: "Class A · immediate protective",
  B: "Class B · second approver",
  C: "Class C · independent approval",
  D: "Class D · prohibited",
  consent: "Consent grant",
  ceremony: "Ceremony",
  "B or C²": "Class B or C (thresholds OD-21)",
  "D to read": "Class D to read",
};
