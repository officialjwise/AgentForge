// Finds the environment variables that the repository's code reads. A name that nobody described, or
// a description that nothing uses any more, fails `pnpm env:templates --check`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { root } from "./local.mjs";

const name = "([A-Z][A-Z0-9_]+)";
const readers = [
  [/\.[cm]?[jt]sx?$/, [`\\benv\\.${name}`, `\\benv\\[["']${name}["']\\]`]],
  [/^infrastructure\/.*\.ya?ml$/, [`\\$\\{${name}[:}?-]`]],
  [/\.properties$/, [`\\$\\{env\\.${name}`]],
  [/\.py$/, [`(?:environ(?:\\.get)?[[(]|getenv\\()\\s*["']${name}`]],
  [/\.(c|cc|cpp|h|hpp)$/, [`getenv\\("${name}"`]],
  // Only with a default or a check: any other name is the script's own.
  [/\.sh$/, [`\\$\\{${name}:?[-+?=]`]],
];
// Set by the shell, the package manager or a test's own fixture.
const system = /^(BASH\w*|HOME|PATH|PWD|TMPDIR|UID|PIPESTATUS|INIT_CWD|SHIM_\w+)$/;
const own =
  /^(infrastructure\/environment\/(register|render)\.mjs|docs\/|\.env)|\.(md|lock|png|svg)$/;

// used: name → the files that read it. text: all code, to look for a name that is built from parts.
export function scan() {
  const list = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  const used = new Map();
  let text = "";
  for (const file of list.split("\n")) {
    if (!file || own.test(file)) continue;
    const patterns = readers.filter(([kind]) => kind.test(file)).flatMap(([, p]) => p);
    if (!patterns.length && !/\.(json|ftl)$/.test(file)) continue;
    let content;
    try {
      content = readFileSync(root + file, "utf8");
    } catch {
      continue; // Deleted, but not committed yet.
    }
    text += content + "\n";
    // A script may also use that notation for a variable of its own, set at the start of a line.
    const set = file.endsWith(".sh")
      ? content.matchAll(/^\s*(?:local |export |readonly )?([A-Z][A-Z0-9_]+)=(?!["']?\$\{\1)/gm)
      : [];
    const ignored = new Set([...set].map((m) => m[1]));
    for (const pattern of patterns)
      for (const [, found] of content.matchAll(new RegExp(pattern, "g")))
        if (!system.test(found) && !ignored.has(found))
          used.set(found, (used.get(found) ?? new Set()).add(file));
  }
  return { used, text };
}
export function findings(described) {
  const { used, text } = scan();
  const words = new Set(text.match(/\b[A-Z][A-Z0-9_]+\b/g));
  return [
    ...[...used]
      .filter(([n]) => !described.has(n))
      .map(([n, files]) => `${n} is read by ${[...files][0]} and described nowhere`),
    ...[...described].filter((n) => !words.has(n)).map((n) => `${n} is described and used nowhere`),
  ];
}
