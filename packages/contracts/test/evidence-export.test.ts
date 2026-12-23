import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  asArray,
  asObject,
  asString,
  canonicalize,
  type Json,
  type JsonObject,
} from "./support/evidence-access";
import {
  exportSignatureValid,
  fileHash,
  manifestHash,
  readerAccepts,
  redact,
  walkExcerpt,
  type FileRole,
  type RedactionRules,
} from "./support/evidence-export";
import type { LogKind } from "./support/evidence-log";

// Export bundles (Phase 2B, ADR-0040 section 10A): the manifests, ledger excerpts and signatures
// that native/evidence-integrity/tools/evidence_export_vectors.cpp makes, against the schemas and
// recomputed here. Limits of this check: it tests contracts and pure functions. No vault writes a
// bundle yet, and the files that the golden manifests list do not exist.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "evidence-export");
const schemasDir = join(contractsDir, "schemas", "evidence");

const readObject = (path: string): JsonObject =>
  asObject(JSON.parse(readFileSync(path, "utf8")) as Json);
const registry = readObject(join(schemasDir, "export-contents.json"));
const roles = asObject(registry.roles) as unknown as Readonly<Record<string, FileRole>>;

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
for (const name of [
  "custody-record",
  "elided-entry",
  "envelope",
  "export-manifest",
  "export-proof",
  "ledger-entry",
]) {
  ajv.addSchema(readObject(join(schemasDir, `${name}.v1.schema.json`)));
}
const urn = (name: string) => `urn:agentforge:contracts:evidence:${name}:v1`;

function satisfies(ref: string, value: Json): boolean {
  const validate = ajv.getSchema(ref);
  if (validate === undefined) throw new Error(`no schema ${ref}`);
  return validate(value) === true;
}

const namesIn = (directory: string) => readdirSync(join(fixturesDir, directory)).sort();
const linesOf = (document: JsonObject) => asArray(document.lines).map(asString);
const golden = (name: string) => readObject(join(fixturesDir, "manifests", `${name}.json`));
const manifestOf = (file: JsonObject) => asObject(asObject(file.document).manifest);

describe("excerpts", () => {
  const LINE = { evidence: "ledger-entry", custody: "custody-record" } as const;

  it.each(namesIn("excerpts"))("%s", (name) => {
    const vector = readObject(join(fixturesDir, "excerpts", name));
    const kind = asString(vector.log) as keyof typeof LINE;
    const lineIsValid = (elided: boolean, line: JsonObject) =>
      satisfies(urn(elided ? "elided-entry" : LINE[kind]), line);
    expect(
      walkExcerpt(kind satisfies LogKind, asObject(vector.excerpt), linesOf(vector), lineIsValid),
    ).toEqual({ finding: vector.expected_finding, index: vector.expected_index });
  });

  it("show every finding, and elided lines hold neither body nor signature", () => {
    const findings = new Set<string>();
    for (const name of namesIn("excerpts")) {
      const vector = readObject(join(fixturesDir, "excerpts", name));
      findings.add(asString(vector.expected_finding));
      if (vector.expected_finding !== "ok") continue;
      const elided = linesOf(vector)
        .map((line) => asObject(JSON.parse(line) as Json))
        .filter((line) => line.elided === true);
      expect(String(elided.length)).toBe(asObject(vector.excerpt).elided_count);
      for (const line of elided) {
        expect(Object.keys(line).sort()).toEqual([
          "body_hash",
          "elided",
          "entry_version",
          "ledger_id",
          "position",
          "prev_entry_hash",
        ]);
      }
    }
    expect([...findings].sort()).toEqual([
      "body_hash_mismatch",
      "chain_break",
      "entry_hash_mismatch",
      "not_an_entry",
      "ok",
      "wrong_elided_count",
      "wrong_end",
      "wrong_log",
      "wrong_position",
    ]);
  });
});

describe("redaction policies", () => {
  const redaction = readObject(join(schemasDir, "export-redaction.json"));
  const policies = asArray(redaction.policies).map(asObject);
  const eventTypes = asObject(readObject(join(schemasDir, "event-types.json")).event_types);
  type Leaf = { readonly nullable: boolean; readonly types: ReadonlySet<string> };

  /** Every member that holds a value, by its path, with the types its contract allows. */
  function leavesOf(schema: JsonObject): ReadonlyMap<string, Leaf> {
    const leaves = new Map<string, Leaf>();
    const variants = (value: JsonObject): JsonObject[] => {
      if (typeof value.$ref === "string") {
        return variants(asObject(asObject(schema.$defs)[value.$ref.split("/").at(-1) ?? ""]));
      }
      // Choices beside the members of an object only narrow them.
      const choices = value.properties === undefined ? (value.anyOf ?? value.oneOf) : undefined;
      return choices === undefined ? [value] : asArray(choices).map(asObject).flatMap(variants);
    };
    const walk = (value: JsonObject, path: string): void => {
      const all = variants(value);
      const object = all.find((variant) => variant.properties !== undefined);
      if (object !== undefined) {
        for (const [name, member] of Object.entries(asObject(object.properties))) {
          walk(asObject(member), path === "" ? name : `${path}.${name}`);
        }
        return;
      }
      const items = all.find((variant) => variant.items !== undefined)?.items;
      if (items !== undefined && variants(asObject(items)).some((item) => item.properties)) {
        walk(asObject(items), `${path}[]`);
        return;
      }
      const types = new Set(
        all.flatMap((variant) =>
          Array.isArray(variant.type)
            ? variant.type.map(asString)
            : typeof variant.type === "string"
              ? [variant.type]
              : [],
        ),
      );
      leaves.set(path, { nullable: types.has("null"), types });
    };
    walk(schema, "");
    return leaves;
  }
  const texts = (value: Json | undefined) => asArray(value ?? []).map(asString);

  function expectOneRuleEach(rules: JsonObject, leaves: ReadonlyMap<string, Leaf>): void {
    const named = [...texts(rules.keep), ...texts(rules.remove), ...texts(rules.mask)];
    expect([...named].sort()).toEqual([...leaves.keys()].sort());
    for (const path of texts(rules.remove)) {
      expect(leaves.get(path)?.nullable, `${path} can be null`).toBe(true);
    }
    for (const path of texts(rules.mask)) {
      expect(leaves.get(path)?.types.has("string"), `${path} is a text`).toBe(true);
    }
    for (const [marked, removed] of Object.entries(asObject(rules.mark ?? {}))) {
      expect(texts(rules.keep)).toContain(marked);
      expect([...texts(rules.remove), ...texts(rules.mask)]).toContain(asString(removed));
    }
  }

  it.each(policies.map((policy) => [asString(policy.policy_id), policy] as const))(
    "%s has one rule for every member of every contract it covers",
    (_id, policy) => {
      const set = new Set(texts(policy.set));
      const envelope = [
        ...leavesOf(readObject(join(schemasDir, "envelope.v1.schema.json"))),
      ].filter(([path]) => !set.has(path.split(".")[0] ?? ""));
      expectOneRuleEach(asObject(policy.envelope), new Map(envelope));
      const metadata = asObject(policy.metadata);
      expect(Object.keys(metadata).sort()).toEqual(Object.keys(eventTypes).sort());
      for (const [type, rules] of Object.entries(metadata)) {
        const file = asString(asObject(eventTypes[type]).schema_file);
        expectOneRuleEach(asObject(rules), leavesOf(readObject(join(schemasDir, file))));
      }
    },
  );

  it.each(policies.map((policy) => [asString(policy.policy_id), policy] as const))(
    "%s leaves records that still satisfy their contracts, without what it removes",
    (_id, policy) => {
      const rulesOf = (stated: JsonObject): RedactionRules => ({
        keep: new Set(texts(stated.keep)),
        remove: new Set(texts(stated.remove)),
        mask: new Set(texts(stated.mask)),
        mark: asObject(stated.mark ?? {}) as Record<string, string>,
      });
      const examples: Readonly<Record<string, string>> = {
        "sensor.process": "process-exec-exit.synthetic.v1.jsonl",
        "sensor.file": "file-net/file-events.synthetic.v1.jsonl",
        "sensor.network": "file-net/network-events.synthetic.v1.jsonl",
        "sensor.lifecycle": "lifecycle/lifecycle-events.synthetic.v1.jsonl",
      };
      expect(Object.keys(examples).sort()).toEqual(Object.keys(eventTypes).sort());
      for (const [type, file] of Object.entries(examples)) {
        const schema = readObject(
          join(schemasDir, asString(asObject(eventTypes[type]).schema_file)),
        );
        const validate = ajv.compile(schema);
        const rules = rulesOf(asObject(asObject(policy.metadata)[type]));
        const events = readFileSync(join(contractsDir, "fixtures", "sensor", file), "utf8")
          .trimEnd()
          .split("\n")
          .map((line) => asObject(JSON.parse(line) as Json));
        expect(events.length).toBeGreaterThan(0);
        for (const event of events) {
          const redacted = redact(rules, event);
          expect(validate(redacted), `${type} ${ajv.errorsText(validate.errors)}`).toBe(true);
          expect(redacted.synthetic_workload_id ?? null).toBeNull();
          if (typeof event.path === "string") {
            expect([redacted.path, redacted.path_redaction]).toEqual(["<redacted>", "redacted"]);
          }
        }
      }
      const envelopes = join(contractsDir, "fixtures", "evidence", "envelope", "valid");
      for (const name of readdirSync(envelopes).filter((file) => file.endsWith(".envelope.json"))) {
        const original = readObject(join(envelopes, name));
        const derived = {
          ...redact(rulesOf(asObject(policy.envelope)), original),
          evidence_id: original.evidence_id ?? null,
          metadata: {},
          derived_from: [original.evidence_id ?? null],
          transformation: { name: "export_redaction", version: "development-default:1" },
        };
        expect(satisfies(urn("envelope"), derived), name).toBe(true);
      }
    },
  );

  it("are never changed: another rule is another version", () => {
    const hashes = policies.map((policy) => [
      `${asString(policy.policy_id)}:${asString(policy.policy_version)}`,
      fileHash(canonicalize(policy)),
    ]);
    expect(hashes).toEqual([
      [
        "development-default:1",
        "sha256:de8f862c33c69459f4191eea01827f26e6976444d79ba45b150c989e9010d516",
      ],
    ]);
  });
});

describe("export manifests", () => {
  it.each(namesIn("manifests"))("%s satisfies the schema and the reader rules", (name) => {
    const file = readObject(join(fixturesDir, "manifests", name));
    expect(satisfies(urn("export-manifest"), file.document ?? null)).toBe(true);
    expect(readerAccepts(manifestOf(file), roles)).toBe(true);
    expect(manifestHash(manifestOf(file))).toBe(file.manifest_hash);
  });

  it.each(namesIn("refused"))("refused/%s", (name) => {
    const file = readObject(join(fixturesDir, "refused", name));
    const manifest = asObject(file.manifest);
    const signature = asObject(asObject(golden("full").document).signature);
    const schemaAccepts = satisfies(urn("export-manifest"), { manifest, signature });
    expect(schemaAccepts).toBe(file.schema_refuses !== true);
    if (schemaAccepts) expect(readerAccepts(manifest, roles)).toBe(false);
  });

  it("name the bytes of the ledger excerpts", () => {
    const files = asArray(manifestOf(golden("full")).files).map(asObject);
    for (const [role, vector] of [
      ["evidence_ledger", "evidence-with-elided-entries"],
      ["custody_ledger", "custody-from-the-start"],
    ]) {
      const excerpt = readObject(join(fixturesDir, "excerpts", `${vector}.json`));
      const bytes = linesOf(excerpt)
        .map((line) => `${line}\n`)
        .join("");
      const file = files.find((entry) => entry.role === role);
      expect(file?.file_hash).toBe(fileHash(bytes));
      expect(file?.bytes).toBe(String(Buffer.byteLength(bytes)));
    }
  });

  it("show every role, and withheld reasons from the registry", () => {
    const shown = new Set(
      ["full", "redacted"].flatMap((name) =>
        asArray(manifestOf(golden(name)).files).map((file) => asString(asObject(file).role)),
      ),
    );
    expect([...shown].sort()).toEqual(Object.keys(roles).sort());
    const reasons = asArray(manifestOf(golden("full")).withheld).map((item) =>
      asString(asObject(item).reason),
    );
    expect(reasons).toEqual(Object.keys(asObject(registry.withheld_reasons)).sort());
  });

  it("no role that a redacted export allows holds source material", () => {
    const allowed = Object.keys(roles).filter((name) => roles[name]?.mode !== "full");
    for (const name of ["envelopes", "source_records", "acquired_object"]) {
      expect(allowed).not.toContain(name);
    }
    expect(allowed).toContain("redacted_envelopes");
  });

  it("signatures bind the manifest, the key and the domain", () => {
    const vectors = readObject(join(fixturesDir, "signatures.json"));
    const cases = asArray(vectors.cases).map(asObject);
    expect(cases.filter((entry) => entry.expected_valid === true)).toHaveLength(1);
    for (const entry of cases) {
      expect(
        exportSignatureValid(
          asObject(entry.document),
          asString(vectors.key_id),
          asString(vectors.public_key),
        ),
        asString(entry.name),
      ).toBe(entry.expected_valid);
    }
  });
});

describe("the bodies of an evidence ledger cannot be guessed from their hashes", () => {
  it("every entry type requires the salt", () => {
    const definitions = asObject(readObject(join(schemasDir, "ledger-entry.v1.schema.json")).$defs);
    const bodies = Object.keys(definitions).filter((name) => name.endsWith("_body"));
    expect(bodies.length).toBeGreaterThan(0);
    for (const name of bodies) {
      expect(asArray(asObject(definitions[name]).required), name).toContain("salt");
    }
  });
});
