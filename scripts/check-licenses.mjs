#!/usr/bin/env node
// License inventory check (FR-SEC-004; ADR-0009 section 2). Plain Node.js 20 or later, no
// dependencies. Read-only: it reads the policy and the inventories, and writes only to stdout and
// stderr.
//
//   node scripts/check-licenses.mjs --pnpm <file>             output of `pnpm licenses list --json`
//   node scripts/check-licenses.mjs --vcpkg-installed <dir>   a vcpkg_installed tree; reads the
//                                                             vcpkg.spdx.json document of each port
//   --policy <file>   policy to apply (default: license-policy.json next to this script)
//
// A package passes when its license expression is satisfied by the policy's allowed identifiers,
// or when an exception with status "approved" names the package and that exact license. Unknown
// or missing licenses never pass. Native ports must also match the license the policy records.
// A pnpm package whose metadata names no SPDX license (for example "SEE LICENSE IN LICENSE.md")
// can carry a reviewed LicenseRef only through the policy's optional 'declared' list: the entry
// names the package, its exact versions, the license file and that file's SHA-256, and the
// checker reads the installed file and compares the digest. Any other version, a missing file or
// a different text stays unknown and fails. The LicenseRef then still needs an approved exception.
//
// Exit status: 0 every license passes; 1 at least one does not; 64 usage error; 70 unreadable or
// malformed input.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EXIT_OK = 0;
const EXIT_UNAPPROVED = 1;
const EXIT_USAGE = 64;
const EXIT_INPUT = 70;
const STATUSES = new Set(["approved", "pending_owner_approval", "rejected"]);
const UNKNOWN_LICENSE = /^(unknown|unlicensed|none|noassertion|see license in\b)/i;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const PLAIN_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

class UsageError extends Error {}
class InputError extends Error {}

const USAGE = `Usage: node scripts/check-licenses.mjs [--policy <file>] (--pnpm <file> | --vcpkg-installed <dir>)...
  --pnpm <file>             JSON from \`pnpm licenses list --json\`
  --vcpkg-installed <dir>   vcpkg_installed directory (reads <triplet>/share/<port>/vcpkg.spdx.json)
  --policy <file>           license policy (default: scripts/license-policy.json)
Exit status: 0 all licenses pass, 1 unapproved license found, 64 usage error, 70 bad input.`;

function parseArgs(argv) {
  const options = {
    pnpm: [],
    vcpkg: [],
    policy: join(dirname(fileURLToPath(import.meta.url)), "license-policy.json"),
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new UsageError(`${argument} needs a value`);
      }
      index += 1;
      return next;
    };
    if (argument === "--pnpm") options.pnpm.push(value());
    else if (argument === "--vcpkg-installed") options.vcpkg.push(value());
    else if (argument === "--policy") options.policy = value();
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new UsageError(`unknown argument: ${argument}`);
  }
  if (!options.help && options.pnpm.length === 0 && options.vcpkg.length === 0) {
    throw new UsageError("give at least one --pnpm <file> or --vcpkg-installed <dir>");
  }
  return options;
}

function readJson(path, what) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new InputError(`cannot read the ${what} ${path} (${error.code ?? error.message})`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new InputError(`the ${what} ${path} is not valid JSON (${error.message})`);
  }
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isStringArray = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === "string" && item !== "");

function loadPolicy(path) {
  const policy = readJson(path, "policy");
  const fail = (message) => {
    throw new InputError(`policy ${path}: ${message}`);
  };
  if (!isObject(policy)) fail("not a JSON object");
  if (!isStringArray(policy.allowed)) fail("'allowed' must be a list of SPDX identifiers");
  if (!Array.isArray(policy.exceptions)) fail("'exceptions' must be a list");
  policy.exceptions.forEach((exception, index) => {
    const where = `exceptions[${index}]`;
    if (!isObject(exception)) fail(`${where} is not an object`);
    if (!isStringArray(exception.packages) || exception.packages.length === 0) {
      fail(`${where}.packages must list package names or name prefixes ending in *`);
    }
    if (typeof exception.license !== "string" || exception.license === "") {
      fail(`${where}.license is missing`);
    }
    if (UNKNOWN_LICENSE.test(exception.license)) {
      fail(`${where}: an unknown or missing license cannot be excepted`);
    }
    if (!STATUSES.has(exception.status)) {
      fail(`${where}.status must be one of ${[...STATUSES].join(", ")}`);
    }
    const named = (value) => typeof value === "string" && value !== "";
    if (
      exception.status === "approved" &&
      !(named(exception.approved_by) && named(exception.approved_on))
    ) {
      fail(`${where} is approved but does not name both the approver and the date`);
    }
  });
  if (
    !isObject(policy.native) ||
    !Object.values(policy.native).every((v) => typeof v === "string")
  ) {
    fail("'native' must map port names to SPDX license expressions");
  }
  const declared = policy.declared ?? [];
  if (!Array.isArray(declared)) fail("'declared' must be a list");
  declared.forEach((entry, index) => {
    const where = `declared[${index}]`;
    if (!isObject(entry)) fail(`${where} is not an object`);
    if (!isStringArray(entry.packages) || entry.packages.length === 0) {
      fail(`${where}.packages must list package names or name prefixes ending in *`);
    }
    if (!isStringArray(entry.versions) || entry.versions.length === 0) {
      fail(`${where}.versions must list the exact reviewed versions`);
    }
    if (typeof entry.license_file !== "string" || !PLAIN_FILE_NAME.test(entry.license_file)) {
      fail(`${where}.license_file must be a plain file name in the package directory`);
    }
    if (
      typeof entry.license_file_sha256 !== "string" ||
      !SHA256_HEX.test(entry.license_file_sha256)
    ) {
      fail(`${where}.license_file_sha256 must be a lowercase SHA-256 hex digest`);
    }
    if (typeof entry.license !== "string" || !entry.license.startsWith("LicenseRef-")) {
      fail(`${where}.license must be a LicenseRef- identifier`);
    }
  });
  return {
    allowed: new Set(policy.allowed),
    exceptions: policy.exceptions,
    native: policy.native,
    declared,
  };
}

// SPDX license expressions: identifiers joined by AND and OR, with parentheses and WITH.
function parseExpression(expression) {
  const tokens = expression.replace(/\(/g, " ( ").replace(/\)/g, " ) ").trim().split(/\s+/);
  let position = 0;
  const atom = () => {
    const token = tokens[position];
    if (token === undefined || ["AND", "OR", "WITH", ")"].includes(token)) {
      throw new Error(`unexpected ${token ?? "end"}`);
    }
    position += 1;
    if (token === "(") {
      const inner = either();
      if (tokens[position] !== ")") throw new Error("missing )");
      position += 1;
      return inner;
    }
    if (tokens[position] === "WITH") {
      const exception = tokens[position + 1];
      if (exception === undefined) throw new Error("WITH needs an exception identifier");
      position += 2;
      return { id: `${token} WITH ${exception}` };
    }
    return { id: token };
  };
  const both = () => {
    const parts = [atom()];
    while (tokens[position] === "AND") {
      position += 1;
      parts.push(atom());
    }
    return parts.length === 1 ? parts[0] : { op: "AND", parts };
  };
  const either = () => {
    const parts = [both()];
    while (tokens[position] === "OR") {
      position += 1;
      parts.push(both());
    }
    return parts.length === 1 ? parts[0] : { op: "OR", parts };
  };
  const tree = either();
  if (position !== tokens.length) throw new Error(`unexpected ${tokens[position]}`);
  return tree;
}

function satisfies(node, allowed) {
  if ("id" in node) return allowed.has(node.id);
  return node.op === "OR"
    ? node.parts.some((part) => satisfies(part, allowed))
    : node.parts.every((part) => satisfies(part, allowed));
}

function isKnown(license) {
  return (
    typeof license === "string" && license.trim() !== "" && !UNKNOWN_LICENSE.test(license.trim())
  );
}

function isAllowed(license, allowed) {
  if (!isKnown(license)) return false;
  try {
    return satisfies(parseExpression(license), allowed);
  } catch {
    return false;
  }
}

const matchesPattern = (pattern, name) =>
  pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern;

function pnpmPackages(path) {
  const inventory = readJson(path, "pnpm inventory");
  if (!isObject(inventory)) throw new InputError(`pnpm inventory ${path}: not a JSON object`);
  const packages = [];
  for (const [group, entries] of Object.entries(inventory)) {
    if (!Array.isArray(entries))
      throw new InputError(`pnpm inventory ${path}: '${group}' is not a list`);
    for (const entry of entries) {
      if (!isObject(entry) || typeof entry.name !== "string" || entry.name === "") {
        throw new InputError(`pnpm inventory ${path}: an entry under '${group}' has no name`);
      }
      const versions = isStringArray(entry.versions) ? entry.versions : [];
      const license = typeof entry.license === "string" ? entry.license : group;
      const paths = isStringArray(entry.paths) ? entry.paths : [];
      packages.push({ source: "pnpm", name: entry.name, versions, license, paths, expected: null });
    }
  }
  return packages;
}

function vcpkgPackages(dir, policy) {
  if (!existsSync(dir)) throw new InputError(`vcpkg tree ${dir} does not exist`);
  const packages = [];
  for (const triplet of readdirSync(dir, { withFileTypes: true })) {
    const share = join(dir, triplet.name, "share");
    if (!triplet.isDirectory() || triplet.name === "vcpkg" || !existsSync(share)) continue;
    for (const port of readdirSync(share, { withFileTypes: true })) {
      const documentPath = join(share, port.name, "vcpkg.spdx.json");
      if (!port.isDirectory() || !existsSync(documentPath)) continue;
      const document = readJson(documentPath, "SPDX document");
      const first = Array.isArray(document?.packages) ? document.packages[0] : undefined;
      if (!isObject(first) || typeof first.name !== "string") {
        throw new InputError(`SPDX document ${documentPath} has no package`);
      }
      packages.push({
        source: `vcpkg ${triplet.name}`,
        name: first.name,
        versions: typeof first.versionInfo === "string" ? [first.versionInfo] : [],
        license: typeof first.licenseConcluded === "string" ? first.licenseConcluded : "",
        expected: Object.hasOwn(policy.native, first.name) ? policy.native[first.name] : undefined,
      });
    }
  }
  if (packages.length === 0)
    throw new InputError(`vcpkg tree ${dir} contains no vcpkg.spdx.json document`);
  return packages;
}

const sha256File = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

// Replaces an unknown pnpm license with the reviewed LicenseRef of a matching 'declared' entry, or
// returns the reason the declaration does not apply. Packages with a known license are unchanged.
function resolveDeclared(pkg, policy) {
  if (pkg.source !== "pnpm" || isKnown(pkg.license)) return null;
  const entry = policy.declared.find((candidate) =>
    candidate.packages.some((pattern) => matchesPattern(pattern, pkg.name)),
  );
  if (entry === undefined) return null;
  const unreviewed = pkg.versions.filter((version) => !entry.versions.includes(version));
  if (pkg.versions.length === 0 || unreviewed.length > 0) {
    return `declared license covers ${entry.versions.join(", ")} only; review ${unreviewed.join(", ") || "the unversioned entry"}`;
  }
  if (pkg.paths.length === 0) return "declared license cannot be verified: no installed path";
  for (const dir of pkg.paths) {
    const file = join(dir, entry.license_file);
    if (!existsSync(file)) return `declared license file ${entry.license_file} is missing`;
    if (sha256File(file) !== entry.license_file_sha256) {
      return `${entry.license_file} differs from the reviewed text; review it`;
    }
  }
  pkg.license = entry.license;
  return null;
}

function judge(pkg, policy, usedPatterns) {
  if (pkg.source === "pnpm") {
    const declaredProblem = resolveDeclared(pkg, policy);
    if (declaredProblem !== null) return { ok: false, reason: declaredProblem };
  }
  if (pkg.expected === undefined) {
    return { ok: false, reason: "native port missing from the policy's 'native' map" };
  }
  if (pkg.expected !== null && pkg.license !== pkg.expected) {
    return { ok: false, reason: `license differs from the policy (${pkg.expected}); review it` };
  }
  if (!isKnown(pkg.license)) return { ok: false, reason: "unknown or missing license" };
  if (isAllowed(pkg.license, policy.allowed)) return { ok: true, kind: "allowed" };
  const exception = policy.exceptions.find(
    (candidate) =>
      candidate.license === pkg.license &&
      candidate.packages.some((pattern) => matchesPattern(pattern, pkg.name)),
  );
  if (exception === undefined) {
    return { ok: false, reason: "not in the allowed list and no exception names it" };
  }
  exception.packages
    .filter((pattern) => matchesPattern(pattern, pkg.name))
    .forEach((pattern) => usedPatterns.add(`${pattern} ${exception.license}`));
  if (exception.status === "approved") return { ok: true, kind: "approved exception" };
  if (exception.status === "rejected")
    return { ok: false, reason: "exception rejected by the owner" };
  return { ok: false, reason: "exception awaiting owner approval" };
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  const policy = loadPolicy(options.policy);
  const packages = [
    ...options.pnpm.flatMap((path) => pnpmPackages(path)),
    ...options.vcpkg.flatMap((dir) => vcpkgPackages(dir, policy)),
  ];
  const usedPatterns = new Set();
  const failures = [];
  const counts = new Map();
  for (const pkg of packages) {
    const verdict = judge(pkg, policy, usedPatterns);
    const key = verdict.ok ? verdict.kind : verdict.reason;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!verdict.ok) failures.push({ pkg, reason: verdict.reason });
  }
  console.log(`License inventory check (FR-SEC-004), policy ${options.policy}`);
  console.log(`Packages checked: ${packages.length}`);
  for (const [key, count] of [...counts.entries()].sort()) console.log(`  ${key}: ${count}`);
  for (const { pkg, reason } of failures.sort((a, b) => a.pkg.name.localeCompare(b.pkg.name))) {
    const versions = pkg.versions.length > 0 ? `@${pkg.versions.join(",")}` : "";
    console.log(
      `FAIL ${pkg.name}${versions} [${pkg.source}] ${pkg.license || "(none)"}: ${reason}`,
    );
  }
  const unused = policy.exceptions.flatMap((exception) =>
    exception.packages
      .map((pattern) => `${pattern} ${exception.license}`)
      .filter((entry) => !usedPatterns.has(entry)),
  );
  if (options.pnpm.length > 0 && unused.length > 0) {
    console.log(
      `Note: exception entries that matched no package in this inventory: ${unused.join("; ")}`,
    );
  }
  if (failures.length > 0) {
    console.log(`Result: ${failures.length} package(s) without an approved license.`);
    return EXIT_UNAPPROVED;
  }
  console.log("Result: every license is allowed or approved.");
  return EXIT_OK;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`check-licenses: ${error.message}\n${USAGE}`);
    process.exitCode = EXIT_USAGE;
  } else if (error instanceof InputError) {
    console.error(`check-licenses: ${error.message}`);
    process.exitCode = EXIT_INPUT;
  } else {
    console.error(`check-licenses: internal error: ${error?.stack ?? error}`);
    process.exitCode = EXIT_INPUT;
  }
}
