import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import { fold, glob, means, meansBelow, meansExactly, name, plain } from "../src/paths.ts";
import { runs } from "./samples.ts";
const parsed = (text: string) => glob(text) ?? assert.fail("no glob: " + text);

test("knows one spelling of a path", () => {
  const good = [
    "a",
    ".env",
    "src/a b/c.ts",
    "a..b/.c",
    "-x",
    "ä/€.txt",
    "a*b?[c]",
    "x".repeat(4096),
  ];
  good.push("a.c~", "v1.0~1", "~a", "backup~old", "longer-name~1");
  for (const path of good) assert.ok(plain(path), path);
  const other = [
    "",
    "/a",
    "a/",
    "a//b",
    ".",
    "..",
    "./a",
    "a/./b",
    "a/../b",
    "a\\b",
    "C:/a",
    "a:b",
  ];
  // On some system these are other names of ".env", or nobody sees the difference.
  const same = [
    ".env.",
    ".env ",
    " .env",
    "a. /b",
    "ENV~1",
    "a/env~12.loc",
    ".env/..namedfork/data",
  ];
  same.push("a\tb", "a\nb", "a\u0000", "a\u007f");
  const unseen = [
    "\u200b",
    "\u200e",
    "\u202e",
    "\u2028",
    "\ufeff",
    "\ufe0f",
    "\u00ad",
    "\u034f",
    "\ud800",
  ];
  for (const path of [...other, ...same, ...unseen.map((c) => ".e" + c + "nv"), "x".repeat(4097)])
    assert.ok(!plain(path), JSON.stringify(path));
});
test("knows two signs in a glob and refuses the others", () => {
  for (const text of ["a", "*", "**", "a*b*", "**/.env.*", ".git/**", "a/**/b"]) parsed(text);
  const bad = [
    "",
    "/a",
    "a/",
    "a//b",
    "../a",
    "a/..",
    "a?",
    "[ab]",
    "{a,b}",
    "a**",
    "**.ts",
    "a/b**/c",
    "a\\b",
  ];
  for (const text of bad) assert.equal(glob(text), undefined, text);
});
test("catches a protected file however it is written", () => {
  const caught: Record<string, string[]> = {
    "**/.env": [".env", "a/.env", "a/b/.ENV", "a/.Env", "．ｅｎｖ", "a/.e\u1d3av"],
    ".github/**": [".github", ".github/workflows/ci.yml", ".GitHub/x", ".gıthub/x"],
    "**/*.pem": ["x.pem", ".pem", "a/b.c.PEM"],
    "**/ſsh/**": ["SSH/config", "a/ssh"],
    "**/straße": ["STRASSE", "STRAẞE", "a/strasse"],
    "a/**/b": ["a/b", "a/x/b", "a/x/y/b"],
    "a*b*c": ["abc", "axbxc", "abbcc", "abcbc"],
    "a*bc*cd": ["abccd", "axbcxcd"],
    "a*a": ["aa", "aba"],
    // The last sigma of a Greek word has a form of its own, and before a star nobody knows whether it is.
    "ΟΔΟΣ*": ["οδος", "ΟΔΟΣ.txt", "οδοσαμα"],
  };
  const missed: Record<string, string[]> = {
    "**/.env": ["env", "x.env", ".env.local", ".env/a", ".envrc"],
    ".github/**": ["a/.github", ".githubx/a", "github"],
    "**/*.pem": ["pem", "a.pem/b", "a.pemx"],
    "a/**/b": ["a", "b", "a/b/c", "x/a/b"],
    "a*b*c": ["ab", "ac", "abcd", "xabc"],
    "a*bc*cd": ["abcd", "abc", "acd"],
    "a*a": ["a", "ab"],
  };
  for (const [g, paths] of Object.entries(caught))
    for (const p of paths) assert.ok(means(parsed(g), name(p)), g + " has to mean " + p);
  for (const [g, paths] of Object.entries(missed))
    for (const p of paths) assert.ok(!means(parsed(g), name(p)), g + " must not mean " + p);
});
test("an exception has to be spelled exactly", () => {
  const g = parsed("**/.env.example");
  assert.ok(meansExactly(g, name("a/.env.example")));
  assert.ok(!meansExactly(g, name("a/.ENV.example")));
  assert.ok(!meansExactly(g, name("a/.ｅnv.example")));
});
test("no character has a form that looks like another file", () => {
  for (let code = 0; code < 0x110000; code++) {
    if (code === 0xd800) code = 0xe000;
    const c = String.fromCodePoint(code);
    const forms = [c.toUpperCase(), c.toLowerCase(), c.normalize("NFKC"), c.normalize("NFD")];
    if (forms.every((form) => form === c)) continue;
    const folded = fold(c);
    for (const form of [...forms, folded]) assert.equal(fold(form), folded, code.toString(16));
  }
});

// The same said in the plainest way, for a small world with short names.
const part = fc.constantFrom("**", "*", "a", "b", "a*", "*b", "a*b", "*a*", "b*a*b");
const word = fc.string({ unit: fc.constantFrom("a", "b"), minLength: 1, maxLength: 4 });
const regex = (glob: string) => RegExp("^" + glob.replaceAll("*", ".*") + "$");
const simple = (parts: string[], names: string[]): boolean => {
  const [first, ...rest] = parts,
    [text, ...more] = names;
  if (first === undefined) return text === undefined;
  if (first === "**") return simple(rest, names) || (text !== undefined && simple(parts, more));
  return text !== undefined && regex(first).test(text) && simple(rest, more);
};
const few = fc.array(part, { minLength: 1, maxLength: 5 });
const place = fc.array(word, { minLength: 1, maxLength: 6 });
test("agrees with the plainest way to say it", async () => {
  await fc.assert(
    fc.property(few, place, (parts, names) => {
      const g = parsed(parts.join("/")),
        n = name(names.join("/"));
      assert.equal(means(g, n), simple(parts, names));
      assert.equal(meansExactly(g, n), simple(parts, names));
    }),
    runs(20000),
  );
});
test("says when something further down could be meant", async () => {
  assert.ok(meansBelow(parsed(".github/workflows/*"), name(".GitHub")));
  assert.ok(!meansBelow(parsed(".github/workflows/*"), name("github")));
  // Each of these names fits every part of the globs above that is no star, or the shortest text of it.
  const names = ["a", "b", "ab", "bab"];
  const further = (parts: string[], at: string[], more: number): boolean =>
    names.some(
      (n) => simple(parts, [...at, n]) || (more > 1 && further(parts, [...at, n], more - 1)),
    );
  await fc.assert(
    fc.property(
      fc.array(part, { minLength: 1, maxLength: 4 }),
      fc.array(word, { minLength: 1, maxLength: 3 }),
      (parts, at) =>
        assert.equal(
          meansBelow(parsed(parts.join("/")), name(at.join("/"))),
          further(parts, at, 4),
        ),
    ),
    runs(1000),
  );
});
test("bounds the work, whatever a path or a glob looks like", () => {
  assert.ok(plain("a/".repeat(63) + "a") && !plain("a/".repeat(64) + "a"));
  assert.ok(glob("**/a/".repeat(7) + "**/a") && !glob("**/a/".repeat(8) + "a"));
  const slow: [string, string][] = [
    ["**/a*a/".repeat(7) + "**/b*", "aa/".repeat(63) + "ab"],
    ["a*".repeat(99) + "b", "a".repeat(4095) + "c"],
  ];
  for (const [g, n] of slow) {
    const pattern = parsed(g),
      path = name(n);
    const start = performance.now();
    for (let i = 0; i < 100; i++) assert.equal(means(pattern, path), false);
    assert.ok(performance.now() - start < 1000, g);
  }
});
