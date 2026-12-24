// A Postman collection (format 2.1) in two parts: every operation of a contract once, for reference,
// and workflows that use them in order. The workflows name operations, so a request that the contract
// does not have cannot be written.
import { createHash } from "node:crypto";
import { STATUS_CODES } from "node:http";
import { codes, exampleId } from "./contract.mjs";

export const format = "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";
// The same collection keeps the same identity, so importing it again replaces it.
export const identity = (name) => {
  const h = createHash("sha256")
    .update("agentforge postman " + name)
    .digest("hex");
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "8" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
};
const script = (listen, code) => ({
  listen,
  script: { type: "text/javascript", exec: code.trim().split("\n") },
});
const json = (value) => JSON.stringify(value, null, 2);
const quoted = (value) => JSON.stringify(value);

// Runs before every request. Postman runs it first, then the script of the request itself.
const before = (addresses) => `
// Requests go to this machine only. A staging address has to be listed in allowed_hosts and then
// answers reading requests only. Nothing here ever runs against production.
const stage = pm.environment.get("stage");
const bases = ${JSON.stringify(addresses)}.map((name) => pm.environment.get(name) || "");
const here = bases.every((base) => /^http:\\/\\/(localhost|127\\.0\\.0\\.1):\\d+$/.test(base));
const hosts = (pm.environment.get("allowed_hosts") || "").split(",").map((h) => h.trim());
const listed = bases.every(
  (base) => base.startsWith("https://") && hosts.includes(base.slice("https://".length)),
);
const reading = pm.request.method === "GET";
if (!(["local", "test"].includes(stage) && here) && !(stage === "staging" && listed && reading)) {
  console.error("Not sent. Choose the local environment, or see the guide in postman/README.md.");
  pm.execution.skipRequest();
}
// A new key for every intention. A step that repeats a request takes the former one instead.
pm.variables.set("idempotency_key", pm.variables.replaceIn("{{$guid}}"));
pm.variables.set("elsewhere", "");
if (!pm.environment.get("run")) pm.environment.set("run", Date.now().toString(36));
`;
const renewing = `
// Access tokens live for five minutes. One that is about to end is renewed first.
Object.entries(pm.environment.toObject())
  .filter(([name, ends]) => name.startsWith("ends_") && ends && Number(ends) < Date.now() + 30000)
  .forEach(([name]) => {
    const person = name.slice("ends_".length);
    const token = pm.environment.get("refresh_" + person);
    pm.environment.set(name, "");
    if (!token) return;
    const form = {
      grant_type: "refresh_token",
      client_id: pm.environment.get("client_id"),
      refresh_token: token,
    };
    pm.sendRequest(
      {
        url: pm.environment.get("issuer") + "/protocol/openid-connect/token",
        method: "POST",
        header: { "Content-Type": "application/x-www-form-urlencoded" },
        body: {
          mode: "urlencoded",
          urlencoded: Object.entries(form).map(([key, value]) => ({ key, value })),
        },
      },
      (error, answer) => {
        if (error || answer.code !== 200) {
          console.error("The sign-in of " + person + " has ended. Run: pnpm postman:sign-in");
          return;
        }
        const fresh = answer.json();
        pm.environment.set("token_" + person, fresh.access_token);
        pm.environment.set("refresh_" + person, fresh.refresh_token);
        pm.environment.set(name, String(Date.now() + fresh.expires_in * 1000));
      },
    );
  });
`;
// Runs after every request, before the tests of the request itself.
const after = `
pm.environment.set("last_idempotency_key", pm.variables.get("idempotency_key"));
if (!pm.variables.get("elsewhere")) {
  pm.test("The answer says which request it belongs to", () => {
    pm.expect(pm.response.headers.get("X-Request-Id")).to.match(/^req_[0-7][0-9a-z]{25}$/);
    pm.expect(pm.response.headers.get("traceparent")).to.match(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
    pm.expect(pm.response.headers.get("Cache-Control")).to.equal("no-store");
  });
  if (pm.response.code >= 400)
    pm.test("The failure is a problem with a code", () => {
      const problem = pm.response.json();
      pm.expect(pm.response.headers.get("Content-Type")).to.match(/^application\\/problem\\+json/);
      pm.expect(problem.status).to.equal(pm.response.code);
      pm.expect(problem.correlation_id).to.equal(pm.response.headers.get("X-Request-Id"));
      const components = JSON.parse(pm.collectionVariables.get("components"));
      pm.response.to.have.jsonSchema({ $ref: "#/components/schemas/Problem", components });
    });
}
`;
const title = (schema) => (schema?.$ref ? " with a " + schema.$ref.split("/").at(-1) : "");
// What a request has to answer, exactly.
function success(op) {
  const { status, schema } = op.success;
  if (!schema) return `pm.test("Answers ${status}", () => pm.response.to.have.status(${status}));`;
  const [name] = Object.keys(schema);
  const inline = name === "$ref" ? `$ref: ${quoted(schema.$ref)}` : `...${JSON.stringify(schema)}`;
  return `pm.test("Answers ${status}${title(schema)}", () => {
  pm.response.to.have.status(${status});
  const components = JSON.parse(pm.collectionVariables.get("components"));
  pm.response.to.have.jsonSchema({ ${inline}, components });
});`;
}
function failure(op, { code, reason, pointer, acr }) {
  const { status } = codes[code] ?? {};
  if (!op.failures.some((f) => f.status === status && f.codes.includes(code)))
    throw Error(`${op.id} does not document ${code}`);
  return `pm.test("Is refused: ${[status, code, reason ?? pointer].filter(Boolean).join(" ")}", () => {
  pm.response.to.have.status(${status});
  const problem = pm.response.json();
  pm.expect(problem.code).to.equal(${quoted(code)});${
    reason ? `\n  pm.expect(problem.reason).to.equal(${quoted(reason)});` : ""
  }${
    pointer
      ? `\n  pm.expect(problem.errors.map((e) => e.pointer)).to.include(${quoted(pointer)});`
      : ""
  }${
    acr
      ? `\n  pm.expect(pm.response.headers.get("WWW-Authenticate")).to.include('acr_values="${acr}"');`
      : ""
  }
});`;
}
// "id" takes a member of the answer, "header:ETag" a header, "cookie:name" a cookie it sets, and
// "value:…" whatever the expression after it gives.
function saving(save) {
  return Object.entries(save).map(([name, from]) => {
    const [, kind, key] = /^(header|cookie|value):(.*)$/s.exec(from) ?? [];
    if (kind === "header")
      return `pm.environment.set(${quoted(name)}, pm.response.headers.get(${quoted(key)}));`;
    if (kind === "value") return `pm.environment.set(${quoted(name)}, ${key});`;
    if (kind)
      return `pm.environment.set(
  ${quoted(name)},
  pm.response.headers
    .filter((h) => h.key.toLowerCase() === "set-cookie" && h.value.startsWith(${quoted(key)}))
    .map((h) => h.value.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; "),
);`;
    return `pm.environment.set(${quoted(name)}, pm.response.json().${from});`;
  });
}
// "role": "org_owner" compares a member of the answer. A text starting with "=" is a condition.
function checks(check) {
  return Object.entries(check).map(([what, [path, expected]]) =>
    path.startsWith("=")
      ? `pm.test(${quoted(what)}, () => pm.expect(${path.slice(1)}).to.equal(true));`
      : `pm.test(${quoted(what)}, () => pm.expect(pm.response.json().${path}).to.eql(${JSON.stringify(expected)}));`,
  );
}

const token = (value) => ({
  type: "bearer",
  bearer: [{ key: "token", value, type: "string" }],
});
// What a request sends for whoever makes it. A browser session is a cookie, and with every change also
// the CSRF token and the address of the application that the browser shows.
const cookies = ({ session }, op, { cookie, csrf, origin = `{{${session.origin}}}` }) => [
  { key: "Cookie", value: cookie },
  ...(op.method !== "GET" && csrf ? [{ key: "X-CSRF-Token", value: csrf }] : []),
  ...(op.method !== "GET" && origin ? [{ key: "Origin", value: origin }] : []),
];
function request(
  op,
  { path = {}, query = {}, body, auth, headers = [], description, all = false },
) {
  const find = (place) => op.parameters.filter((p) => p.in === place);
  const segments = op.path
    .slice(1)
    .split("/")
    .map((s) => s.replace(/^\{(\w+)\}$/, ":$1"));
  const unknown = [
    ...Object.keys(path).filter((n) => !segments.includes(":" + n)),
    ...Object.keys(query).filter((n) => !find("query").some((p) => p.name === n)),
  ];
  if (unknown.length) throw Error(`${op.id} has no parameter ${unknown}`);
  const wanted = find("query")
    .filter((p) => all || p.name in query)
    .map((p) => ({
      key: p.name,
      value: String(query[p.name] ?? p.example ?? ""),
      ...(p.description && { description: p.description }),
      ...(!(p.name in query) && { disabled: true }),
    }));
  const sent = wanted.filter((q) => !q.disabled).map((q) => `${q.key}=${q.value}`);
  const variable = find("path").map((p) => ({
    key: p.name,
    value: path[p.name] ?? `{{${p.name}}}`,
  }));
  return {
    method: op.method,
    header: [
      {
        key: "X-Client-Request-Id",
        value: "{{$guid}}",
        description: "Your own name for this request. It appears next to the server's in the logs.",
      },
      ...find("header").map((p) =>
        p.name === "Idempotency-Key"
          ? {
              key: p.name,
              value: "{{idempotency_key}}",
              description:
                "New for every intention. Send the same one again only to repeat a request.",
            }
          : { key: p.name, value: "{{etag}}", description: p.description },
      ),
      ...(body === undefined
        ? []
        : [{ key: "Content-Type", value: op.body?.type ?? "application/json" }]),
      ...headers,
    ],
    url: {
      raw: [`{{${op.address}}}`, ...segments].join("/") + (sent.length ? "?" + sent.join("&") : ""),
      host: [`{{${op.address}}}`],
      path: segments,
      ...(wanted.length && { query: wanted }),
      ...(variable.length && { variable }),
    },
    ...(body !== undefined && {
      body:
        op.body?.type === "application/x-www-form-urlencoded"
          ? {
              mode: "urlencoded",
              urlencoded: Object.entries(body).map(([key, value]) => ({
                key,
                value,
                type: "text",
              })),
            }
          : { mode: "raw", raw: json(body), options: { raw: { language: "json" } } },
    }),
    ...(auth && { auth }),
    ...(description && { description }),
  };
}

// Failures that every operation can have. The guide explains them once.
const general = new Set([
  "request.malformed",
  "request.too_large",
  "request.unsupported_media_type",
  "rate_limit.exceeded",
  "internal.error",
  "dependency.unavailable",
]);
const cookie = ({ method }) =>
  `the session cookie of a browser${method === "GET" ? "" : " with `X-CSRF-Token` and `Origin`"}`;
const opens = {
  none: () => "none",
  token: () => "an access token of a service",
  "token or session": (op) => `an access token, or ${cookie(op)}`,
  session: cookie,
  ticket: () => "the ticket that `issueSupportTicket` gave",
};
function rights(op, matrix) {
  const lines = [`**Credentials:** ${opens[op.credentials](op)}.`];
  if (op.duty) return [...lines, ...duties(op.duty, matrix)];
  const rule = matrix?.actions[op.action];
  if (!rule) {
    if (op.action) throw Error("No rule for " + op.action);
    return lines;
  }
  lines.push(
    `**Permission:** \`${op.action}\`, held by ${rule.allow.map((r) => `\`${r}\``).join(", ")}.`,
  );
  const second = rule.allow.filter((r) => matrix.privileged_roles.includes(r));
  if (second.length)
    lines.push(`**Second factor:** needed for ${second.map((r) => `\`${r}\``).join(", ")}.`);
  if (rule.conditions.length)
    lines.push(`**Conditions:** ${rule.conditions.map((c) => `\`${c}\``).join(", ")}.`);
  return lines;
}
// For the staff: every action that the operation can be, and who has which part in it.
const parts = {
  change: "Can do it",
  execute: "Can do it at once",
  consent: "Can do it with the customer's agreement",
  propose: "Can ask for it",
  approve: "Can decide about a request of somebody else",
  read: "Can see it",
  own: "Only what concerns them",
};
const classes = {
  read: "changes nothing",
  routine: "takes effect at once",
  A: "class A: takes effect at once, and somebody else reviews it",
  B: "class B: takes somebody else's approval",
  C: "class C: takes somebody else's approval, without any exception",
  consent: "needs the customer's agreement",
  request: "as strict as the request it is about",
};
function duties(duty, matrix) {
  return Object.entries(duty).flatMap(([action, kind]) => {
    const { row, cells = matrix.rows.find((r) => r.row === row).cells } = matrix.actions[action];
    const who = Object.entries(parts).flatMap(([verb, what]) => {
      const roles = Object.keys(cells).filter((r) => cells[r].includes(verb));
      return roles.length ? [`${what}: ${roles.map((r) => `\`${r}\``).join(", ")}.`] : [];
    });
    return [`**Action:** \`${action}\`, ${classes[kind]}. ${who.join(" ")}`];
  });
}
function describe(op, matrix, note) {
  const { status, schema } = op.success;
  return [
    op.description,
    ...(note ? [note] : []),
    rights(op, matrix).join("  \n"),
    "| Answer | Meaning |\n| --- | --- |\n" +
      [
        `| ${status} | ${schema?.$ref ? "`" + schema.$ref.split("/").at(-1) + "`" : "Success"} |`,
        ...op.failures.map((f) => `| ${f.status} | ${f.codes.map((c) => `\`${c}\``).join(", ")} |`),
      ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
const example = (name, sent, status, type, body, headers = []) => ({
  name,
  originalRequest: { method: sent.method, header: [], url: sent.url.raw },
  status: STATUS_CODES[status],
  code: status,
  _postman_previewlanguage: "json",
  header: [...(type ? [{ key: "Content-Type", value: type }] : []), ...headers],
  cookie: [],
  body,
});
// What the answers look like, made from the contract. They are not recordings.
function examples(op, sent, c, override) {
  const { status, schema, headers } = op.success;
  const value = schema && { ...c.sample(schema), ...override };
  const wrong = schema && c.invalid(schema, value);
  if (wrong) throw Error(`Example of ${op.id}: ${wrong}`);
  const extra = [
    ...(headers.includes("ETag") ? [{ key: "ETag", value: '"1"' }] : []),
    ...(headers.includes("Location") && status < 300
      ? [{ key: "Location", value: sent.url.raw.replace(/^\{\{\w+\}\}/, "") + "/…" }]
      : []),
  ];
  return [
    example(
      "Success",
      sent,
      status,
      value && "application/json; charset=utf-8",
      value ? json(value) : null,
      extra,
    ),
    ...op.failures.flatMap((f) =>
      f.codes
        .filter((code) => !general.has(code))
        .map((code) =>
          example(
            code,
            sent,
            f.status,
            "application/problem+json; charset=utf-8",
            json({
              type: "about:blank",
              title: STATUS_CODES[f.status],
              status: f.status,
              code,
              retryable: codes[code].retryable,
              correlation_id: exampleId("req"),
              ...(code === "request.validation_failed" && {
                errors: [{ pointer: "/name", code: "minLength" }],
              }),
            }),
          ),
        ),
    ),
  ];
}

// Redirects are answers to look at, and a session cookie is sent only where a request names it.
const direct = {
  protocolProfileBehavior: { followRedirects: false, disableCookies: true },
};
// Every operation once. `folders` puts them in the order people look for them.
function reference(c, surface) {
  const { matrix, folders, bodies, queries = {}, answers = {}, notes = {}, session } = surface;
  const left = new Map(c.operations.map((op) => [op.id, op]));
  const take = (id) => {
    const op = left.get(id);
    if (!op) throw Error(`${id} is in no contract or in two folders`);
    left.delete(id);
    return op;
  };
  // Whoever the variables of the environment name. Requests without credentials say so.
  const caller = (op) => {
    if (op.credentials === "none") return { auth: { type: "noauth" } };
    if (op.credentials === "ticket") return { auth: token("{{ticket}}") };
    if (op.credentials !== "session") return {};
    return {
      headers: cookies(surface, op, { cookie: session.cookie + "={{session}}", csrf: "{{csrf}}" }),
    };
  };
  const folder = ([name, { about, operations, variants = [] }]) => {
    const single = (op) => {
      const body = op.body && (bodies[op.id] ?? c.sample(op.body.schema));
      const wrong = op.body && c.invalid(op.body.schema, body);
      if (wrong) throw Error(`Body of ${op.id}: ${wrong}`);
      const sent = request(op, {
        body,
        ...caller(op),
        query: queries[op.id] ?? {},
        path: surface.paths?.[op.id] ?? {},
        all: true,
      });
      return {
        name: op.summary,
        id: op.id,
        ...direct,
        event: [script("test", success(op))],
        request: { ...sent, description: describe(op, matrix, notes[op.id]) },
        response: examples(op, sent, c, answers[op.id]),
      };
    };
    return {
      name,
      ...(about && { description: about }),
      item: [
        ...operations.map((id) => single(take(id))),
        // The same operation for another purpose. These do not count as operations.
        ...variants.map(({ name: purpose, operation, query, path, body, note }) => {
          const op = c.operations.find((o) => o.id === operation);
          const wrong = body && c.invalid(op.body.schema, body);
          if (wrong) throw Error(`Body of ${purpose}: ${wrong}`);
          return {
            name: purpose,
            id: `${operation}-variant-${identity(name + purpose).slice(0, 8)}`,
            ...direct,
            event: [script("test", success(op))],
            request: request(op, {
              ...caller(op),
              query,
              path,
              body,
              description: `${note}\n\nThis is \`${operation}\` with other parameters.`,
            }),
            response: [],
          };
        }),
      ],
    };
  };
  const item = Object.entries(folders).map(folder);
  if (left.size) throw Error("In no folder: " + [...left.keys()].join(", "));
  return {
    name: "Reference",
    description: `Every operation of the API once, with its permission, parameters, answers and examples. Fill the IDs in your environment, or let \`${surface.signIn}\` fill in the example data. The examples are made from the contract. They are not recordings.`,
    item,
  };
}

function step(c, surface, number, s, i) {
  const id = `${number}.${i + 1}`;
  if (s.elsewhere) {
    const { method = "GET", url, form, headers = [], auth = { type: "noauth" } } = s.elsewhere;
    return {
      name: `${id} ${s.name}`,
      id: "step-" + id,
      ...direct,
      event: [
        script(
          "prerequest",
          [`pm.variables.set("elsewhere", "yes");`, ...(s.before ?? [])].join("\n"),
        ),
        script(
          "test",
          [
            `pm.test("Answers ${s.expect ?? 200}", () => pm.response.to.have.status(${s.expect ?? 200}));`,
            ...checks(s.check ?? {}),
            ...(s.after ?? []),
            ...saving(s.save ?? {}),
          ].join("\n"),
        ),
      ],
      request: {
        method,
        header: headers,
        url,
        ...(form && {
          body: {
            mode: "urlencoded",
            urlencoded: Object.entries(form).map(([key, value]) => ({ key, value, type: "text" })),
          },
        }),
        auth,
        description: `${s.note ?? ""}\n\nThis request does not go to the AgentForge API.`.trim(),
      },
      response: [],
    };
  }
  const op = c.operations.find((o) => o.id === s.op);
  if (!op) throw Error(`Step ${id}: the contract has no ${s.op}`);
  const refused = typeof s.expect === "object";
  if (op.body && s.body !== undefined && !refused) {
    // Bodies with values from an earlier step can only be checked when they are sent.
    const body = JSON.stringify(s.body).replaceAll("{{run}}", "abc123");
    const wrong = !body.includes("{{") && c.invalid(op.body.schema, JSON.parse(body));
    if (wrong) throw Error(`Step ${id}, ${s.op}: ${wrong}`);
  }
  const auth = s.as ? token(`{{token_${s.as}}}`) : s.bearer ? token(s.bearer) : { type: "noauth" };
  const { origin } = s;
  const cookie = s.session ? `${surface.session.cookie}={{session_${s.session}}}` : s.cookie;
  const csrf = s.session && s.csrf !== false && `{{csrf_${s.session}}}`;
  const headers = [
    ...(s.headers ?? []),
    ...(cookie ? cookies(surface, op, { cookie, csrf, origin }) : []),
  ];
  const path = Object.fromEntries(
    op.parameters
      .filter((p) => p.in === "path")
      .map((p) => [p.name, s.path?.[p.name] ?? `{{run_${p.name}}}`]),
  );
  const sent = request(op, {
    path,
    query: s.query,
    body: s.body,
    auth,
    headers,
    description: s.note,
  });
  // A parameter that no contract knows, to show that it is refused.
  for (const [key, value] of Object.entries(s.stray ?? {})) {
    sent.url.query = [...(sent.url.query ?? []), { key, value }];
    sent.url.raw += `${sent.url.raw.includes("?") ? "&" : "?"}${key}=${value}`;
  }
  // A header of the step takes the place of the usual one with the same name.
  const drop = new Set((s.without ?? []).map((h) => h.toLowerCase()));
  const last = new Map(sent.header.map((h) => [h.key.toLowerCase(), h]));
  sent.header = sent.header
    .filter((h) => !drop.has(h.key.toLowerCase()) && last.get(h.key.toLowerCase()) === h)
    .map((h) => (h.key === "If-Match" ? { ...h, value: s.match ?? "{{run_etag}}" } : h));
  const prepare = [
    ...(s.only
      ? [
          `if (pm.environment.get("evidence_store") !== ${quoted(s.only)}) {
  console.warn("Skipped: this needs evidence_store to be ${s.only}.");
  pm.execution.skipRequest();
}`,
        ]
      : []),
    ...(s.again
      ? [`pm.variables.set("idempotency_key", pm.environment.get("last_idempotency_key"));`]
      : []),
    ...(s.needs ?? []).map(
      (name) => `if (!pm.environment.get(${quoted(name)})) {
  console.warn(${quoted(`Skipped: ${name} is empty. ${s.unless ?? "Run the steps before this one."}`)});
  pm.execution.skipRequest();
}`,
    ),
    ...(s.before ?? []),
  ];
  return {
    name: `${id} ${s.name}`,
    id: "step-" + id,
    ...direct,
    event: [
      ...(prepare.length ? [script("prerequest", prepare.join("\n"))] : []),
      script(
        "test",
        [
          refused ? failure(op, s.expect) : success(op),
          ...checks(s.check ?? {}),
          ...(s.after ?? []),
          ...saving(s.save ?? {}),
        ].join("\n"),
      ),
    ],
    request: sent,
    response: [],
  };
}
const workflow = (c, surface) => (w, index) => ({
  name: `${index + 1}. ${w.name}`,
  description: [
    w.about,
    w.who && `**Who:** ${w.who}`,
    w.needs && `**Needs:** ${w.needs}`,
    w.leaves && `**Leaves behind:** ${w.leaves}`,
    w.manual && `**In Postman by hand:** ${w.manual}`,
  ]
    .filter(Boolean)
    .join("\n\n"),
  item: w.steps.map((s, i) =>
    step(c, surface, index + 1, { ...(w.only && { only: w.only }), ...s }, i),
  ),
});

// One request that a data file fills in, once per row. Every row has to be refused for its member.
function byRow(c, { name, about, op: operation, as, body }) {
  const op = c.operations.find((o) => o.id === operation);
  return {
    name,
    description: about,
    item: [
      {
        name: "Refused: {{case}}",
        id: "rows-" + operation,
        ...direct,
        event: [
          script(
            "test",
            `pm.test("Is refused for " + pm.iterationData.get("case"), () => {
  pm.response.to.have.status(422);
  const problem = pm.response.json();
  pm.expect(problem.code).to.equal("request.validation_failed");
  pm.expect(problem.errors.map((e) => e.pointer)).to.include(pm.iterationData.get("pointer"));
});`,
          ),
        ],
        request: request(op, { body, auth: token(`{{token_${as}}}`) }),
        response: [],
      },
    ],
  };
}

export function collection(c, surface) {
  const { name, about, auth, workflows, checksByRow } = surface;
  const addresses = [...new Set(c.operations.map((o) => o.address))];
  // Only an access token can be renewed by a script.
  const prepare = before(addresses) + (auth.type === "oauth2" ? renewing.trimStart() : "");
  return {
    info: { _postman_id: identity(name), name, description: about, schema: format },
    auth,
    event: [script("prerequest", prepare), script("test", after)],
    // The schemas of the contract, for the tests that compare an answer with them.
    variable: [
      { key: "components", value: JSON.stringify({ schemas: c.schemas }), type: "string" },
    ],
    item: [
      reference(c, surface),
      {
        name: "Workflows",
        description: surface.order,
        item: workflows.map(workflow(c, surface)),
      },
      ...(checksByRow ? [byRow(c, checksByRow)] : []),
    ],
  };
}
