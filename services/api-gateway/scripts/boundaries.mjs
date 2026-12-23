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
// A forgotten "await" can lose an audit entry or hide an error, and nothing else would say so.
const { config } = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
const { fileNames, options } = ts.parseJsonConfigFileContent(config, ts.sys, ".");
const program = ts.createProgram(fileNames, { ...options, noEmit: true });
const checker = program.getTypeChecker();
const promise = (type) =>
  (type.isUnion() ? type.types : [type]).some((t) => t.symbol?.name === "Promise");
const settled = (e, file) =>
  ts.isAwaitExpression(e) ||
  ts.isVoidExpression(e) ||
  ts.isBinaryExpression(e) || // kept in a variable
  (ts.isCallExpression(e) &&
    (e.expression.name?.text === "catch" ||
      (e.parent.parent === file && e.expression.getText() === "test")));
for (const name of fileNames) {
  const file = program.getSourceFile(name);
  const visit = (node) => {
    if (
      ts.isExpressionStatement(node) &&
      !settled(node.expression, file) &&
      promise(checker.getTypeAtLocation(node.expression))
    )
      throw Error(
        `${relative(".", name)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} does not wait for a promise`,
      );
    ts.forEachChild(node, visit);
  };
  visit(file);
}
