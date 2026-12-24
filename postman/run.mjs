// Runs these collections without the Postman app: the scripts, the variables, the tests, one request
// after the other. It is not Postman. It has only the part of `pm` that the collections use, and a
// script that asks for anything else fails, so nothing passes here because it was ignored.
import { randomInt, randomUUID } from "node:crypto";
import { request as http } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import vm from "node:vm";
import { validator } from "./contract.mjs";
import { ours, place, requests } from "./coverage.mjs";

const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;
// Whatever the scripts decide, this program talks to this machine only.
export function send({ method, url, headers = [], body }) {
  if (!local.test(url)) throw Error("Not an address of this machine: " + url.split("?")[0]);
  const from = performance.now();
  return new Promise((resolve, reject) => {
    const named = {};
    for (const [name, value] of headers) named[name] = value;
    if (body !== undefined) named["Content-Length"] = Buffer.byteLength(body);
    const sent = http(url, { method, headers: named, agent: false, timeout: 20000 }, (answer) => {
      const parts = [];
      answer.on("data", (part) => parts.push(part));
      answer.on("error", reject);
      answer.on("end", () => {
        const { rawHeaders: raw } = answer;
        resolve({
          status: answer.statusCode,
          headers: raw.flatMap((key, i) => (i % 2 ? [] : [{ key, value: raw[i + 1] }])),
          text: Buffer.concat(parts).toString("utf8"),
          ms: Math.round(performance.now() - from),
        });
      });
    });
    sent.on("timeout", () => sent.destroy(Error("No answer within 20 seconds")));
    sent.on("error", reject);
    sent.end(body);
  });
}

// Stops the script and the request, like Postman.
class Skip extends Error {}
// An object whose unknown members are mistakes instead of undefined.
const only = (name, members) =>
  new Proxy(members, {
    get(target, key) {
      if (key in target || typeof key === "symbol") return target[key];
      throw Error(`This runner has no ${name}.${key}`);
    },
  });
const scope = (values) => ({
  get: (name) => values[name],
  has: (name) => name in values,
  set(name, value) {
    values[name] = value;
  },
  unset(name) {
    delete values[name];
  },
  toObject: () => ({ ...values }),
});
function same(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [Object.keys(a), Object.keys(b)];
  return x.length === y.length && x.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}
const shown = (value) => {
  const text = typeof value === "string" ? `"${value}"` : (JSON.stringify(value) ?? String(value));
  return text.length > 160 ? text.slice(0, 160) + "…" : text;
};
function expectation(value, negated = false) {
  const check = (holds, what) => {
    if (holds === negated)
      throw Error(`Expected ${shown(value)} ${negated ? "not " : ""}to ${what}`);
  };
  const members = {
    equal: (other) => check(value === other, "equal " + shown(other)),
    eql: (other) => check(same(value, other), "equal " + shown(other)),
    match: (pattern) => check(pattern.test(value ?? ""), "match " + pattern),
    include(part) {
      if (typeof value !== "string" && !Array.isArray(value))
        throw Error(`Expected a text or a list, not ${shown(value)}`);
      check(value.includes(part), "include " + shown(part));
    },
  };
  const chain = only("expect()", members);
  members.to = members.be = members.have = chain;
  Object.defineProperty(members, "not", { get: () => expectation(value, !negated) });
  return chain;
}
function response(answer, valid) {
  const find = (name) =>
    answer.headers.findLast(({ key }) => key.toLowerCase() === name.toLowerCase());
  const json = () => {
    try {
      return JSON.parse(answer.text);
    } catch {
      throw Error("The answer is not JSON");
    }
  };
  return only("response", {
    code: answer.status,
    responseTime: answer.ms,
    text: () => answer.text,
    json,
    headers: only("headers", {
      get: (name) => find(name)?.value,
      has: (name) => !!find(name),
      filter: (rule) => answer.headers.filter(rule),
    }),
    to: only("response.to", {
      have: only("response.to.have", {
        status(expected) {
          if (answer.status === expected) return;
          const { code, reason, errors } = answer.text.startsWith("{") ? json() : {};
          const why = [code, reason, errors && JSON.stringify(errors)].filter(Boolean).join(" ");
          throw Error(`Expected ${expected}, got ${answer.status}${why && ": " + why}`);
        },
        jsonSchema({ components, ...schema }) {
          const problem = valid(components, schema, json());
          if (problem) throw Error("The answer does not fit its schema: " + problem);
        },
      }),
    }),
  });
}

const dynamic = {
  $guid: () => randomUUID(),
  $randomUUID: () => randomUUID(),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(randomInt(1001)),
};
const encoded = (pairs) => new URLSearchParams(pairs).toString();

// Runs the chosen requests in order, once for each row of data. `environment` is changed by the
// scripts. `before` and `after` let a test do what a person would do in between.
export async function run(
  collection,
  { environment, data = [{}], choose = () => true, before, after },
) {
  const constants = Object.fromEntries(collection.variable.map((v) => [v.key, v.value]));
  const locals = {};
  let current = {};
  // The schemas come with every answer. They are read once.
  let schemas;
  const valid = (components, schema, value) =>
    (schemas ??= validator(components.schemas))(schema, value);
  const results = [];
  const chosen = [...requests(collection.item)].filter(choose);
  for (const row of data)
    for (const item of chosen) {
      await before?.(item, environment);
      const result = await one(item, row);
      results.push(result);
      try {
        await after?.(item, environment, result);
      } catch (e) {
        // The steps that need it will say so. All others still run.
        result.tests.push({ name: "What comes after it", passed: false, message: e.message });
      }
    }
  return results;

  function lookup(name) {
    if (Object.hasOwn(dynamic, name)) return dynamic[name]();
    return [locals, current, environment, constants].find((s) => name in s)?.[name];
  }
  async function one(item, row) {
    current = row;
    const { method, header, url, body, auth = collection.auth } = item.request;
    const result = { id: item.id, name: fill(item.name, true), folder: item.folder, tests: [] };
    if (ours(item))
      Object.assign(result, { place: place(item), address: url.host[0].slice(2, -2) });
    try {
      const pm = { request: only("request", { method }) };
      await scripts("prerequest", item, pm, result);
      if (result.tests.some((t) => !t.passed)) return result;
      const target = address(url);
      const headers = header.filter((h) => !h.disabled).map((h) => [h.key, fill(h.value)]);
      const text =
        body?.mode === "raw"
          ? fill(body.raw)
          : body && encoded(body.urlencoded.map((f) => [f.key, fill(f.value)]));
      if (body?.mode === "urlencoded" && !headers.some(([k]) => k === "Content-Type"))
        headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
      const answer = await send({
        method,
        url: target,
        headers: [["Accept", "*/*"], ...headers, ...authorization(auth)],
        body: text,
      });
      Object.assign(result, { status: answer.status, ms: answer.ms });
      if (answer.status >= 400 && answer.text.startsWith("{"))
        result.code = JSON.parse(answer.text).code;
      pm.response = response(answer, valid);
      await scripts("test", item, pm, result);
    } catch (e) {
      if (e instanceof Skip) result.skipped = result.said?.at(-1) ?? "by its script";
      else result.tests.push({ name: "Could be sent", passed: false, message: e.message });
    }
    delete result.said;
    return result;
  }
  // Unlike Postman, a request with an unknown variable is not sent with the braces in it.
  function fill(text, lenient = false) {
    return String(text).replace(/\{\{([^{}]+)\}\}/g, (whole, name) => {
      const value = lookup(name);
      if (value === undefined && !lenient) throw Error(`There is no value for ${name}`);
      return value ?? whole;
    });
  }
  function address(url) {
    if (typeof url === "string") return fill(url);
    const given = Object.fromEntries((url.variable ?? []).map((v) => [v.key, fill(v.value)]));
    const path = url.path.map((part) => {
      const value = part.startsWith(":") ? given[part.slice(1)] : fill(part);
      if (!value) throw Error(`${part} is empty`);
      return encodeURIComponent(value);
    });
    const query = (url.query ?? []).filter((q) => !q.disabled).map((q) => [q.key, fill(q.value)]);
    return (
      [fill(url.host.join(".")), ...path].join("/") + (query.length ? "?" + encoded(query) : "")
    );
  }
  function authorization(auth) {
    if (auth.type === "noauth") return [];
    const value = (name) => fill(auth[auth.type].find((a) => a.key === name).value);
    if (auth.type === "basic") {
      // An OAuth client writes both parts in form encoding first.
      const pair = [value("username"), value("password")].join(":");
      return [["Authorization", "Basic " + Buffer.from(pair).toString("base64")]];
    }
    const token = value(auth.type === "oauth2" ? "accessToken" : "token");
    if (!token) throw Error("The token is empty");
    return [["Authorization", "Bearer " + token]];
  }
  // The script of the collection first, then the one of the request.
  async function scripts(listen, item, { request, response: got }, result) {
    for (const { event = [] } of [collection, item])
      for (const { script } of event.filter((e) => e.listen === listen)) {
        const waiting = new Set();
        const failures = [];
        const wait = (promise) => {
          waiting.add(promise);
          void promise.finally(() => waiting.delete(promise));
        };
        const later = (fn, ms) => wait(delay(ms).then(() => attempt(fn)));
        const attempt = (fn) => {
          try {
            fn();
          } catch (e) {
            failures.push(e);
          }
        };
        const say = (...words) => (result.said ??= []).push(words.join(" "));
        const pm = only("pm", {
          environment: only("environment", scope(environment)),
          collectionVariables: only("collectionVariables", scope(constants)),
          iterationData: only("iterationData", scope(current)),
          variables: only("variables", {
            ...scope(locals),
            get: lookup,
            replaceIn: (text) => fill(text, true),
          }),
          request,
          ...(got && { response: got }),
          execution: only("execution", {
            skipRequest() {
              throw new Skip();
            },
          }),
          expect: (value) => expectation(value),
          test(name, fn) {
            try {
              fn();
              result.tests.push({ name, passed: true });
            } catch (e) {
              result.tests.push({ name, passed: false, message: e.message });
            }
          },
          sendRequest(what, done) {
            const {
              url,
              method = "GET",
              header = {},
              body,
            } = typeof what === "string" ? { url: what } : what;
            const form = body && encoded(body.urlencoded.map((f) => [f.key, f.value]));
            wait(
              Promise.resolve()
                .then(() => send({ method, url, headers: Object.entries(header), body: form }))
                .then(
                  (answer) => attempt(() => done(null, response(answer, valid))),
                  (error) => attempt(() => done(error)),
                ),
            );
          },
        });
        const console = only("console", { log: say, warn: say, error: say });
        attempt(() =>
          vm.runInNewContext(
            `(function () {${script.exec.join("\n")}\n})()`,
            { pm, console, setTimeout: later },
            { timeout: 5000 },
          ),
        );
        while (waiting.size && !failures.length) await Promise.race(waiting);
        for (const e of failures) throw e instanceof Skip ? e : Error("In a script: " + e.message);
      }
  }
}
