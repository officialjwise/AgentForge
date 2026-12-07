/**
 * Synthetic data for the ForgeSensor and ForgeForensics concept previews. Nothing here was
 * collected from a real system: processes, addresses, hashes, IDs and times are invented to show
 * the planned design. Keep it obviously fictional (acme, example-parser, run_9c17).
 */

export type Verdict = "allowed" | "denied" | "observed";

export interface ProcNode {
  pid: number;
  ppid: number;
  depth: number;
  binary: string;
  args: string;
  /** Row of the destination this process connected to, if any. */
  dest?: number;
}

export const workspace = {
  id: "ws_7f2",
  run: "run_9c17",
  node: "build-07",
  /** What the collector is allowed to watch. Everything else on the host is out of scope. */
  scope: "workspace ws_7f2 only",
};

export const procTree: ProcNode[] = [
  { pid: 4101, ppid: 1, depth: 0, binary: "containerd-shim", args: "-namespace forge" },
  { pid: 4170, ppid: 4101, depth: 1, binary: "sh", args: '-c "pnpm install"' },
  { pid: 4171, ppid: 4170, depth: 2, binary: "pnpm", args: "install --frozen-lockfile", dest: 0 },
  { pid: 4182, ppid: 4171, depth: 3, binary: "node", args: "postinstall.js", dest: 1 },
  { pid: 4233, ppid: 4101, depth: 1, binary: "sh", args: '-c "pnpm test"' },
  { pid: 4240, ppid: 4233, depth: 2, binary: "node", args: "vitest run", dest: 2 },
];

export const destinations: Array<{ addr: string; label: string; verdict: Verdict }> = [
  { addr: "10.0.4.2:3128", label: "package proxy", verdict: "allowed" },
  { addr: "169.254.169.254:80", label: "cloud metadata", verdict: "denied" },
  { addr: "10.0.4.15:5432", label: "test database", verdict: "allowed" },
];

export interface CollectionPoint {
  /** The kind of runtime activity this point reports. */
  name: string;
  kind: "process" | "network" | "file";
  /** "unsupported" means this host cannot report it; the gap is shown, never hidden. */
  status: "attached" | "unsupported";
}

/** What the collector can and cannot see on this (simulated) host. */
export const collectionPoints: CollectionPoint[] = [
  { name: "Process start", kind: "process", status: "attached" },
  { name: "Process exit", kind: "process", status: "attached" },
  { name: "Connection attempt", kind: "network", status: "attached" },
  { name: "Connection state", kind: "network", status: "attached" },
  { name: "File open", kind: "file", status: "unsupported" },
];

/** Bounded collector buffers and how full each one is (0 to 1) before the wave is added. */
export const buffers: Array<{ name: string; note: string; base: number }> = [
  { name: "Event buffer", note: "bounded", base: 0.34 },
  { name: "Workspace scope", note: "allowlist", base: 0.04 },
  { name: "Process lineage", note: "recent", base: 0.21 },
];

export interface StreamEvent {
  type: "exec" | "exit" | "connect" | "open";
  pid: number;
  binary: string;
  detail: string;
  verdict: Verdict;
}

export const stream: StreamEvent[] = [
  { type: "exec", pid: 4170, binary: "sh", detail: '-c "pnpm install"', verdict: "observed" },
  {
    type: "exec",
    pid: 4171,
    binary: "pnpm",
    detail: "install --frozen-lockfile",
    verdict: "observed",
  },
  { type: "connect", pid: 4171, binary: "pnpm", detail: "10.0.4.2:3128", verdict: "allowed" },
  { type: "exec", pid: 4182, binary: "node", detail: "postinstall.js", verdict: "observed" },
  { type: "connect", pid: 4182, binary: "node", detail: "169.254.169.254:80", verdict: "denied" },
  { type: "exit", pid: 4182, binary: "node", detail: "code 1", verdict: "observed" },
  { type: "exit", pid: 4171, binary: "pnpm", detail: "code 1", verdict: "observed" },
  { type: "exec", pid: 4233, binary: "sh", detail: '-c "pnpm test"', verdict: "observed" },
  { type: "exec", pid: 4240, binary: "node", detail: "vitest run", verdict: "observed" },
  { type: "connect", pid: 4240, binary: "node", detail: "10.0.4.15:5432", verdict: "allowed" },
  { type: "exit", pid: 4240, binary: "node", detail: "code 0", verdict: "observed" },
  { type: "exit", pid: 4233, binary: "sh", detail: "code 0", verdict: "observed" },
];

/* Investigation -------------------------------------------------------------------------------- */

export type SourceId = "agent" | "sensor" | "git" | "ci" | "cloud";

export const sources: Record<SourceId, { label: string; color: string }> = {
  agent: { label: "Agent runtime", color: "var(--af-color-source-agent)" },
  sensor: { label: "ForgeSensor", color: "var(--af-color-source-sensor)" },
  git: { label: "Git provider", color: "var(--af-color-source-git)" },
  ci: { label: "CI", color: "var(--af-color-source-ci)" },
  cloud: { label: "Cloud audit", color: "var(--af-color-source-cloud)" },
};

export type Link = "observed" | "corroborated" | "inferred" | "unknown";

export interface CaseRecord {
  id: string;
  time: string;
  source: SourceId;
  event: string;
  actor: string;
  link: Link;
  tags: string[];
  /** Evidence IDs that support or corroborate this record. */
  supports?: string[];
  hash: string;
  seq: number;
}

export const caseInfo = {
  id: "CASE-0192",
  title: "Outbound connection attempt from a build sandbox",
  window: "2026-11-18 14:02 to 14:16 UTC",
};

export const records: CaseRecord[] = [
  {
    id: "ev_7a01",
    time: "14:02:11.204",
    source: "agent",
    event: "Run run_9c17 started for task reserve-ttl",
    actor: "agent:engineer via u_dana",
    link: "observed",
    tags: [],
    hash: "sha256:0c4e…19ab",
    seq: 1182,
  },
  {
    id: "ev_7a02",
    time: "14:02:13.880",
    source: "git",
    event: "Branch task/reserve-ttl created",
    actor: "app:forge-github",
    link: "corroborated",
    tags: [],
    supports: ["ev_7a01"],
    hash: "sha256:8d1f…a702",
    seq: 77,
  },
  {
    id: "ev_7a03",
    time: "14:03:02.115",
    source: "agent",
    event: "Tool exec: pnpm install (policy allow)",
    actor: "agent:engineer",
    link: "observed",
    tags: [],
    hash: "sha256:51b2…c9e0",
    seq: 1187,
  },
  {
    id: "ev_7a04",
    time: "14:03:04.402",
    source: "sensor",
    event: "exec node postinstall.js (pid 4182, ppid 4171)",
    actor: "ws_7f2",
    link: "corroborated",
    tags: [],
    supports: ["ev_7a03"],
    hash: "sha256:e2a9…0f13",
    seq: 4407,
  },
  {
    id: "ev_7a05",
    time: "14:03:04.517",
    source: "sensor",
    event: "connect 169.254.169.254:80 denied by egress policy",
    actor: "ws_7f2 pid 4182",
    link: "observed",
    tags: ["suspicious"],
    hash: "sha256:a7c3…5d28",
    seq: 4408,
  },
  {
    id: "ev_7a06",
    time: "14:03:04.519",
    source: "agent",
    event: "Tool output reports a network error",
    actor: "agent:engineer",
    link: "inferred",
    tags: ["agent claim"],
    supports: ["ev_7a05"],
    hash: "sha256:3f90…bb41",
    seq: 1188,
  },
  {
    id: "ev_7a07",
    time: "14:03:05.010",
    source: "sensor",
    event: "exit pid 4182 code 1",
    actor: "ws_7f2",
    link: "observed",
    tags: [],
    hash: "sha256:9b6d…2e7c",
    seq: 4409,
  },
  {
    id: "ev_7a08",
    time: "14:11:29.733",
    source: "ci",
    event: "CI run 4471 started for commit 9f3c2e1",
    actor: "ci:build-runner",
    link: "corroborated",
    tags: [],
    supports: ["ev_7a02"],
    hash: "sha256:c18e…7a90",
    seq: 312,
  },
  {
    id: "ev_7a09",
    time: "14:12:40.051",
    source: "cloud",
    event: "AssumeRole denied for role build-runner",
    actor: "ci:build-runner",
    link: "observed",
    tags: ["suspicious"],
    hash: "sha256:6e07…d3b5",
    seq: 9031,
  },
  {
    id: "ev_7a10",
    time: "14:13:02.400",
    source: "agent",
    event: "Finding FINDING-SYN-0042 raised for example-parser",
    actor: "agent:security",
    link: "corroborated",
    tags: ["finding"],
    supports: ["ev_7a04", "ev_7a05"],
    hash: "sha256:44ad…e810",
    seq: 1203,
  },
  {
    id: "ev_7a11",
    time: "14:15:44.900",
    source: "git",
    event: "Pull request opened: upgrade example-parser to 1.4.3",
    actor: "agent:engineer",
    link: "corroborated",
    tags: [],
    supports: ["ev_7a10"],
    hash: "sha256:b2f4…0c67",
    seq: 81,
  },
];

/** Gap shown between two records: collector heartbeats missing for this long. */
export const caseGap = {
  after: "ev_7a07",
  text: "No collector heartbeat from build-07 for 4 min 12 s. Events may be missing.",
};

/** Events per minute, 14:02 to 14:16 UTC, by source (synthetic). Index 5-8 is the gap. */
export const histogram: Array<Partial<Record<SourceId, number>>> = [
  { agent: 3, git: 1 },
  { agent: 4, sensor: 9 },
  { agent: 2, sensor: 6 },
  { sensor: 3 },
  { sensor: 1 },
  {},
  {},
  {},
  {},
  { ci: 4, sensor: 2 },
  { ci: 6, cloud: 2 },
  { agent: 3, ci: 2 },
  { agent: 1 },
  { git: 2, agent: 2 },
];

export const hypotheses = [
  {
    id: "H1",
    text: "A dependency's install script tried to reach the cloud metadata service.",
    support: "Supported by ev_7a04, ev_7a05 and ev_7a07. Not contradicted.",
    confidence: "moderate",
  },
  {
    id: "H2",
    text: "A misconfigured test fixture made the request.",
    support: "Not supported: no test process was running at 14:03. Not excluded by the gap.",
    confidence: "low",
  },
];
