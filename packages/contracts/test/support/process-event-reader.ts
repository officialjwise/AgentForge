/**
 * TypeScript reader for sensor process-event fixtures (JSON Lines), used by the contract tests.
 *
 * It applies the same rules as the C++ loader in
 * `native/forge-sensor/src/fixture_loader.cpp`, so that both languages report identical
 * (line, field, code) results for every fixture listed in `fixtures/sensor/expectations.json`:
 *
 * - Framing: lines end with LF; a final line without LF is read; a final LF does not start another
 *   line. Before each line: once `maxErrors` errors are collected, reading stops with
 *   `too_many_errors`; a line past `maxRecords` stops it with `too_many_records`; a line longer than
 *   `maxLineBytes` stops it with `line_too_long`. Each of these is reported on the line that was
 *   not read, so it only appears when input was left unread.
 * - Syntax: empty lines, a byte order mark, invalid UTF-8, unpaired UTF-16 surrogate escapes,
 *   numbers too large for a double (such as `1e400`) and invalid JSON are `malformed_json`; duplicate object keys are `duplicate_key`; a record that is
 *   not an object is `invalid_type`.
 * - Header: `schema` and `schema_version` are checked first. An unknown schema or major version
 *   stops validation of that record. For a later 1.x minor, unknown fields are ignored and
 *   recorded; a record that declares 1.0 must not contain unknown fields.
 * - Body: JSON Schema validation (draft 2020-12, Ajv), then the rules a schema cannot express:
 *   64-bit range, `comm` byte length and calendar validity of `observed_time_utc`.
 * - At most one error per field, chosen in this order: missing_field, invalid_type, invalid_value,
 *   constraint_violation, unknown_field.
 * - Fixture policy: `source_kind` must be `synthetic_fixture`.
 */
import Ajv2020, { type ErrorObject, type ValidateFunction } from "ajv/dist/2020";
import {
  FIXTURE_READER_LIMITS,
  MAX_COMM_BYTES,
  MAX_U64,
  PROCESS_EVENT_SCHEMA_ID,
  type FixtureErrorCode,
  type ProcessEventV1,
} from "../../src/index";

export interface ReaderError {
  line: number;
  field: string;
  code: FixtureErrorCode;
  message: string;
}

export interface IgnoredField {
  line: number;
  field: string;
}

export interface ReadResult {
  events: ProcessEventV1[];
  errors: ReaderError[];
  ignoredFields: IgnoredField[];
}

export interface ReaderLimits {
  maxLineBytes: number;
  maxRecords: number;
  maxErrors: number;
}

type JsonObject = Record<string, unknown>;

const TOP_LEVEL_FIELDS = new Set([
  "schema",
  "schema_version",
  "event_type",
  "source_kind",
  "collector_id",
  "boot_id",
  "stream_epoch",
  "sequence",
  "monotonic_ns",
  "observed_time_utc",
  "process",
  "parent",
  "cgroup_id",
  "exit_code",
  "synthetic_workload_id",
]);
const PROCESS_FIELDS = new Set(["pid", "start_time_ns", "uid", "comm"]);
const PARENT_FIELDS = new Set(["pid", "start_time_ns"]);

const FIELD_ERROR_PRIORITY: Partial<Record<FixtureErrorCode, number>> = {
  missing_field: 0,
  invalid_type: 1,
  invalid_value: 2,
  constraint_violation: 3,
  unknown_field: 4,
};

const V1_VERSION = /^1\.(0|[1-9][0-9]{0,8})$/;
const DECIMAL_U64 = /^(0|[1-9][0-9]{0,19})$/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const RFC3339_UTC =
  /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(\.[0-9]{1,9})?Z$/;

// ignoreBOM keeps a byte order mark in the text, so that JSON.parse rejects it as JSON Lines requires.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const utf8Encoder = new TextEncoder();

export function createProcessEventReader(
  schema: object,
  limits: ReaderLimits = FIXTURE_READER_LIMITS,
): (bytes: Uint8Array) => ReadResult {
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  const validate = ajv.compile(schema);
  return (bytes) => readFixture(bytes, validate, limits);
}

function readFixture(
  bytes: Uint8Array,
  validate: ValidateFunction,
  limits: ReaderLimits,
): ReadResult {
  const result: ReadResult = { events: [], errors: [], ignoredFields: [] };
  let lineNumber = 0;
  for (const lineBytes of splitLines(bytes)) {
    lineNumber += 1;
    if (result.errors.length >= limits.maxErrors) {
      result.errors.push(error(lineNumber, "", "too_many_errors", "error limit reached"));
      break;
    }
    if (lineNumber > limits.maxRecords) {
      result.errors.push(error(lineNumber, "", "too_many_records", "record limit reached"));
      break;
    }
    if (lineBytes.length > limits.maxLineBytes) {
      result.errors.push(error(lineNumber, "", "line_too_long", "line exceeds maxLineBytes"));
      break;
    }
    readLine(lineBytes, lineNumber, validate, result);
  }
  return result;
}

/** Splits on LF. A final LF does not start another line; a final line without LF is kept. */
function splitLines(bytes: Uint8Array): Uint8Array[] {
  const lines: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x0a) {
      lines.push(bytes.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < bytes.length) lines.push(bytes.subarray(start));
  return lines;
}

function readLine(bytes: Uint8Array, line: number, validate: ValidateFunction, out: ReadResult) {
  if (bytes.length === 0) {
    out.errors.push(error(line, "", "malformed_json", "empty line"));
    return;
  }
  let text: string;
  let parsed: unknown;
  try {
    text = utf8.decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    out.errors.push(error(line, "", "malformed_json", "not valid UTF-8 JSON"));
    return;
  }
  if (hasUnrepresentableValue(parsed)) {
    out.errors.push(
      error(line, "", "malformed_json", "unpaired surrogate escape or number overflow"),
    );
    return;
  }
  const duplicate = findDuplicateKey(text);
  if (duplicate !== null) {
    out.errors.push(error(line, duplicate, "duplicate_key", "duplicate object key"));
    return;
  }
  if (!isObject(parsed)) {
    out.errors.push(error(line, "", "invalid_type", "record must be a JSON object"));
    return;
  }

  const header = checkHeader(parsed, line);
  if ("failure" in header) {
    out.errors.push(header.failure);
    return;
  }

  const errors = new Map<string, ReaderError>();
  const keep = (candidate: ReaderError) => {
    const existing = errors.get(candidate.field);
    const rank = (code: FixtureErrorCode) => FIELD_ERROR_PRIORITY[code] ?? 9;
    if (existing === undefined || rank(candidate.code) < rank(existing.code)) {
      errors.set(candidate.field, candidate);
    }
  };
  // This is a 1.0 reader: fields of later minors are ignored in records that declare a later
  // minor, and are unknown fields in a 1.0 record (as the C++ reader reports them), even though
  // the current schema describes them.
  const record =
    header.minor > 0
      ? stripUnknown(parsed, line, out.ignoredFields)
      : rejectUnknown(parsed, line, keep);

  if (!validate(record)) {
    for (const ajvError of validate.errors ?? []) {
      const mapped = mapAjvError(ajvError, line);
      if (mapped !== null) keep(mapped);
    }
  }
  for (const semantic of semanticErrors(record, line, errors)) keep(semantic);
  if (!errors.has("source_kind") && record["source_kind"] !== "synthetic_fixture") {
    keep(error(line, "source_kind", "fixture_policy", "fixtures must use synthetic_fixture"));
  }

  if (errors.size > 0) {
    out.errors.push(...errors.values());
  } else {
    out.events.push(record as unknown as ProcessEventV1);
  }
}

function checkHeader(
  record: JsonObject,
  line: number,
): { minor: number } | { failure: ReaderError } {
  if (!("schema" in record)) return { failure: error(line, "schema", "missing_field", "missing") };
  if (typeof record["schema"] !== "string") {
    return { failure: error(line, "schema", "invalid_type", "expected a string") };
  }
  if (record["schema"] !== PROCESS_EVENT_SCHEMA_ID) {
    return { failure: error(line, "schema", "unsupported_schema", "unknown contract") };
  }
  const version = record["schema_version"];
  if (!("schema_version" in record)) {
    return { failure: error(line, "schema_version", "missing_field", "missing") };
  }
  if (typeof version !== "string") {
    return { failure: error(line, "schema_version", "invalid_type", "expected a string") };
  }
  if (!V1_VERSION.test(version)) {
    return {
      failure: error(line, "schema_version", "unsupported_schema_version", "not a 1.x version"),
    };
  }
  return { minor: Number(version.slice(2)) };
}

/** Removes fields that a 1.0 reader does not know, recording each one (later 1.x minors only). */
function stripUnknown(record: JsonObject, line: number, ignored: IgnoredField[]): JsonObject {
  const copy: JsonObject = {};
  for (const [key, value] of Object.entries(record)) {
    if (!TOP_LEVEL_FIELDS.has(key)) {
      ignored.push({ line, field: key });
      continue;
    }
    if (key === "process" && isObject(value)) {
      copy[key] = stripNested(value, "process", PROCESS_FIELDS, line, ignored);
    } else if (key === "parent" && isObject(value)) {
      copy[key] = stripNested(value, "parent", PARENT_FIELDS, line, ignored);
    } else {
      copy[key] = value;
    }
  }
  return copy;
}

/** Removes top-level fields that a 1.0 reader does not know, reporting each as unknown_field. */
function rejectUnknown(
  record: JsonObject,
  line: number,
  report: (failure: ReaderError) => void,
): JsonObject {
  const copy: JsonObject = {};
  for (const [key, value] of Object.entries(record)) {
    if (TOP_LEVEL_FIELDS.has(key)) copy[key] = value;
    else report(error(line, key, "unknown_field", "unknown field in a 1.0 record"));
  }
  return copy;
}

function stripNested(
  value: JsonObject,
  prefix: string,
  known: Set<string>,
  line: number,
  ignored: IgnoredField[],
): JsonObject {
  const copy: JsonObject = {};
  for (const [key, nested] of Object.entries(value)) {
    if (known.has(key)) copy[key] = nested;
    else ignored.push({ line, field: `${prefix}.${key}` });
  }
  return copy;
}

function mapAjvError(ajvError: ErrorObject, line: number): ReaderError | null {
  if (ajvError.keyword === "if") return null;
  const base = pointerToField(ajvError.instancePath);
  const message = ajvError.message ?? ajvError.keyword;
  if (ajvError.schemaPath.startsWith("#/allOf/")) {
    return error(line, base, "constraint_violation", message);
  }
  switch (ajvError.keyword) {
    case "required":
      return error(
        line,
        join(base, String(ajvError.params["missingProperty"])),
        "missing_field",
        message,
      );
    case "additionalProperties":
      return error(
        line,
        join(base, String(ajvError.params["additionalProperty"])),
        "unknown_field",
        message,
      );
    case "type":
      return error(line, base, "invalid_type", message);
    default:
      return error(line, base, "invalid_value", message);
  }
}

/** Rules that JSON Schema cannot express. Only checked for fields that have no error yet. */
function semanticErrors(
  record: JsonObject,
  line: number,
  existing: Map<string, ReaderError>,
): ReaderError[] {
  const found: ReaderError[] = [];
  const u64 = (field: string, value: unknown) => {
    if (existing.has(field) || typeof value !== "string" || !DECIMAL_U64.test(value)) return;
    if (BigInt(value) > MAX_U64) found.push(error(line, field, "invalid_value", "above 2^64 - 1"));
  };
  u64("stream_epoch", record["stream_epoch"]);
  u64("sequence", record["sequence"]);
  u64("monotonic_ns", record["monotonic_ns"]);
  u64("cgroup_id", record["cgroup_id"]);

  const process = record["process"];
  if (isObject(process) && !existing.has("process")) {
    u64("process.start_time_ns", process["start_time_ns"]);
    const comm = process["comm"];
    if (
      typeof comm === "string" &&
      !existing.has("process.comm") &&
      utf8Encoder.encode(comm).length > MAX_COMM_BYTES
    ) {
      found.push(error(line, "process.comm", "invalid_value", "longer than 16 bytes of UTF-8"));
    }
  }
  const parent = record["parent"];
  if (isObject(parent) && !existing.has("parent")) {
    u64("parent.start_time_ns", parent["start_time_ns"]);
  }

  const observed = record["observed_time_utc"];
  if (
    typeof observed === "string" &&
    !existing.has("observed_time_utc") &&
    !isRealUtcTime(observed)
  ) {
    found.push(error(line, "observed_time_utc", "invalid_value", "not a real calendar time"));
  }
  return found;
}

export function isRealUtcTime(text: string): boolean {
  const match = RFC3339_UTC.exec(text);
  if (match === null) return false;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  return hour <= 23 && minute <= 59 && second <= 59;
}

function daysInMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[month - 1] ?? 0;
}

/**
 * Returns the dotted path of the first duplicate object key, or null. Expects syntactically valid
 * JSON (call after JSON.parse succeeds). Keys are compared after unescaping, as JSON defines them.
 */
export function findDuplicateKey(text: string): string | null {
  type Frame = { kind: "object"; keys: Set<string>; current: string } | { kind: "array" };
  const stack: Frame[] = [];
  let expectKey = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      const end = endOfString(text, i);
      const top = stack[stack.length - 1];
      if (expectKey && top?.kind === "object") {
        const key = JSON.parse(text.slice(i, end + 1)) as string;
        if (top.keys.has(key)) return pathOf(stack, key);
        top.keys.add(key);
        top.current = key;
        expectKey = false;
      }
      i = end;
    } else if (ch === "{") {
      stack.push({ kind: "object", keys: new Set(), current: "" });
      expectKey = true;
    } else if (ch === "[") {
      stack.push({ kind: "array" });
      expectKey = false;
    } else if (ch === "}" || ch === "]") {
      stack.pop();
      expectKey = false;
    } else if (ch === ",") {
      expectKey = stack[stack.length - 1]?.kind === "object";
    }
  }
  return null;

  function pathOf(frames: Frame[], leaf: string): string {
    const parts = frames
      .slice(0, -1)
      .map((frame) => (frame.kind === "object" ? frame.current : "[]"));
    return [...parts, leaf].join(".");
  }
}

function endOfString(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === '"') return i;
  }
  return text.length - 1;
}

/**
 * True when a key or string holds an unpaired surrogate (only possible through \u escapes) or a
 * number overflowed to Infinity. Strict parsers, including the C++ loader, reject both.
 */
function hasUnrepresentableValue(value: unknown): boolean {
  if (typeof value === "string") return LONE_SURROGATE.test(value);
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasUnrepresentableValue);
  if (isObject(value)) {
    return Object.entries(value).some(
      ([key, nested]) => LONE_SURROGATE.test(key) || hasUnrepresentableValue(nested),
    );
  }
  return false;
}

function pointerToField(pointer: string): string {
  if (pointer === "") return "";
  return pointer
    .slice(1)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .join(".");
}

function join(base: string, leaf: string): string {
  return base === "" ? leaf : `${base}.${leaf}`;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function error(line: number, field: string, code: FixtureErrorCode, message: string): ReaderError {
  return { line, field, code, message };
}
