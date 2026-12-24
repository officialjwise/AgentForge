// Compares three lists: the routes that the running programs registered, the operations of the
// published contracts, and the requests of the collections. They are matched by method and path.
const normal = (path) => "/" + path.replace(/^\/+/, "").replace(/\{(\w+)\}/g, ":$1");
export const key = (method, path) => method.toUpperCase() + " " + normal(path);

export function* requests(item, folder = []) {
  for (const i of item)
    if (i.item) yield* requests(i.item, [...folder, i.name]);
    else yield { ...i, folder };
}
// A request to one of our programs names its address by a variable of ours.
export const ours = ({ request }) => /^\{\{(base|support)_url\}\}$/.test(request.url.host?.[0]);
export const place = ({ request }) => key(request.method, request.url.path.join("/"));

// One contract against its part of the collection. A collection can serve several.
export function covered(operations, collection) {
  const contracted = new Map(operations.map((o) => [key(o.method, o.path), o]));
  const { address } = operations[0];
  const all = [...requests(collection.item)].filter(
    (r) => !ours(r) || r.request.url.host[0] === `{{${address}}}`,
  );
  const reference = all.filter((r) => r.folder[0] === "Reference");
  const single = reference.filter((r) => !/-variant-/.test(r.id));
  const count = new Map();
  for (const r of single) count.set(place(r), (count.get(place(r)) ?? 0) + 1);
  const steps = all.filter((r) => r.folder[0] === "Workflows" && ours(r));
  return {
    contracted: [...contracted.keys()],
    missing: [...contracted.keys()].filter((k) => !count.has(k)),
    duplicate: [...count].filter(([, n]) => n > 1).map(([k]) => k),
    phantom: [...new Set(all.filter(ours).map(place))].filter((k) => !contracted.has(k)),
    single: single.length,
    variants: reference.length - single.length,
    steps: steps.length,
  };
}
// What is in a collection, folder by folder.
export const inside = (collection) => ({
  // Requests to the identity provider and to the local inbox, by name.
  elsewhere: [...requests(collection.item)].filter((r) => !ours(r)).map((r) => r.name),
  folders: collection.item[0].item.map((f) => ({
    name: f.name,
    operations: f.item.filter((i) => !/-variant-/.test(i.id)).length,
    variants: f.item.filter((i) => /-variant-/.test(i.id)).length,
  })),
  workflows: collection.item[1].item.map((f) => ({ name: f.name, steps: f.item.length })),
});
// The routes of a program against both other lists. `registered` comes from the program, not from a
// document, and one program can serve several contracts.
export function differences(registered, parts) {
  const contracted = parts.flatMap((p) => p.contracted);
  return {
    "Registered and not in a contract": registered.filter((r) => !contracted.includes(r)),
    "In a contract and not registered": contracted.filter((r) => !registered.includes(r)),
    "In a contract and not in a collection": parts.flatMap((p) => p.missing),
    "Twice in the reference": parts.flatMap((p) => p.duplicate),
    "In a collection and not in the contract": parts.flatMap((p) => p.phantom),
  };
}
export function table(collections) {
  const rows = collections.flatMap((c) => c.parts);
  const sum = (count) => rows.reduce((n, r) => n + count(r), 0);
  const unique = new Set(rows.flatMap((r) => r.contracted));
  const lines = [
    "# What the Postman collections cover",
    "",
    "Written by `pnpm postman:build`. It compares the published contracts with the collections. `pnpm postman:test` compares both with the routes that the running programs register, and reports which requests really ran.",
    "",
    "| Contract | Operations | In the reference | Missing | Twice | Not in the contract | Other uses of an operation | Workflow steps |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map((r) =>
      [
        "",
        r.title,
        r.contracted.length,
        r.single,
        r.missing.length,
        r.duplicate.length,
        r.phantom.length,
        r.variants,
        r.steps,
        "",
      ]
        .join(" | ")
        .trim(),
    ),
    "",
    `Together ${sum((r) => r.single)} of ${sum((r) => r.contracted.length)} operations. They have ${unique.size} different combinations of method and path, because each program has health checks of its own.`,
  ];
  for (const { name, folders, workflows, elsewhere } of collections)
    lines.push(
      "",
      `## ${name}`,
      "",
      "| Folder | Operations | Other uses |",
      "| --- | --- | --- |",
      ...folders.map((f) => `| ${f.name} | ${f.operations} | ${f.variants} |`),
      "",
      "| Workflow | Steps |",
      "| --- | --- |",
      ...workflows.map((w) => `| ${w.name} | ${w.steps} |`),
      "",
      `Requests that do not go to an API of AgentForge: ${elsewhere.length ? elsewhere.join("; ") : "none"}.`,
    );
  return lines.join("\n") + "\n";
}
