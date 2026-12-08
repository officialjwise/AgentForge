import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import {
  ADDRESS_SCOPES,
  FILE_EVENT_FIELDS,
  FILE_EVENT_SCHEMA_ID,
  FILE_EVENT_SCHEMA_MINOR,
  FILE_EVENT_V1_SCHEMA_FILE,
  FILE_OPERATIONS,
  NETWORK_ATTRIBUTIONS,
  NETWORK_EVENT_OWN_FIELDS,
  NETWORK_EVENT_SCHEMA_ID,
  NETWORK_EVENT_SCHEMA_MINOR,
  NETWORK_EVENT_V1_SCHEMA_FILE,
  NETWORK_FAMILIES,
  NETWORK_OPERATIONS,
  NETWORK_OPERATIONS_RESERVED,
  OPEN_FLAG_ABIS,
  PATH_REDACTIONS,
  PATH_RESOLUTION_UNRESOLVED,
  PROCESS_EVENT_V1_SCHEMA_FILE,
  REDACTED_MARKER,
  SOURCE_KINDS,
  TCP_STATES,
  type FileEventV1,
  type NetworkEventV1,
} from "../src/index";

// File and network event contracts (Phase 1C). The two .jsonl files are written by the native
// normalizer (native/forge-sensor/tests/unit/file_net_normalizer_test.cpp) and compared there
// byte for byte, so these tests check that what the C++ code writes is what the schemas describe.
// Every record is a synthetic fixture: no kernel was observed to produce it.

const contractsDir = fileURLToPath(new URL("..", import.meta.url));
const fixturesDir = join(contractsDir, "fixtures", "sensor", "file-net");

type Schema = {
  required: string[];
  properties: Record<string, Record<string, unknown>>;
  $defs: Record<string, Record<string, unknown>>;
};

function readSchema(file: string): Schema {
  return JSON.parse(readFileSync(join(contractsDir, file), "utf8")) as Schema;
}

function readLines<T>(name: string): T[] {
  const text = readFileSync(join(fixturesDir, name), "utf8");
  expect(text.endsWith("\n")).toBe(true);
  return text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as T);
}

const fileSchema = readSchema(FILE_EVENT_V1_SCHEMA_FILE);
const networkSchema = readSchema(NETWORK_EVENT_V1_SCHEMA_FILE);
const fileEvents = () => readLines<FileEventV1>("file-events.synthetic.v1.jsonl");
const networkEvents = () => readLines<NetworkEventV1>("network-events.synthetic.v1.jsonl");

function compile(schema: Schema) {
  return new Ajv2020({ allErrors: true, strict: true }).compile(schema);
}

// What must never appear in an event: these are the kinds of data the sensor does not collect.
const FORBIDDEN_KEYS = [
  "content",
  "payload",
  "data",
  "argv",
  "args",
  "env",
  "environment",
  "cwd",
  "filename",
  "resolved_path",
  "inode",
  "hash",
  "path_hash",
  "bytes",
  "fd",
] as const;

describe("file event schema v1", () => {
  it("is a valid draft 2020-12 schema that closes the record", () => {
    expect(() => compile(fileSchema)).not.toThrow();
    expect((fileSchema as unknown as Record<string, unknown>)["additionalProperties"]).toBe(false);
  });

  it("matches the TypeScript constants", () => {
    expect(fileSchema.properties["schema"]?.["const"]).toBe(FILE_EVENT_SCHEMA_ID);
    expect(fileSchema.properties["operation"]?.["enum"]).toEqual([...FILE_OPERATIONS]);
    expect(fileSchema.properties["path_redaction"]?.["enum"]).toEqual([...PATH_REDACTIONS]);
    expect(fileSchema.properties["path_resolution"]?.["const"]).toBe(PATH_RESOLUTION_UNRESOLVED);
    expect(fileSchema.properties["source_kind"]?.["enum"]).toEqual([...SOURCE_KINDS]);
    expect(Object.keys(fileSchema.properties)).toEqual([...FILE_EVENT_FIELDS]);
    expect(fileSchema.required).toEqual([...FILE_EVENT_FIELDS]);
    expect(FILE_EVENT_SCHEMA_MINOR).toBe(0);
  });

  it("has no field for file contents, arguments, a resolved path or a returned descriptor", () => {
    for (const key of FORBIDDEN_KEYS) {
      expect(Object.keys(fileSchema.properties), key).not.toContain(key);
    }
  });

  it("shares the process and workload blocks with the process event contract", () => {
    const processSchema = readSchema(PROCESS_EVENT_V1_SCHEMA_FILE);
    const withoutDescription = (value: Record<string, unknown> | undefined) => {
      const { description: _ignored, ...rest } = value ?? {};
      return rest;
    };
    for (const name of ["source_kind", "collector_id", "boot_id", "observed_time_utc"]) {
      expect(withoutDescription(fileSchema.properties[name]), name).toEqual(
        withoutDescription(processSchema.properties[name]),
      );
      expect(withoutDescription(networkSchema.properties[name]), name).toEqual(
        withoutDescription(processSchema.properties[name]),
      );
    }
  });
});

describe("file event fixture", () => {
  it("validates every record and is synthetic only", () => {
    const validate = compile(fileSchema);
    const records = fileEvents();
    expect(records.length).toBe(8);
    for (const record of records) {
      expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
      expect(record.source_kind).toBe("synthetic_fixture");
      expect(record.schema_version).toBe(`1.${FILE_EVENT_SCHEMA_MINOR}`);
      expect(Object.keys(record)).toEqual([...FILE_EVENT_FIELDS]);
    }
  });

  it("covers every operation, every redaction outcome, success and failure", () => {
    const records = fileEvents();
    expect(new Set(records.map((record) => record.operation))).toEqual(new Set(FILE_OPERATIONS));
    expect(new Set(records.map((record) => record.path_redaction))).toEqual(
      new Set(PATH_REDACTIONS),
    );
    expect(records.some((record) => record.result === "ok")).toBe(true);
    expect(records.some((record) => record.result === "ENOENT" && record.errno === 2)).toBe(true);
    const abis = records.map((record) => record.flags?.abi).filter((abi) => abi != null);
    expect(new Set(abis)).toEqual(new Set(OPEN_FLAG_ABIS));
  });

  it("writes a redacted path as the marker or a rule prefix followed by the marker", () => {
    for (const record of fileEvents()) {
      if (record.path_redaction === "redacted") expect(record.path).toBe(REDACTED_MARKER);
      if (record.path_redaction === "prefix_only") {
        expect(record.path?.endsWith(`/${REDACTED_MARKER}`)).toBe(true);
      }
      if (record.path_redaction === "unavailable") expect(record.path).toBeNull();
      if (record.path_redaction === "verbatim") {
        // Verbatim paths in the fixture are all under the synthetic root.
        expect(record.path?.startsWith("/srv/synthetic/work/")).toBe(true);
      }
    }
  });

  it("carries rename fields on rename records only", () => {
    for (const record of fileEvents()) {
      if (record.operation === "rename") {
        expect(record.new_dirfd).not.toBeNull();
        expect(record.new_path_redaction).not.toBeNull();
        expect(record.mode).toBeNull();
      } else {
        expect(record.new_dirfd).toBeNull();
        expect(record.new_path).toBeNull();
        expect(record.new_path_truncated).toBeNull();
        expect(record.new_path_redaction).toBeNull();
      }
    }
  });

  it("rejects records that break the contract", () => {
    const validate = compile(fileSchema);
    const base = () => fileEvents()[0] as unknown as Record<string, unknown>;
    const broken: [string, (record: Record<string, unknown>) => void][] = [
      ["unknown key", (r) => (r["content"] = "x")],
      ["returned descriptor", (r) => (r["fd"] = 3)],
      ["unknown operation", (r) => (r["operation"] = "read")],
      ["unknown redaction", (r) => (r["path_redaction"] = "hashed")],
      ["resolved path claim", (r) => (r["path_resolution"] = "resolved")],
      ["ok with an errno", (r) => (r["errno"] = 2)],
      ["failure without an errno", (r) => (r["result"] = "ENOENT")],
      ["unavailable with a path", (r) => (r["path_redaction"] = "unavailable")],
      ["verbatim without a path", (r) => (r["path"] = null)],
      ["rename fields on an open", (r) => (r["new_path"] = "/srv/synthetic/work/x")],
      ["numeric sequence", (r) => (r["sequence"] = 1)],
      ["missing tid", (r) => delete r["tid"]],
      ["missing policy version", (r) => delete r["redaction_policy_version"]],
      ["cwd with a descriptor", (r) => (r["dirfd"] = { kind: "cwd", fd: 3 })],
      ["descriptor without a number", (r) => (r["dirfd"] = { kind: "descriptor", fd: null })],
      ["unknown source kind", (r) => (r["source_kind"] = "live")],
    ];
    for (const [name, change] of broken) {
      const record = base();
      change(record);
      expect(validate(record), name).toBe(false);
    }
    expect(validate(base())).toBe(true);
  });
});

describe("network event schema v1", () => {
  it("is a valid draft 2020-12 schema that closes the record", () => {
    expect(() => compile(networkSchema)).not.toThrow();
    expect((networkSchema as unknown as Record<string, unknown>)["additionalProperties"]).toBe(
      false,
    );
  });

  it("matches the TypeScript constants and reserves what no collector emits yet", () => {
    expect(networkSchema.properties["schema"]?.["const"]).toBe(NETWORK_EVENT_SCHEMA_ID);
    expect(networkSchema.properties["operation"]?.["enum"]).toEqual([
      ...NETWORK_OPERATIONS,
      ...NETWORK_OPERATIONS_RESERVED,
    ]);
    expect(networkSchema.properties["family"]?.["enum"]).toEqual([...NETWORK_FAMILIES]);
    expect(networkSchema.properties["old_state"]?.["enum"]).toEqual([...TCP_STATES]);
    expect(networkSchema.properties["new_state"]?.["enum"]).toEqual([...TCP_STATES]);
    expect(networkSchema.properties["addr_scope"]?.["enum"]).toEqual([...ADDRESS_SCOPES]);
    expect(networkSchema.properties["attribution"]?.["enum"]).toEqual([...NETWORK_ATTRIBUTIONS]);
    const own: readonly string[] = NETWORK_EVENT_OWN_FIELDS;
    expect(Object.keys(networkSchema.properties).filter((name) => own.includes(name))).toEqual([
      ...NETWORK_EVENT_OWN_FIELDS,
    ]);
    expect(networkSchema.required).toEqual(Object.keys(networkSchema.properties));
    expect(NETWORK_EVENT_SCHEMA_MINOR).toBe(0);
  });

  it("has no field for payloads, byte counts or host names", () => {
    for (const key of [
      ...FORBIDDEN_KEYS,
      "hostname",
      "sni",
      "url",
      "bytes_sent",
      "bytes_received",
    ]) {
      expect(Object.keys(networkSchema.properties), key).not.toContain(key);
    }
  });
});

describe("network event fixture", () => {
  it("validates every record and is synthetic only", () => {
    const validate = compile(networkSchema);
    const records = networkEvents();
    expect(records.length).toBe(7);
    for (const record of records) {
      expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
      expect(record.source_kind).toBe("synthetic_fixture");
      expect(record.schema_version).toBe(`1.${NETWORK_EVENT_SCHEMA_MINOR}`);
      expect(record.protocol).toBe("tcp");
      expect(record.direction).toBe("outbound");
      expect((NETWORK_OPERATIONS as readonly string[]).includes(record.operation)).toBe(true);
    }
  });

  it("uses only loopback and documentation addresses", () => {
    // RFC 5737 and RFC 3849 ranges: no fixture names a real host.
    const allowed =
      /^(127\.0\.0\.1|::1|192\.0\.2\.\d+|198\.51\.100\.\d+|203\.0\.113\.\d+|2001:db8::[0-9a-f]+)$/;
    for (const record of networkEvents()) {
      for (const address of [record.src_addr, record.dst_addr]) {
        if (address !== null) expect(address).toMatch(allowed);
      }
      if (record.dst_addr === "127.0.0.1" || record.dst_addr === "::1") {
        expect(record.addr_scope).toBe("loopback");
      } else {
        expect(record.addr_scope).toBe("unknown");
      }
    }
  });

  it("attributes the connect to the calling process and later states to the socket map", () => {
    for (const record of networkEvents()) {
      if (record.operation === "tcp_connect") {
        expect(record.attribution).toBe("process_context");
        expect(record.old_state).toBe("close");
        // The source port is not assigned yet when the connect call is observed.
        expect(record.src_port).toBeNull();
      } else {
        expect(record.attribution).toBe("socket_map");
      }
    }
  });

  it("links the events of one connection by socket cookie, in sequence order", () => {
    const byCookie = new Map<string, NetworkEventV1[]>();
    for (const record of networkEvents()) {
      if (record.socket_cookie === null) continue;
      byCookie.set(record.socket_cookie, [...(byCookie.get(record.socket_cookie) ?? []), record]);
    }
    const complete = byCookie.get("9001");
    expect(complete?.map((record) => record.operation)).toEqual([
      "tcp_connect",
      "tcp_established",
      "tcp_close",
    ]);
    // A close that follows syn_sent directly is a failed connect.
    const failed = byCookie.get("9002");
    expect(failed?.map((record) => record.operation)).toEqual(["tcp_connect", "tcp_close"]);
    expect(failed?.[1]?.old_state).toBe("syn_sent");
    for (const records of byCookie.values()) {
      const pids = new Set(records.map((record) => record.process.pid));
      expect(pids.size).toBe(1);
      const sequences = records.map((record) => BigInt(record.sequence));
      expect([...sequences].sort((a, b) => (a < b ? -1 : 1))).toEqual(sequences);
    }
  });

  it("rejects records that break the contract", () => {
    const validate = compile(networkSchema);
    const base = () => networkEvents()[0] as unknown as Record<string, unknown>;
    const broken: [string, (record: Record<string, unknown>) => void][] = [
      ["unknown key", (r) => (r["payload"] = "x")],
      ["unknown operation", (r) => (r["operation"] = "tcp_send")],
      ["unknown family", (r) => (r["family"] = "unix")],
      ["unknown state", (r) => (r["new_state"] = "open")],
      ["connect that does not enter syn_sent", (r) => (r["new_state"] = "established")],
      ["unknown scope", (r) => (r["addr_scope"] = "internet")],
      ["unknown attribution", (r) => (r["attribution"] = "current_task")],
      ["port out of range", (r) => (r["dst_port"] = 65536)],
      ["numeric cookie", (r) => (r["socket_cookie"] = 9001)],
      ["missing attribution", (r) => delete r["attribution"]],
      ["unknown protocol", (r) => (r["protocol"] = "sctp")],
    ];
    for (const [name, change] of broken) {
      const record = base();
      change(record);
      expect(validate(record), name).toBe(false);
    }
    expect(validate(base())).toBe(true);
  });
});
