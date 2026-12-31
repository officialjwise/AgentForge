import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import ts from "typescript";
// The administration is another process with rights of its own. It shares what both processes need and
// nothing that decides about customers. Only the relay process runs its worker.
const shared =
  /^(admin|api|common|config|db|health|identity|settings)\/|^(mail\/queue|outbox\/(events|writer)|serve)$/;
// So is the process that programs ask whether a step may happen.
const judging = /^(policy|api|common|config|db|health)\/|^serve$/;
const allowed = (file, target) => {
  if (file.startsWith("policy/")) return judging.test(target);
  if (target.startsWith("policy/")) return false;
  if (!file.startsWith("admin/"))
    return (
      !target.startsWith("admin/") ||
      (file === "outbox/relay.main.ts" && /^admin\/worker\//.test(target))
    );
  return (
    shared.test(target) && (file.startsWith("admin/worker/") || !/^admin\/worker\//.test(target))
  );
};
// What decides who may do something never depends on a switch (FR-ADM-016).
const deciding =
  /^(authz|identity|admin\/(authz|session)|common|policy)\/|^admin\/(governance|audit)\.ts$/;
for (const file of readdirSync("src", { recursive: true }).filter((f) => f.endsWith(".ts"))) {
  const source = readFileSync("src/" + file, "utf8");
  const module = file.split("/")[1];
  for (const { fileName: name } of ts.preProcessFile(source).importedFiles) {
    const local = name.startsWith(".");
    const target = local ? relative(resolve("src"), resolve("src", dirname(file), name)) : name;
    if (
      (target.startsWith("modules/") &&
        file !== "app.module.ts" &&
        (!file.startsWith("modules/") || target.split("/")[1] !== module)) ||
      (file.endsWith("controller.ts") &&
        /^(pg$|db\/|outbox\/|messaging\/)|repository$/.test(target)) ||
      (file.endsWith("repository.ts") && /^(messaging|outbox|@nats-io)\//.test(target)) ||
      (local && !allowed(file, target)) ||
      (deciding.test(file) && target === "settings/features")
    )
      throw Error(file + " cannot import " + target);
  }
  // The customers' tables are touched in one place of the administration, where everybody can look.
  if (/^admin\/(?!ports\/|worker\/)/.test(file) && /\bcontrol\.[a-z]/.test(source))
    throw Error(file + " names a table of the customers");
}
const { config } = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
const { fileNames, options } = ts.parseJsonConfigFileContent(config, ts.sys, ".");
const program = ts.createProgram(fileNames, { ...options, noEmit: true });
const checker = program.getTypeChecker();
const at = (file, node) =>
  `${relative(".", file.fileName)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
// Text that stands in the source, or one of a few texts that do. Values travel as parameters, never
// inside of an SQL statement.
const literal = (node) => {
  if (ts.isStringLiteralLike(node)) return true;
  if (ts.isTemplateExpression(node)) return node.templateSpans.every((s) => literal(s.expression));
  if (ts.isBinaryExpression(node)) return literal(node.left) && literal(node.right);
  const type = checker.getTypeAtLocation(node);
  if ((type.isUnion() ? type.types : [type]).every((t) => t.isStringLiteral())) return true;
  if (!ts.isIdentifier(node)) return false;
  let symbol = checker.getSymbolAtLocation(node);
  if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const from = symbol?.valueDeclaration;
  return (
    !!from &&
    ts.isVariableDeclaration(from) &&
    !!(from.parent.flags & ts.NodeFlags.Const) &&
    !!from.initializer &&
    literal(from.initializer)
  );
};
const queries = (node) =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === "query" &&
  node.arguments.length > 0;
// A forgotten "await" can lose an audit entry or hide an error, and nothing else would say so.
const promise = (type) =>
  (type.isUnion() ? type.types : [type]).some((t) => t.symbol?.name === "Promise");
const settled = (e, file) =>
  ts.isAwaitExpression(e) ||
  ts.isVoidExpression(e) ||
  ts.isBinaryExpression(e) || // kept in a variable
  (ts.isCallExpression(e) &&
    (e.expression.name?.text === "catch" ||
      (e.parent.parent === file && e.expression.getText() === "test")));
let statements = 0;
for (const name of fileNames) {
  const file = program.getSourceFile(name);
  // The migrations are files of their own, each with a digest that is checked.
  const product = /^src\/(?!db\/migrate\.ts$)/.test(relative(".", name));
  const visit = (node) => {
    if (product && queries(node)) {
      statements++;
      if (!literal(node.arguments[0])) throw Error("SQL that is not constant in " + at(file, node));
    }
    if (
      ts.isExpressionStatement(node) &&
      !settled(node.expression, file) &&
      promise(checker.getTypeAtLocation(node.expression))
    )
      throw Error(at(file, node) + " does not wait for a promise");
    ts.forEachChild(node, visit);
  };
  visit(file);
}
if (!statements) throw Error("No SQL statement was looked at");
