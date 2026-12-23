// pnpm mail:gallery            sends one example of every message to the local mail catcher
// pnpm mail:preview <folder>   writes the same examples as files, with a page that lists them
// pnpm mail:themes [--check]   writes the identity provider's email themes, or reports differences
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogue, type Entry } from "./catalogue.ts";
import type { Audience } from "./document.ts";
import { escape } from "./html.ts";
import { theme } from "./keycloak.ts";
import { document, letter, render } from "./render.ts";
import { reader, samples } from "./samples.ts";
import { Smtp } from "./smtp.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const examples = catalogue.filter((e) => e.status !== "design_only");
const example = (e: Entry) => ({
  ...document(e.key, samples[e.key] ?? {}, reader, { environment: "Local development" }),
  preview: {
    id: e.id,
    note:
      "example with made-up data, not a real message" +
      (e.status === "active" ? "" : ". AgentForge does not send this one yet"),
  },
});
async function gallery() {
  // Only ever the catcher on this machine, which has no way to pass a message on.
  const port = Number(process.env.SMTP_PORT ?? 51025);
  const server = new Smtp({ host: "127.0.0.1", port, security: "none", timeout: 5000 });
  const run = Date.now().toString(36);
  for (const e of examples) {
    const { subject, ...message } = letter(example(e));
    await server.send({
      ...message,
      subject: `[Preview ${e.id}] ${subject}`,
      id: ["preview", run, e.key].join("."),
      from: { address: "preview@agentforge.test", name: "AgentForge preview" },
      to: { address: reader.email, name: reader.name },
      headers: { "X-Tags": ["preview", e.id, e.status].join(", ") },
    });
  }
  console.log(
    `Sent ${examples.length} examples. Open http://localhost:${process.env.MAIL_UI_PORT ?? 58025}`,
  );
}
function preview(folder: string) {
  mkdirSync(folder, { recursive: true });
  const rows = examples.map((e) => {
    const { subject, html, text } = render(example(e));
    const name = e.id + "-" + e.key;
    writeFileSync(join(folder, name + ".html"), html);
    writeFileSync(join(folder, name + ".txt"), text);
    return `<tr><td>${e.id}</td><td><a href="${name}.html">${escape(subject)}</a></td><td><a href="${name}.txt">Text</a></td><td>${escape(e.owner)}</td><td>${escape(e.status)}</td></tr>`;
  });
  writeFileSync(
    join(folder, "index.html"),
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>AgentForge email examples</title>
<style>body{font:15px/1.6 system-ui;margin:40px auto;max-width:960px;padding:0 20px;color-scheme:light dark}td,th{padding:6px 16px 6px 0;text-align:left}</style>
<h1>Email examples</h1><p>Made-up data. None of these is a real message.</p>
<table><tr><th>ID</th><th>Subject</th><th></th><th>Sent by</th><th>Status</th></tr>${rows.join("\n")}</table></html>\n`,
  );
  console.log(`Wrote ${examples.length} examples to ${folder}`);
}
function themes(check: boolean) {
  const differences: string[] = [];
  for (const audience of ["customer", "staff"] satisfies Audience[]) {
    const folder = join(root, "infrastructure/identity/themes", "agentforge-" + audience, "email");
    const wanted = theme(audience);
    const present = existsSync(folder)
      ? readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile())
          .map((f) => relative(folder, join(f.parentPath, f.name)))
      : [];
    for (const [path, content] of wanted) {
      const file = join(folder, path);
      if (existsSync(file) && readFileSync(file, "utf8") === content) continue;
      differences.push(relative(root, file));
      if (check) continue;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    for (const path of present.filter((p) => !wanted.has(p))) {
      differences.push(relative(root, join(folder, path)));
      if (!check) rmSync(join(folder, path));
    }
  }
  for (const file of differences) console.log((check ? "Differs: " : "Wrote ") + file);
  if (check && differences.length) {
    console.log("Run pnpm mail:themes");
    process.exitCode = 1;
  } else if (!differences.length) console.log("The email themes match the templates.");
}
const [command, argument] = process.argv.slice(2);
if (command === "gallery") {
  await gallery().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : "Failed");
    console.error("Is the mail catcher running? Start it with pnpm identity:start");
    process.exitCode = 1;
  });
} else if (command === "preview" && argument) preview(argument);
else if (command === "themes") themes(argument === "--check");
else {
  console.error("Use gallery, preview <folder> or themes [--check]");
  process.exitCode = 2;
}
