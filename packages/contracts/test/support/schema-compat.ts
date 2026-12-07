// Structural compatibility check between two releases of one major version of a JSON Schema
// contract (docs/api/conventions.md section 4.4; NFR-EVD-001).
//
// Allowed between releases of one major version: annotation changes (title, description,
// $comment, examples) and new optional properties. Everything else is reported: a removed
// property, a new required property, a property that stops being required, and any change to a
// validation keyword (type, enum, const, pattern, bounds, additionalProperties, $ref, $id,
// allOf, if/then). No enum in a v1 contract is declared extensible, so a new enum value is
// reported too. The check is deliberately conservative: it reports any change it cannot prove
// compatible (a changed pattern, for example) rather than reasoning about which values each
// version accepts.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

const ANNOTATION_KEYWORDS = new Set(["title", "description", "$comment", "examples"]);
// Keywords whose value is a map from a name to a subschema.
const SCHEMA_MAP_KEYWORDS = new Set([
  "properties",
  "$defs",
  "patternProperties",
  "dependentSchemas",
]);
// Keywords whose value is one subschema.
const SUBSCHEMA_KEYWORDS = new Set([
  "items",
  "additionalProperties",
  "not",
  "if",
  "then",
  "else",
  "contains",
  "propertyNames",
  "unevaluatedProperties",
  "unevaluatedItems",
]);
// Keywords whose value is an array of subschemas.
const SUBSCHEMA_ARRAY_KEYWORDS = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
// Keywords whose array value is a set: order carries no meaning.
const SET_VALUED_KEYWORDS = new Set(["type", "enum", "required"]);

export function isJsonObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** JSON text with object keys sorted at every level, for equality and hashing. */
export function canonicalJson(value: Json): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (isJsonObject(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] as Json)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Returns a copy of a schema without annotation keywords. Only schema positions are cleaned: a
 * property that happens to be named "description" inside a properties map is kept.
 */
export function stripAnnotations(schema: Json): Json {
  if (!isJsonObject(schema)) {
    return schema;
  }
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(schema)) {
    if (ANNOTATION_KEYWORDS.has(key)) {
      continue;
    }
    if (SCHEMA_MAP_KEYWORDS.has(key) && isJsonObject(value)) {
      const map: JsonObject = {};
      for (const [name, subschema] of Object.entries(value)) {
        map[name] = stripAnnotations(subschema);
      }
      result[key] = map;
    } else if (SUBSCHEMA_KEYWORDS.has(key)) {
      result[key] = stripAnnotations(value);
    } else if (SUBSCHEMA_ARRAY_KEYWORDS.has(key) && Array.isArray(value)) {
      result[key] = value.map(stripAnnotations);
    } else {
      result[key] = value;
    }
  }
  return result;
}

/** Every change from `older` to `newer` that a minor version may not make; empty if none. */
export function findIncompatibilities(older: Json, newer: Json): string[] {
  const issues: string[] = [];
  compareSchema("", stripAnnotations(older), stripAnnotations(newer), issues);
  return issues;
}

function location(path: string): string {
  return path === "" ? "(root)" : path;
}

function sameValue(keyword: string, a: Json, b: Json): boolean {
  if (SET_VALUED_KEYWORDS.has(keyword) && Array.isArray(a) && Array.isArray(b)) {
    const left = a.map(canonicalJson).sort();
    const right = b.map(canonicalJson).sort();
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
  return canonicalJson(a) === canonicalJson(b);
}

function stringSet(value: Json | undefined): Set<string> {
  return new Set(
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [],
  );
}

function compareSchema(path: string, a: Json, b: Json, issues: string[]): void {
  if (!isJsonObject(a) || !isJsonObject(b)) {
    if (canonicalJson(a) !== canonicalJson(b)) {
      issues.push(
        `${location(path)}: schema changed from ${canonicalJson(a)} to ${canonicalJson(b)}`,
      );
    }
    return;
  }
  if ("properties" in a || "properties" in b || "required" in a || "required" in b) {
    compareProperties(path, a, b, issues);
  }
  const keywords = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const keyword of keywords) {
    if (keyword === "properties" || keyword === "required") {
      continue;
    }
    const before = a[keyword];
    const after = b[keyword];
    const keywordPath = `${path}/${keyword}`;
    if (before === undefined) {
      issues.push(`${location(path)}: keyword '${keyword}' added`);
    } else if (after === undefined) {
      issues.push(`${location(path)}: keyword '${keyword}' removed`);
    } else if (keyword === "$defs") {
      compareDefinitions(keywordPath, before, after, issues);
    } else if (SUBSCHEMA_KEYWORDS.has(keyword)) {
      compareSchema(keywordPath, before, after, issues);
    } else if (
      SUBSCHEMA_ARRAY_KEYWORDS.has(keyword) &&
      Array.isArray(before) &&
      Array.isArray(after)
    ) {
      if (before.length !== after.length) {
        issues.push(`${keywordPath}: ${before.length} subschemas became ${after.length}`);
      } else {
        before.forEach((item, index) => {
          compareSchema(`${keywordPath}/${index}`, item, after[index] as Json, issues);
        });
      }
    } else if (!sameValue(keyword, before, after)) {
      issues.push(
        `${location(path)}: '${keyword}' changed from ${canonicalJson(before)} to ${canonicalJson(after)}`,
      );
    }
  }
}

function compareProperties(path: string, a: JsonObject, b: JsonObject, issues: string[]): void {
  const before = isJsonObject(a.properties) ? a.properties : {};
  const after = isJsonObject(b.properties) ? b.properties : {};
  const requiredBefore = stringSet(a.required);
  const requiredAfter = stringSet(b.required);
  for (const name of Object.keys(before).sort()) {
    const propertyPath = `${path}/properties/${name}`;
    const afterSchema = after[name];
    if (afterSchema === undefined) {
      issues.push(`${propertyPath}: property removed`);
      continue;
    }
    compareSchema(propertyPath, before[name] as Json, afterSchema, issues);
  }
  for (const name of Object.keys(after).sort()) {
    if (!(name in before) && requiredAfter.has(name)) {
      issues.push(`${path}/properties/${name}: new required property`);
    }
    // A new optional property is the one additive change a minor version may make.
  }
  for (const name of [...requiredBefore].sort()) {
    if (!requiredAfter.has(name)) {
      issues.push(`${location(path)}: '${name}' is no longer required`);
    }
  }
  for (const name of [...requiredAfter].sort()) {
    if (!requiredBefore.has(name) && name in before) {
      issues.push(`${location(path)}: existing property '${name}' became required`);
    }
    if (!requiredBefore.has(name) && !(name in before) && !(name in after)) {
      issues.push(`${location(path)}: '${name}' became required`);
    }
  }
}

function compareDefinitions(path: string, a: Json, b: Json, issues: string[]): void {
  const before = isJsonObject(a) ? a : {};
  const after = isJsonObject(b) ? b : {};
  for (const name of Object.keys(before).sort()) {
    const afterSchema = after[name];
    if (afterSchema === undefined) {
      issues.push(`${path}/${name}: definition removed`);
    } else {
      compareSchema(`${path}/${name}`, before[name] as Json, afterSchema, issues);
    }
  }
  // A new definition is only reachable through a new $ref, which the comparison above reports
  // unless it sits under a new optional property.
}
