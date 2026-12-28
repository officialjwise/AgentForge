import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

// The provenance graph and the timeline (Phase 2C, ADR-0055). The samples in
// fixtures/evidence-provenance/ are what forge-evidence-verify writes for four bundles of a test
// vault with made-up events. native/forge-forensics/verifier/tests/sample_documents_test.cpp makes
// them, compares them byte for byte and says how to make them again. This file shares no code with
// the program.
//
//  - untouched: an export as the vault made it. All records are verified.
//  - redacted: the same case, redacted. No record is verified.
//  - altered: the untouched export with a line added that no key was needed for. The added line has
//    the name of a record that is there, so it is no record of its own: all records are verified,
//    and only the verdict changes.
//  - mixed: signed records and unsigned ones. The only sample with records of both standings.

const root = fileURLToPath(new URL("..", import.meta.url));

type Counts = Record<"verified" | "unverifiable" | "excluded", string>;
interface Header {
  verification: { verdict: string };
  records: Counts;
  source_kinds: Record<"verified" | "unverifiable", Record<string, string>>;
}
interface Edge {
  from: string;
  to: string;
  status: string;
  confidence: string;
  supporting_evidence_ids: string[];
  unverified_evidence_ids: string[];
}
interface GraphDocument extends Header {
  nodes: { id: string; type: string; is_verified: boolean; attributes: Record<string, unknown> }[];
  edges: Edge[];
  without_edge: { reason: string; evidence_ids: string[] }[];
}
interface TimelineDocument extends Header {
  entries: { evidence_id: string; standing: string }[];
}

const read = (path: string) => readFileSync(join(root, path), "utf8");
const graphOf = (name: string) =>
  JSON.parse(read(`fixtures/evidence-provenance/${name}.graph.json`)) as GraphDocument;
const timelineOf = (name: string) =>
  JSON.parse(read(`fixtures/evidence-provenance/${name}.timeline.json`)) as TimelineDocument;

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const members = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${members.map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
const sum = (counts: Record<string, string>) =>
  Object.values(counts).reduce((total, count) => total + BigInt(count), 0n);

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
const contracts = {
  graph: ajv.compile(
    JSON.parse(read("schemas/evidence/provenance-graph.v1.schema.json")) as object,
  ),
  timeline: ajv.compile(JSON.parse(read("schemas/evidence/timeline.v1.schema.json")) as object),
};

const bundles = [
  { name: "untouched", verdict: "pass" },
  { name: "redacted", verdict: "incomplete" },
  { name: "altered", verdict: "fail" },
  { name: "mixed", verdict: "incomplete" },
];

describe.each(bundles)("provenance documents of the bundle $name", ({ name, verdict }) => {
  it.each(["graph", "timeline"] as const)("%s: canonical, and as its contract says", (kind) => {
    const text = read(`fixtures/evidence-provenance/${name}.${kind}.json`);
    const document = JSON.parse(text) as Header;
    expect(contracts[kind](document), JSON.stringify(contracts[kind].errors)).toBe(true);
    expect(text).toBe(`${canonical(document)}\n`);
    expect(document.verification.verdict).toBe(verdict);
    // Every record that is not left out has a kind of source, counted by its standing.
    for (const standing of ["verified", "unverifiable"] as const) {
      expect(sum(document.source_kinds[standing])).toBe(BigInt(document.records[standing]));
    }
  });

  it("every relation joins two nodes and claims no more than its records allow", () => {
    const { nodes, edges } = graphOf(name);
    const known = new Set(nodes.map((node) => node.id));
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges) {
      expect(known.has(edge.from) && known.has(edge.to)).toBe(true);
      const supporting = new Set(edge.supporting_evidence_ids);
      expect(edge.unverified_evidence_ids.every((id) => supporting.has(id))).toBe(true);
      if (edge.unverified_evidence_ids.length === supporting.size) {
        expect(["inferred", "unknown"]).toContain(edge.status);
        expect(["low", "none"]).toContain(edge.confidence);
      }
    }
  });

  it("the timeline has every record once that was not left out", () => {
    const { entries, records } = timelineOf(name);
    expect(new Set(entries.map((entry) => entry.evidence_id)).size).toBe(entries.length);
    for (const standing of ["verified", "unverifiable"] as const) {
      const found = entries.filter((entry) => entry.standing === standing).length;
      expect(BigInt(found)).toBe(BigInt(records[standing]));
    }
  });
});

describe("what a contract refuses", () => {
  const kinds = ["graph", "timeline"] as const;
  const copyOf = (kind: (typeof kinds)[number]) =>
    JSON.parse(read(`fixtures/evidence-provenance/mixed.${kind}.json`)) as Header;

  it.each(kinds)("%s: the kinds of source without their standing", (kind) => {
    const flat = { ...copyOf(kind), source_kinds: copyOf(kind).source_kinds.verified };
    expect(contracts[kind](flat)).toBe(false);
  });

  it.each(kinds)("%s: a standing that is missing or unknown", (kind) => {
    const { verified, unverifiable } = copyOf(kind).source_kinds;
    for (const source_kinds of [
      { verified },
      { unverifiable },
      { verified, unverifiable, x: {} },
    ]) {
      expect(contracts[kind]({ ...copyOf(kind), source_kinds })).toBe(false);
    }
  });

  it.each(kinds)("%s: a document without one of its parts, or with another one", (kind) => {
    const whole = copyOf(kind);
    expect(contracts[kind](whole)).toBe(true);
    for (const name of Object.keys(whole)) {
      const part = Object.fromEntries(Object.entries(whole).filter(([other]) => other !== name));
      expect(contracts[kind](part), name).toBe(false);
    }
    expect(contracts[kind]({ ...whole, another: null })).toBe(false);
  });
});

describe("what the four bundles say compared with each other", () => {
  it("nothing in a redacted export is verified", () => {
    const { nodes, records } = graphOf("redacted");
    expect(records.verified).toBe("0");
    expect(nodes.some((node) => node.is_verified)).toBe(false);
  });

  it("what a redaction took out is not called unknown or unresolved", () => {
    const { nodes, without_edge } = graphOf("redacted");
    const processes = nodes.filter((node) => node.type === "process");
    expect(processes.map((node) => node.attributes.has_unresolved_workload)).toEqual([false]);
    const files = nodes.filter((node) => node.type === "file");
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((node) => node.attributes.relative_to === null)).toBe(true);
    const reasons = without_edge.map((item) => item.reason);
    expect(reasons).toContain("remote_side_redacted");
    expect(reasons).not.toContain("remote_side_unknown");
  });

  it.each(bundles)("$name: every file and endpoint has a relation", ({ name }) => {
    const { nodes, edges } = graphOf(name);
    const joined = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
    const alone = nodes.filter(
      (node) => ["file", "network_endpoint"].includes(node.type) && !joined.has(node.id),
    );
    expect(alone.map((node) => node.id)).toEqual([]);
  });

  it("signed and unsigned records stay apart, in the drawing too", () => {
    const { nodes, edges, records, source_kinds } = graphOf("mixed");
    expect(BigInt(records.verified)).toBeGreaterThan(0n);
    expect(BigInt(records.unverifiable)).toBeGreaterThan(0n);
    expect(sum(source_kinds.verified)).toBeGreaterThan(0n);
    expect(sum(source_kinds.unverifiable)).toBeGreaterThan(0n);
    expect(nodes.some((node) => node.is_verified)).toBe(true);
    expect(nodes.some((node) => !node.is_verified)).toBe(true);
    const isUnverified = (edge: Edge) =>
      edge.unverified_evidence_ids.length === edge.supporting_evidence_ids.length;
    expect(edges.some(isUnverified)).toBe(true);
    expect(edges.every(isUnverified)).toBe(false);
    // The interesting case: what nobody signed is said about something that signed records name.
    const verified = new Set(nodes.filter((node) => node.is_verified).map((node) => node.id));
    expect(
      edges.some(
        (edge) => isUnverified(edge) && (verified.has(edge.from) || verified.has(edge.to)),
      ),
    ).toBe(true);
    expect(read("fixtures/evidence-provenance/mixed.graph.mmd")).toContain(', not verified"|');
    expect(read("fixtures/evidence-provenance/untouched.graph.mmd")).not.toContain('not verified"');
  });

  it("holds nothing of the machine that made it", () => {
    for (const { name } of bundles) {
      for (const file of [`${name}.graph.json`, `${name}.timeline.json`, `${name}.graph.mmd`]) {
        const text = read(`fixtures/evidence-provenance/${file}`);
        expect(text).not.toMatch(/\/(Users|home|private|tmp|var\/folders)\//);
      }
    }
  });

  it("a line that anybody can add changes the verdict and no node, relation or entry", () => {
    expect(graphOf("altered").records).toEqual(graphOf("untouched").records);
    expect(graphOf("altered").records.excluded).toBe("0");
    expect(graphOf("altered").nodes).toEqual(graphOf("untouched").nodes);
    expect(graphOf("altered").edges).toEqual(graphOf("untouched").edges);
    expect(timelineOf("altered").entries).toEqual(timelineOf("untouched").entries);
  });
});
