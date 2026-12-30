// How long a decision takes (5A-N01: below 5 ms for 95 of 100, in the same process). Run with "pnpm measure".
import { cpus, release } from "node:os";
import { fileURLToPath } from "node:url";
import {
  binding,
  evaluate,
  loadBundle,
  prepare,
  type Facts,
  type LoadedBundle,
} from "../src/index.ts";
import {
  create,
  environment,
  invoke,
  made,
  repository,
  rules,
  thing,
  tnt,
  tool,
} from "./samples.ts";

const list = (length: number, path: (i: number) => string) =>
  Array.from({ length }, (_, i) => path(i));
const write = (files: string[]) =>
  invoke({ tool: tool("workspace_write", "named"), arguments: { files } });
export const calls: Record<string, Facts> = {
  "reads a file": invoke(),
  "writes 500 files": write(list(500, (i) => "packages/part-" + i + "/src/file.ts")),
  "the same, long paths": write(
    list(500, (i) => "apps/api/src/modules/organizations/members/invitation-" + i + ".test.ts"),
  ),
  "starts a run": create(),
  "pushes a branch": invoke({
    tool: tool("external_side_effect"),
    arguments: { note: "x".repeat(1000) },
    resources: [thing("workspace"), repository()],
  }),
  "deploys to production": invoke({
    tool: tool("external_side_effect"),
    arguments: {},
    resources: [thing("external")],
    environment: environment("production"),
  }),
};
const ours = (globs: string[], more = 0, name: "paths" | "branch_names" = "paths") => {
  const deny = { reason: "Because.", effect: "deny" };
  return loadBundle({
    schema_version: "1.0",
    bundle_id: "ours",
    version: 1,
    scope: "tenant",
    tenant_id: tnt,
    rules: [
      ...globs.map((glob, i) => ({ ...deny, id: "g" + i, when: { [name]: [glob] } })),
      ...Array.from({ length: more }, (_, i) => ({
        ...deny,
        id: "r" + i,
        when: { resource_ids: [thing("external", i + 2).id] },
      })),
    ],
  });
};
// As much as a bundle of an organization can hold: 500 rules, and 300 names and stars in its globs.
export const full = ours(
  list(100, (i) => ["packages/part-*/**/z", "docs/c", "**/*.y", "infra/*.t"][i % 4]! + i),
  400,
);
// The largest call that is still read: as many files as possible, with paths as long as possible.
export const largest = write(
  list(500, (i) => ("services/api/src/modules/part-" + i + "/").padEnd(127, "handler-of-") + ".ts"),
);
// Slow shapes, as large as the limits let them be. Nobody writes such rules or names such files, unless to
// slow others down. hostile.ts looks for more of them.
const capitals = (i: number, name: string) => name + String(i).padStart(3, "0");
export const hostile: Record<string, [Facts, LoadedBundle]> = {
  "deep folders": [
    write(list(350, (i) => list(60, (n) => "A" + ((i + n) % 7)).join("/") + capitals(i, "/x"))),
    ours(list(18, (i) => "**/A*/".repeat(7) + "**/A" + i + "*")),
  ],
  "long names": [
    write(list(260, (i) => capitals(i, "A".repeat(246)))),
    ours(list(75, (i) => "**/*AAB*" + i + "*/**")),
  ],
  "characters that fold to several": [
    write(list(16, (i) => "x" + ".".repeat(4070) + i)),
    ours(list(280, (i) => "x" + "…".repeat(30) + (100 + i) + "…".repeat(30))),
  ],
  "names full of dots": [write(list(16, (i) => "a" + ".".repeat(4070) + "b" + i)), ours(["x"])],
  "small names in deep folders": [
    write(list(500, (i) => list(60, (n) => (n % 2 ? "慡" : "ς")).join("/") + i)),
    ours(list(95, (i) => "**/*慡*ς" + i)),
  ],
  "branches that fold to several": [
    invoke({
      resources: list(100, (i) => "\ufdfa".repeat(13) + i).map((name, i) =>
        repository({ name, protected: false }, i + 1),
      ),
    }),
    ours(
      list(95, (i) => "*\ufdfa*" + i),
      0,
      "branch_names",
    ),
  ],
};
// The milliseconds in which a processor worked for this process. They stand still while other programs have
// their turn, and go on in a loop that is slow.
export const worked = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};
export function measure(rounds: number, work: () => unknown, clock = () => performance.now()) {
  const times = Array.from({ length: rounds }, () => {
    const start = clock();
    work();
    return clock() - start;
  }).sort((a, b) => a - b);
  const at = (share: number) => times[Math.ceil(times.length * share) - 1]!;
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), most: at(1) };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version, platform, arch } = process;
  console.log(
    `Node ${version}, ${platform} ${release()} ${arch}, ${cpus()[0]?.model}. Milliseconds.`,
  );
  const show = (title: string, times: ReturnType<typeof measure>) =>
    console.log(
      title.padEnd(24),
      ...Object.entries(times).map(([at, ms]) => (at + " " + ms.toFixed(3)).padEnd(14)),
    );
  const each = (
    title: string,
    rounds: number,
    work: (facts: Facts, call: ReturnType<typeof made>) => unknown,
  ) => {
    console.log(`\n${title}, ${rounds} times each`);
    for (const [name, facts] of Object.entries(calls)) {
      const call = made(facts);
      show(
        name,
        measure(rounds, () => work(facts, call)),
      );
    }
  };
  each("Decides by the default rules (5A-N01)", 10000, (_, call) => evaluate(call, rules));
  each("The same with a full bundle of an organization", 2000, (_, call) =>
    evaluate(call, rules, full),
  );
  each("Checks the facts before", 2000, (facts) => prepare(facts));
  each("Makes the fingerprint after", 2000, (_, call) => binding(call));
  console.log("\nMade to be slow, 20 times each");
  for (const [name, [facts, bundle]] of Object.entries(hostile)) {
    const call = made(facts);
    show(
      name,
      measure(20, () => evaluate(call, rules, bundle)),
    );
  }
}
