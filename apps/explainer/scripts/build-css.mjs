/**
 * Compiles src/styles.css with the website's own Tailwind CSS 4 toolchain (same versions as
 * apps/website), so utilities, tokens and keyframes match the site exactly. Writes
 * src/generated/styles.css, which the composition imports. Pass --watch to rebuild on change.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import postcss from "postcss";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = path.join(root, "src/styles.css");
const output = path.join(root, "src/generated/styles.css");

async function build() {
  const started = performance.now();
  const css = await readFile(input, "utf8");
  const result = await postcss([tailwind({ base: root })]).process(css, {
    from: input,
    to: output,
  });
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, result.css);
  const ms = Math.round(performance.now() - started);
  console.log(
    `[css] ${path.relative(root, output)} ${(result.css.length / 1024).toFixed(0)} KiB in ${ms} ms`,
  );
}

await build();

if (process.argv.includes("--watch")) {
  let timer;
  const rebuild = () => {
    clearTimeout(timer);
    timer = setTimeout(() => build().catch((err) => console.error("[css]", err.message)), 150);
  };
  for (const dir of [path.join(root, "src"), path.resolve(root, "../website/src")]) {
    watch(dir, { recursive: true }, (_event, file) => {
      if (file && !file.includes("generated")) rebuild();
    });
  }
  console.log("[css] watching src/ and ../website/src/");
}
