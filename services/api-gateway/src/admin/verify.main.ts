// Checks an export of the platform's audit trail. It needs the file and nothing else: no database, no
// network and no setting. With the file of the anchors it also notices a trail that was rewritten as a
// whole. Exit code 0: whole. 1: something does not fit. 2: the call or a file is wrong.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { examine } from "./trail/document";
const say = (text: string) => process.stdout.write(text + "\n");
function run(args: readonly string[]): number {
  const [file, flag, anchors] = args;
  if (!file || file.startsWith("-") || (flag !== undefined && (flag !== "--anchors" || !anchors))) {
    say("Usage: pnpm audit:verify <export.json> [--anchors <file>]");
    return 2;
  }
  // pnpm changes the directory. The caller means the one they are in.
  const read = (name: string) =>
    readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), name), "utf8");
  let document: unknown, outside: string | undefined;
  try {
    document = JSON.parse(read(file));
    outside = anchors === undefined ? undefined : read(anchors);
  } catch (e) {
    say("Cannot read it: " + (e instanceof Error ? e.message : "unknown error"));
    return 2;
  }
  const r = examine(document, outside);
  for (const f of r.findings) say((f.sequence === null ? "" : `Entry ${f.sequence}: `) + f.problem);
  if (r.findings.length) {
    say("NOT WHOLE");
    return 1;
  }
  say(`WHOLE: entries ${r.first} to ${r.last}, ${r.entries} in all, ${r.anchors} anchors agree`);
  if (outside === undefined)
    say(
      "Without the file of the anchors this cannot tell whether the trail was rewritten as a whole, or whether newer entries exist.",
    );
  return 0;
}
process.exitCode = run(process.argv.slice(2).filter((a) => a !== "--"));
