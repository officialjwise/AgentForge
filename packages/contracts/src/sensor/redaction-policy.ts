/**
 * Sensor path redaction policy contract v1.0 (draft, Phase 1C).
 *
 * Mirrors `schemas/sensor/redaction-policy.v1.schema.json`, which is the source of truth. The
 * native mirror is `native/forge-sensor/include/agentforge/sensor/redaction.hpp`.
 *
 * Rules are checked in order; the first whose prefix matches decides. Paths are never hashed.
 */

export const REDACTION_POLICY_SCHEMA_ID = "agentforge.sensor.redaction_policy";
export const REDACTION_POLICY_SCHEMA_MAJOR = 1;
export const REDACTION_POLICY_SCHEMA_MINOR = 0;
export const REDACTION_POLICY_V1_SCHEMA_FILE = "schemas/sensor/redaction-policy.v1.schema.json";

export const REDACTION_ACTIONS = ["verbatim", "prefix_only", "drop_event"] as const;
export type RedactionAction = (typeof REDACTION_ACTIONS)[number];

/** `verbatim` is not a permitted default: nothing is written in full unless a rule names it. */
export const REDACTION_DEFAULT_ACTIONS = ["prefix_only", "drop_event"] as const;
export type RedactionDefaultAction = (typeof REDACTION_DEFAULT_ACTIONS)[number];

export const MAX_REDACTION_RULES = 64;

export interface RedactionRuleV1 {
  /** Absolute path without `.`, `..` or empty components and without a trailing slash. */
  prefix: string;
  action: RedactionAction;
}

export interface RedactionPolicyV1 {
  schema: typeof REDACTION_POLICY_SCHEMA_ID;
  schema_version: string;
  policy_version: string;
  rules: RedactionRuleV1[];
  default_action: RedactionDefaultAction;
}
