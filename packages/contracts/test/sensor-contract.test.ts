import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  EVENT_TYPES,
  FIXTURE_ERROR_CODES,
  FIXTURE_READER_LIMITS,
  MAX_COMM_BYTES,
  MAX_IDENTIFIER_LENGTH,
  PROCESS_EVENT_SCHEMA_ID,
  PROCESS_EVENT_SCHEMA_MINOR,
  PROCESS_EVENT_V1_1_FIELDS,
  PROCESS_EVENT_V1_SCHEMA_FILE,
  RESOLUTION_METHODS,
  SOURCE_KINDS,
  ATTRIBUTION_CONFIDENCES,
  ATTRIBUTION_METHODS,
  WORKLOAD_ATTRIBUTION_FIELDS,
  WORKLOAD_CLASSES,
  type FixtureErrorCode,
} from "../src/index";
import {
  createProcessEventReader,
  findDuplicateKey,
  isRealUtcTime,
  type ReaderError,
} from "./support/process-event-reader";

interface ExpectedError {
  line: number;
  field: string;
  code: FixtureErrorCode;
}

interface Expectations {
  error_codes: string[];
  limits: {
    max_line_bytes: number;
    max_records: number;
    max_errors: number;
    max_comm_bytes: number;
  };
  valid: {
    file: string;
    record_count: number;
    event_types: string[];
    process_keys: { pid: number; start_time_ns: string; boot_id: string }[];
    ignored_fields: { line: number; field: string }[];
  }[];
  invalid: { file: string; errors: ExpectedError[] }[];
  /** Files of the other sensor contracts (file and network events), not process fixtures. */
  other_contracts: { file: string; schema: string; record_count: number }[];
}

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "sensor");
const schema = JSON.parse(
  readFileSync(join(contractsDir, PROCESS_EVENT_V1_SCHEMA_FILE), "utf8"),
) as {
  properties: Record<string, Record<string, unknown>>;
  $defs: Record<
    string,
    { properties: Record<string, Record<string, unknown>>; required?: string[] }
  >;
  required: string[];
};
const expectations = JSON.parse(
  readFileSync(join(fixturesDir, "expectations.json"), "utf8"),
) as Expectations;
const read = createProcessEventReader(schema);
const fixture = (file: string) => readFileSync(join(fixturesDir, file));
const utf8 = (text: string) => new TextEncoder().encode(text);

const byPosition = (a: { line: number; field: string }, b: { line: number; field: string }) =>
  a.line - b.line || a.field.localeCompare(b.field);
const comparable = (errors: readonly (ReaderError | ExpectedError)[]) =>
  errors.map(({ line, field, code }) => ({ line, field, code })).sort(byPosition);

function listFixtureFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listFixtureFiles(path);
    return name.endsWith(".jsonl") ? [relative(fixturesDir, path).split("\\").join("/")] : [];
  });
}

const firstValidLine = () => {
  const text = fixture("process-exec-exit.synthetic.v1.jsonl").toString("utf8");
  return JSON.parse(text.slice(0, text.indexOf("\n"))) as Record<string, unknown> & {
    process: Record<string, unknown>;
  };
};

describe("process-event v1 schema", () => {
  it("compiles in strict JSON Schema draft 2020-12 mode", () => {
    const ajv = new Ajv2020({ strict: true, allowUnionTypes: true });
    expect(() => ajv.compile(schema)).not.toThrow();
  });

  it("matches the TypeScript constants", () => {
    expect(schema.properties["schema"]?.["const"]).toBe(PROCESS_EVENT_SCHEMA_ID);
    expect(schema.properties["event_type"]?.["enum"]).toEqual([...EVENT_TYPES]);
    expect(schema.properties["source_kind"]?.["enum"]).toEqual([...SOURCE_KINDS]);
    expect(schema.$defs["process"]?.properties["comm"]?.["maxLength"]).toBe(MAX_COMM_BYTES);
    expect(schema.properties["collector_id"]?.["pattern"]).toBe(
      `^[A-Za-z0-9._-]{1,${MAX_IDENTIFIER_LENGTH}}$`,
    );
  });

  it("requires every 1.0 field, so that unknown values are explicit nulls", () => {
    const v1_1 = new Set<string>(PROCESS_EVENT_V1_1_FIELDS);
    expect([...schema.required].sort()).toEqual(
      Object.keys(schema.properties)
        .filter((name) => !v1_1.has(name))
        .sort(),
    );
    for (const name of PROCESS_EVENT_V1_1_FIELDS) expect(schema.required).not.toContain(name);
  });

  it("describes the 1.1 fields as the TypeScript constants do", () => {
    expect(schema.properties["schema_version"]?.["pattern"]).toBeDefined();
    expect(
      new RegExp(String(schema.properties["schema_version"]?.["pattern"])).test(
        `1.${PROCESS_EVENT_SCHEMA_MINOR}`,
      ),
    ).toBe(true);
    for (const name of PROCESS_EVENT_V1_1_FIELDS) expect(schema.properties).toHaveProperty(name);
    expect(schema.$defs["workload"]?.properties["resolution_method"]?.["enum"]).toEqual([
      ...RESOLUTION_METHODS,
    ]);
    const workload = schema.$defs["workload"]?.properties ?? {};
    expect(Object.keys(workload)).toEqual([
      "id",
      "resolution_method",
      ...WORKLOAD_ATTRIBUTION_FIELDS,
    ]);
    expect(workload["attribution_method"]?.["enum"]).toEqual([...ATTRIBUTION_METHODS]);
    expect(workload["confidence"]?.["enum"]).toEqual([...ATTRIBUTION_CONFIDENCES]);
    expect(workload["workload_class"]?.["enum"]).toEqual([...WORKLOAD_CLASSES, null]);
    expect(schema.$defs["workload"]?.required).toEqual(["id", "resolution_method"]);
  });

  it("accepts the 1.1 fields in a 1.1 record (the reader rejects them in 1.0 records)", () => {
    const validate = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true }).compile(
      schema,
    );
    const record = firstValidLine();
    const v1_1 = {
      ...record,
      workload: { id: "wl-synthetic-0001", resolution_method: "static_cgroup_map" },
      config_version: "cfg-1",
      time_uncertainty_ns: null,
    };
    expect(validate({ ...v1_1, schema_version: "1.1" }), JSON.stringify(validate.errors)).toBe(
      true,
    );
    // Phase 1D (1.2): the attribution details are optional members of the workload block.
    const v1_2 = {
      ...v1_1,
      schema_version: "1.2",
      workload: {
        id: "wl-synthetic-0001",
        resolution_method: "static_cgroup_map",
        attribution_method: "configured_cgroup",
        confidence: "high",
        workload_class: "synthetic_test",
        workspace_id: "ws-synthetic-1",
        run_id: null,
        container_id: null,
      },
    };
    expect(validate(v1_2), JSON.stringify(validate.errors)).toBe(true);
    for (const [name, value] of [
      ["attribution_method", "guessed"],
      ["confidence", "certain"],
      ["workload_class", "production"],
      ["workspace_id", "has space"],
      ["container_id", "ABCDEF"],
      ["container_id", "0".repeat(63)],
      ["unknown_member", 1],
    ] as const) {
      expect(validate({ ...v1_2, workload: { ...v1_2.workload, [name]: value } }), name).toBe(
        false,
      );
    }
    // resolution_method none means the workload is unknown: its id must be null.
    expect(
      validate({
        ...v1_1,
        schema_version: "1.1",
        workload: { id: "wl-synthetic-0001", resolution_method: "none" },
      }),
    ).toBe(false);
  });
});

describe("expectations file", () => {
  it("lists every fixture file exactly once", () => {
    const listed = [
      ...expectations.valid,
      ...expectations.invalid,
      ...expectations.other_contracts,
    ].map((entry) => entry.file);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(listFixtureFiles(fixturesDir).sort());
  });

  it("uses the shared error codes and reader limits", () => {
    expect(expectations.error_codes).toEqual([...FIXTURE_ERROR_CODES]);
    expect(expectations.limits).toEqual({
      max_line_bytes: FIXTURE_READER_LIMITS.maxLineBytes,
      max_records: FIXTURE_READER_LIMITS.maxRecords,
      max_errors: FIXTURE_READER_LIMITS.maxErrors,
      max_comm_bytes: MAX_COMM_BYTES,
    });
    for (const entry of expectations.invalid) {
      for (const expected of entry.errors) expect(FIXTURE_ERROR_CODES).toContain(expected.code);
    }
  });
});

describe("valid fixtures", () => {
  for (const expected of expectations.valid) {
    it(`${expected.file} reads cleanly and matches the shared expectations`, () => {
      const result = read(fixture(expected.file));
      expect(result.errors).toEqual([]);
      expect(result.events).toHaveLength(expected.record_count);
      expect(result.events.map((event) => event.event_type)).toEqual(expected.event_types);
      expect(
        result.events.map((event) => ({
          pid: event.process.pid,
          start_time_ns: event.process.start_time_ns,
          boot_id: event.boot_id,
        })),
      ).toEqual(expected.process_keys);
      expect(result.ignoredFields.sort(byPosition)).toEqual(
        [...expected.ignored_fields].sort(byPosition),
      );
    });
  }

  it("validates each 1.0 record directly against the schema", () => {
    const validate = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true }).compile(
      schema,
    );
    const lines = fixture("process-exec-exit.synthetic.v1.jsonl")
      .toString("utf8")
      .trimEnd()
      .split("\n");
    for (const line of lines)
      expect(validate(JSON.parse(line)), JSON.stringify(validate.errors)).toBe(true);
  });

  it("validates the native golden stream (1.2 records) directly against the schema", () => {
    const validate = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true }).compile(
      schema,
    );
    const lines = fixture("normalized/mock-stream.v1.jsonl").toString("utf8").trimEnd().split("\n");
    expect(lines).toHaveLength(14);
    for (const line of lines) {
      const record = JSON.parse(line) as Record<string, unknown>;
      expect(record["schema_version"]).toBe(`1.${PROCESS_EVENT_SCHEMA_MINOR}`);
      expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
      const workload = record["workload"] as Record<string, unknown>;
      expect(Object.keys(workload)).toEqual([
        "id",
        "resolution_method",
        ...WORKLOAD_ATTRIBUTION_FIELDS,
      ]);
    }
  });

  it("never label synthetic data as live and keep sequences strictly increasing per stream", () => {
    for (const expected of expectations.valid) {
      const bytes = fixture(expected.file);
      expect(bytes.toString("utf8")).not.toContain("live_kernel");
      const last = new Map<string, bigint>();
      for (const event of read(bytes).events) {
        expect(event.source_kind).toBe("synthetic_fixture");
        const stream = `${event.collector_id}/${event.boot_id}/${event.stream_epoch}`;
        const sequence = BigInt(event.sequence);
        expect(sequence > (last.get(stream) ?? -1n)).toBe(true);
        last.set(stream, sequence);
      }
    }
  });

  it("covers the required shapes: exec and exit, parent and child, PID reuse, unknown values", () => {
    const events = read(fixture("process-exec-exit.synthetic.v1.jsonl")).events;
    const startsByPid = new Map<number, Set<string>>();
    for (const event of events) {
      const starts = startsByPid.get(event.process.pid) ?? new Set<string>();
      starts.add(event.process.start_time_ns);
      startsByPid.set(event.process.pid, starts);
    }
    expect([...startsByPid.values()].some((starts) => starts.size > 1)).toBe(true);
    expect(events.some((event) => event.parent === null)).toBe(true);
    expect(events.some((event) => event.parent !== null)).toBe(true);
    expect(events.some((event) => event.observed_time_utc === null)).toBe(true);
    expect(events.some((event) => event.process.comm === null)).toBe(true);
    expect(new Set(events.map((event) => event.event_type))).toEqual(new Set(EVENT_TYPES));
  });
});

describe("invalid fixtures", () => {
  for (const expected of expectations.invalid) {
    it(`${expected.file} reports exactly the expected errors and no events count as loaded`, () => {
      const result = read(fixture(expected.file));
      expect(comparable(result.errors)).toEqual(comparable(expected.errors));
    });
  }
});

describe("fixture hygiene", () => {
  it("contains no machine-specific paths, host names or e-mail addresses", () => {
    for (const file of [...listFixtureFiles(fixturesDir), "expectations.json"]) {
      const text = fixture(file).toString("latin1");
      expect(text, file).not.toMatch(
        /\/(Users|home|root)\/|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/,
      );
    }
  });
});

describe("reader rules beyond the fixture files", () => {
  const line = (record: unknown) => `${JSON.stringify(record)}\n`;

  it("accepts the largest unsigned 64-bit value and rejects the next one", () => {
    const record = firstValidLine();
    expect(read(utf8(line({ ...record, sequence: "18446744073709551615" }))).errors).toEqual([]);
    expect(
      comparable(read(utf8(line({ ...record, sequence: "18446744073709551616" }))).errors),
    ).toEqual([{ line: 1, field: "sequence", code: "invalid_value" }]);
  });

  it("treats integral numbers written with a fraction as integers, like JSON Schema", () => {
    const record = firstValidLine();
    const text = line(record).replace('"pid":4100', '"pid":4100.0');
    expect(read(utf8(text)).errors).toEqual([]);
    const fractional = line(record).replace('"pid":4100', '"pid":4100.5');
    expect(comparable(read(utf8(fractional)).errors)).toEqual([
      { line: 1, field: "process.pid", code: "invalid_type" },
    ]);
  });

  it("accepts a last line without a newline and an empty input", () => {
    expect(read(utf8(JSON.stringify(firstValidLine()))).events).toHaveLength(1);
    expect(read(new Uint8Array())).toEqual({ events: [], errors: [], ignoredFields: [] });
  });

  it("rejects a blank line after the final record", () => {
    expect(comparable(read(utf8(`${line(firstValidLine())}\n`)).errors)).toEqual([
      { line: 2, field: "", code: "malformed_json" },
    ]);
  });

  it("stops at the record and error limits on the first line it does not read", () => {
    const malformed = (line: number) => ({ line, field: "", code: "malformed_json" });
    const fewRecords = createProcessEventReader(schema, {
      maxLineBytes: 4096,
      maxRecords: 2,
      maxErrors: 3,
    });
    expect(comparable(fewRecords(utf8("{\n{\n{\n{\n{\n")).errors)).toEqual([
      malformed(1),
      malformed(2),
      { line: 3, field: "", code: "too_many_records" },
    ]);
    const fewErrors = createProcessEventReader(schema, {
      maxLineBytes: 4096,
      maxRecords: 10,
      maxErrors: 3,
    });
    expect(comparable(fewErrors(utf8("{\n{\n{\n{\n")).errors)).toEqual([
      malformed(1),
      malformed(2),
      malformed(3),
      { line: 4, field: "", code: "too_many_errors" },
    ]);
    expect(comparable(fewErrors(utf8("{\n{\n{\n")).errors)).toEqual([
      malformed(1),
      malformed(2),
      malformed(3),
    ]);
  });

  it("reads a line of exactly maxLineBytes bytes and stops at one byte more", () => {
    const small = createProcessEventReader(schema, {
      maxLineBytes: 5,
      maxRecords: 10,
      maxErrors: 10,
    });
    expect(comparable(small(utf8("12345\n123456\n1\n")).errors)).toEqual([
      { line: 1, field: "", code: "invalid_type" },
      { line: 2, field: "", code: "line_too_long" },
    ]);
  });

  it("reports nested duplicate keys with their path", () => {
    expect(findDuplicateKey('{"process":{"pid":1,"pid":2}}')).toBe("process.pid");
    expect(findDuplicateKey('{"a":"\\"a\\"","b":[{"a":1}],"c":{"a":1}}')).toBeNull();
    expect(findDuplicateKey('{"a":1,"\\u0061":2}')).toBe("a");
  });

  it("checks calendar validity of observed_time_utc", () => {
    expect(isRealUtcTime("2028-02-29T23:59:59.123456789Z")).toBe(true);
    expect(isRealUtcTime("2026-02-29T00:00:00Z")).toBe(false);
    expect(isRealUtcTime("2026-01-01T24:00:00Z")).toBe(false);
    expect(isRealUtcTime("2026-12-31T23:59:60Z")).toBe(false);
    expect(isRealUtcTime("2026-01-01T00:00:00+00:00")).toBe(false);
  });
});
