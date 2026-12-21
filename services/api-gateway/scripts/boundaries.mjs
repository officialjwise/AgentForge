import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import ts from "typescript";
for (const file of readdirSync("src", { recursive: true }).filter((f) => f.endsWith(".ts"))) {
  const source = readFileSync("src/" + file, "utf8");
  const module = file.split("/")[1];
  for (const { fileName: name } of ts.preProcessFile(source).importedFiles) {
    const target = name.startsWith(".")
      ? relative(resolve("src"), resolve("src", dirname(file), name))
      : name;
    if (
      (target.startsWith("modules/") &&
        file !== "app.module.ts" &&
        (!file.startsWith("modules/") || target.split("/")[1] !== module)) ||
      (file.endsWith("controller.ts") &&
        /^(pg$|db\/|outbox\/|messaging\/)|repository$/.test(target)) ||
      (file.endsWith("repository.ts") && /^(messaging|outbox|@nats-io)\//.test(target))
    )
      throw Error(file + " cannot import " + target);
  }
  if (/\.query(?:<[^>]*>)?\(\s*`[^`]*\$\{/.test(source))
    throw Error("SQL interpolation in " + file);
}
