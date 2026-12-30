// Looks for calls and rules that make a decision slow, by chance and for as long as one wants. The slowest that
// it finds stand in measure.ts. Run with "node test/hostile.ts 60" for a minute.
import { fileURLToPath } from "node:url";
import {
  evaluate,
  loadBundle,
  prepare,
  Refused,
  type Facts,
  type LoadedBundle,
} from "../src/index.ts";
import { bundle, invoke, repository, rules, thing, tnt, tool } from "./samples.ts";

// Always the same numbers for the same seed.
export function chance(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(next() * n);
  return { next, below, of: <T>(list: readonly T[]) => list[below(list.length)]! };
}
type Chance = ReturnType<typeof chance>;
// Plain letters, some that fold to others, to several others or to some with a "/" between them, some in which
// a byte looks like a letter, and marks that have to be brought into order.
const signs = [
  ..."aAbB.-_e",
  ..."äÄßẞİςΣ",
  ..."…⁗㌖ﬀ\ufdfa\ufdfb",
  ..."℀℁℅℆／",
  ..."䅁慡ЖЀ\u2e2e\u6161",
  ..."＊．\u0301\u0323\u0345",
];
const word = (c: Chance, letters: readonly string[], length: number) => {
  // Mostly the same again and again, with something else in between.
  const unit = Array.from({ length: 1 + c.below(4) }, () => c.of(letters)).join("");
  const text = unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
  const at = c.below(length + 1);
  return c.below(3) ? text : text.slice(0, at) + c.of(letters) + text.slice(at + 1);
};
const cut = (text: string, length: number) => [...text.slice(0, length)].join("");
export interface Made {
  readonly facts: Facts;
  readonly ours: unknown;
}
export function make(c: Chance): Made {
  const letters = Array.from({ length: 1 + c.below(4) }, () => c.of(signs));
  const size = c.of([1, 2, 5, 20, 60, 200, 1000, 4000]);
  const deep = c.of([1, 1, 3, 16, 60]);
  const many = c.of([1, 16, 100, 300, 500]);
  const paths = Array.from(
    { length: many },
    (_, i) =>
      cut(
        Array.from({ length: deep }, () =>
          word(c, letters, Math.max(1, Math.floor(size / deep))),
        ).join("/"),
        4080,
      ) + (c.below(9) ? "x" + i : ""),
  );
  const share = 64 * 1024;
  let together = 0;
  const files = [...new Set(paths)].filter((p) => (together += p.length) <= share);
  const globs = Array.from({ length: c.of([10, 75, 150, 300]) }, (_, i) => {
    const parts = Array.from({ length: c.of([1, 1, 2, 5, 15]) }, () =>
      c.below(3)
        ? word(c, letters, 1 + c.below(c.of([3, 8, 60, 190])))
        : c.of(["**", "*", "*" + c.of(letters) + "*"]),
    );
    const star = c.of(["", "*", "**/"]);
    return cut(star + parts.join("/"), 190) + (c.below(4) ? "" : "*" + i);
  });
  const branches = c.below(4) === 0;
  const each = Math.ceil(globs.length / c.of([1, 3, 20, 100]));
  const groups = Array.from({ length: Math.ceil(globs.length / each) }, (_, i) => [
    ...new Set(globs.slice(i * each, (i + 1) * each)),
  ]);
  const use = c.of(["named", "named", "below"] as const);
  const resources = branches
    ? Array.from({ length: c.of([1, 10, 100]) }, (_, i) =>
        repository({ name: cut(word(c, letters, 240), 240) + i, protected: false }, i + 1),
      )
    : c.below(5)
      ? [thing("workspace")]
      : Array.from({ length: 100 }, (_, i) => thing("external", i + 1));
  return {
    facts: invoke({
      tool: tool(c.of(["read_only", "workspace_write"] as const), use),
      arguments: { files },
      resources,
    }),
    ours: {
      schema_version: "1.0",
      bundle_id: "ours",
      version: 1,
      scope: "tenant",
      tenant_id: tnt,
      rules: groups.map((list, i) => ({
        id: "r" + i,
        reason: "Because.",
        effect: "deny",
        when: branches
          ? { branch_names: list }
          : c.below(5)
            ? { paths: list }
            : { paths: list, except_paths: list.map((g) => cut(g, 180) + "z") },
      })),
    },
  };
}
// The rules without the globs that nobody can read. Nothing if none are left.
type Rules = { rules: { when: Record<string, string[]> }[] };
export function load(ours: Made["ours"]): LoadedBundle | undefined {
  const left = structuredClone(ours) as Rules;
  for (let round = 0; left.rules.length && round < 2000; round++)
    try {
      return loadBundle(left);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      const [, , rule, , name, at] = e.at.split("/");
      const { when } = left.rules[Number(rule)] ?? {};
      if (!when) return undefined;
      if (name && at && when[name]!.length > 1) when[name]!.splice(Number(at), 1);
      else left.rules.splice(Number(rule), 1);
    }
  return undefined;
}
// The call with as many of its files as can be read.
export function call(facts: Facts) {
  let { files } = facts.arguments as { files: string[] };
  for (;;) {
    const read = prepare({ ...facts, arguments: { files } });
    if (!("refused" in read) || files.length < 2) return read;
    const at = Number(read.at.split("/")[3]);
    files = Number.isInteger(at)
      ? files.filter((_, i) => i !== at)
      : files.slice(0, files.length >> 1);
  }
}
const milliseconds = (work: () => unknown) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};
// The shortest of three, so that nothing else that the computer does counts.
const shortest = (work: () => unknown) => Math.min(...[1, 2, 3].map(() => milliseconds(work)));
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const seconds = Number(process.argv[2] ?? 10),
    seed = Number(process.argv[3] ?? Date.now() % 1e9);
  const c = chance(seed),
    end = performance.now() + seconds * 1000;
  const slowest = {
    prepare: [] as [number, string][],
    platform: [] as [number, string][],
    both: [] as [number, string][],
  };
  const seen = { tried: 0, refused: 0, "without rules": 0, "too much work": 0, others: 0 };
  const note = (of: keyof typeof slowest, ms: number, made: Made) => {
    const { arguments: a, resources } = made.facts;
    const first = (list: unknown) => JSON.stringify(list)?.slice(0, 90);
    const said = `${first((a as { files: string[] }).files)} ${first((made.ours as { rules: unknown[] }).rules)} ${resources.length}`;
    slowest[of].push([ms, said]);
    slowest[of].sort((a, b) => b[0] - a[0]).splice(5);
  };
  while (performance.now() < end) {
    const made = make(c);
    seen.tried++;
    note(
      "prepare",
      shortest(() => prepare(made.facts)),
      made,
    );
    const read = call(made.facts);
    if ("refused" in read) {
      seen.refused++;
      continue;
    }
    note(
      "platform",
      shortest(() => evaluate(read, rules)),
      made,
    );
    let ours: LoadedBundle | undefined = load(made.ours);
    if (!ours) {
      seen["without rules"]++;
      continue;
    }
    note(
      "both",
      shortest(() => evaluate(read, rules, ours)),
      made,
    );
    const [reason] = evaluate(read, rules, ours).reasons;
    seen[reason?.code === "too_much_work" ? "too much work" : "others"]++;
  }
  console.log(`Seed ${seed}, ${bundle.rules.length} rules of the platform`, seen);
  for (const [of, list] of Object.entries(slowest))
    for (const [ms, said] of list) console.log(of.padEnd(9), ms.toFixed(2).padStart(8), "ms", said);
}
