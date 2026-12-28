#!/usr/bin/env node
/**
 * Scans the console's build output for material no frontend may hold, and the integrated build
 * for anything of the fixture preview. Mirrors the pattern names of the customer web's scan
 * (Session 4) so the two can be compared. Reads files only; starts nothing.
 *
 * Usage, from apps/admin after `pnpm build` and `pnpm build:preview`:
 *   node scripts/scan-bundles.mjs
 * Exit 0 when every pattern has no hit, 1 otherwise, 2 when a build is missing.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const APP = process.cwd();
const TEXT = /\.(js|mjs|cjs|json|html|rsc|txt|body|meta|css|map)$/;

/** No frontend may hold these, in any build, client or server output. */
const SECRETS = {
  client_secret: /client[_-]?secret/i,
  private_key: /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  bearer_literal: /Bearer\s+[A-Za-z0-9._~+/-]{20,}/,
  jwt_literal: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  oidc_library: /oidc-client|openid-client|next-auth|@auth\/core|keycloak-js|oauth4webapi/i,
  home_path: /\/Users\/[A-Za-z]|\/home\/[a-z][a-z0-9_-]*\//,
  next_public: /NEXT_PUBLIC_(?!AF_ADMIN_MODE\b)[A-Z0-9_]+/,
  token_storage:
    /(localStorage|sessionStorage)\.setItem\(\s*["'`][^"'`]*(token|session|jwt|auth|secret|csrf)/i,
};

/** Fixture-preview material: none of it may reach the integrated build. */
const PREVIEW_ONLY = {
  preview_banner: /Isolated fixture preview/,
  synthetic_dataset: /Synthetic preview data|synthetic dataset/,
  role_switch: /Preview tools|Preview persona/,
  sample_ids: /\b(APR-1051|SEC-5521|INC-0142|org-northwind|org-kestrel|stf-super)\b/,
  sample_orgs: /Northwind Labs|Kestrel Freight|Orbitwise Education|Lumen Grid/,
  test_currency_amount: /\b\d[\d,]*\.\d\d XTS\b/,
  // The customer web scan's shipping-build patterns, as Session 4 listed them.
  example_test: /example\.test/,
  simulated: /\(simulated\)|\bSimulate[ds]?\b/,
  role_query: /\?as=[a-z_]+/,
  test_login: /test[ -]login/i,
};

/**
 * Source maps carry whole source files, comments and unused exports included. These two texts are
 * known, and only inside a map, only from the named file. The same text in code that runs, or from
 * any other file, is still a hit.
 */
const KNOWN_IN_MAPS = [
  // A comment in Next.js: "Simulate a RegExp match from the req.url input".
  { pattern: "simulated", source: /\/next\/dist\/esm\/server\/server-utils\.js$/ },
  // The default text of the shared FixtureLabel, which the integrated build does not use.
  { pattern: "preview_banner", source: /\/packages\/ui\/src\/react\/primitives\.tsx$/ },
];

/** The text of a source map without the known files' contents. Unreadable maps stay as they are. */
function withoutKnown(text, name) {
  const known = KNOWN_IN_MAPS.filter((k) => k.pattern === name);
  if (!known.length) return text;
  try {
    const map = JSON.parse(text);
    for (const part of map.sections?.map((s) => s.map) ?? [map]) {
      part.sourcesContent = part.sourcesContent?.map((content, i) =>
        known.some((k) => k.source.test(part.sources[i])) ? null : content,
      );
    }
    return JSON.stringify(map);
  } catch {
    return text;
  }
}

function files(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : TEXT.test(name) ? [path] : [];
  });
}

let total = 0;
function scan(title, dir, patterns) {
  const list = files(dir);
  if (!list.length) {
    process.stdout.write(`== ${title}: missing (${relative(APP, dir)}); build it first\n`);
    process.exitCode = 2;
    return;
  }
  process.stdout.write(`== ${title}: ${list.length} files\n`);
  const texts = list.map((f) => [f, readFileSync(f, "utf8")]);
  for (const [name, re] of Object.entries(patterns)) {
    const found = texts.filter(([, t]) => re.test(t));
    const hits = found
      .filter(([f, t]) => !f.endsWith(".map") || re.test(withoutKnown(t, name)))
      .map(([f]) => relative(APP, f));
    const known = found.length - hits.length;
    total += hits.length;
    process.stdout.write(
      `${hits.length ? "HIT " : "ok  "} ${name}${hits.length ? `: ${hits.length} file(s), e.g. ${hits.slice(0, 3).join(", ")}` : ""}${known ? ` (${known} source map(s) with a known text only)` : ""}\n`,
    );
  }
  process.stdout.write("\n");
}

const integrated = join(APP, ".next-integrated");
const preview = join(APP, ".next-preview");
scan("integrated client (static)", join(integrated, "static"), { ...SECRETS, ...PREVIEW_ONLY });
scan("integrated server", join(integrated, "server"), { ...SECRETS, ...PREVIEW_ONLY });
scan("preview client (static), secrets only", join(preview, "static"), SECRETS);
scan("preview server, secrets only", join(preview, "server"), SECRETS);

// Fail-closed cross-check: the preview patterns do find the dataset in the preview build.
const crossCheck = files(join(preview, "static")).some((f) =>
  PREVIEW_ONLY.sample_orgs.test(readFileSync(f, "utf8")),
);
process.stdout.write(
  `cross-check: the preview client contains the synthetic dataset: ${crossCheck}\n`,
);
if (!crossCheck) process.exitCode = 2;
process.stdout.write(`TOTAL HITS ${total}\n`);
if (total && !process.exitCode) process.exitCode = 1;
