// The values an envelope may not hold although schema 1.0 accepts them (ADR-0026 section 1A).
//
// Written from the ADR text and not from the C++ library (check_envelope_values), so that the two
// can disagree. Test support only: nothing in the product imports it.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const WORDS = new Set(["unknown", "none", "null", "nil", "undefined", "n/a", "-"]);
const CLOCK_ZEROS = [
  "1970-01-01T00:00:00Z",
  "1900-01-01T00:00:00Z",
  "1601-01-01T00:00:00Z",
  "0001-01-01T00:00:00Z",
];
/** (uid_t)-1 and (pid_t)-1. */
const RESERVED_NUMBER = 4_294_967_295;

export function isPlaceholderId(text: string): boolean {
  return (
    WORDS.has(text.toLowerCase()) ||
    /^(0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/.test(text) ||
    /^.*_0{26}$/.test(text) ||
    /^(sha256:)?0{16,}$/.test(text)
  );
}

/** A clock zero, the last second of the year 9999, or text that names no real time. */
export function isPlaceholderTime(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?Z$/.exec(text);
  if (match === null) {
    return true;
  }
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (days === undefined || year < 1 || day < 1 || day > days) {
    return true;
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return true;
  }
  const whole = text.replace(/\.0+Z$/, "Z");
  return CLOCK_ZEROS.includes(whole) || whole.startsWith("9999-12-31T23:59:59");
}

const TIMES = ["event_time_utc", "observed_time_utc", "ingest_time_utc"];
const IDS = [
  "evidence_id",
  "tenant_id",
  "source_id",
  "source_type",
  "collector_id",
  "collector_version",
  "collector_binary_digest",
  "boot_id",
  "session_id",
  "task_id",
  "run_id",
  "step_id",
  "attempt_id",
  "tool_call_id",
  "policy_decision_id",
  "approval_id",
  "raw_object_ref",
  "signed_batch_ref",
];
const NESTED_IDS: Record<string, string[]> = {
  actor: ["id", "display_ref"],
  workload: ["type", "id", "container_id"],
  resource_refs: [
    "repository",
    "commit_sha",
    "build_id",
    "artifact_digest",
    "image_digest",
    "deployment_id",
    "cloud_account_id",
    "cloud_region",
    "cloud_request_id",
  ],
  transformation: ["name", "version"],
  coverage: ["scope"],
};

function nested(envelope: JsonObject, name: string): JsonObject {
  const value = envelope[name];
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** Every field of the envelope that holds a placeholder, in no particular order. */
export function placeholderFields(envelope: JsonObject): string[] {
  const found: string[] = [];
  const id = (value: Json | undefined, name: string): void => {
    if (typeof value === "string" && isPlaceholderId(value)) {
      found.push(name);
    }
  };
  for (const name of TIMES) {
    const value = envelope[name];
    if (typeof value === "string" && isPlaceholderTime(value)) {
      found.push(name);
    }
  }
  for (const name of IDS) {
    id(envelope[name], name);
  }
  for (const [object, members] of Object.entries(NESTED_IDS)) {
    for (const member of members) {
      id(nested(envelope, object)[member], `${object}.${member}`);
    }
  }
  for (const member of ["pid", "uid"]) {
    if (nested(envelope, "workload")[member] === RESERVED_NUMBER) {
      found.push(`workload.${member}`);
    }
  }
  const policy = envelope.redaction_policy_version;
  if (typeof policy === "string" && policy.toLowerCase() !== "none" && isPlaceholderId(policy)) {
    found.push("redaction_policy_version");
  }
  const parents = envelope.derived_from;
  if (Array.isArray(parents) && parents.some((p) => typeof p === "string" && isPlaceholderId(p))) {
    found.push("derived_from");
  }
  return found;
}

/** A raw reference is present only when raw capture is authorized (FR-EVD-006). */
export function rawReferenceAllowed(envelope: JsonObject, rawCaptureAuthorized: boolean): boolean {
  return envelope.raw_object_ref === null || rawCaptureAuthorized;
}
