// How a test talks to one of the two HTTP processes. Every answer is held to its contract: a member
// or an error code that nobody documented is a failure, even where the gateway would remove it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import type { Inspect } from "../../src/api/http";
import { codesOf, type Operation } from "../../src/api/operation";
import { closed } from "../../src/api/schema";
export interface Ask {
  readonly body?: unknown;
  readonly key?: string | null;
  readonly revision?: number;
  readonly headers?: Record<string, string>;
}
export interface Answer {
  readonly status: number;
  readonly json: any;
  readonly code: string;
  readonly headers: Readonly<Record<string, unknown>>;
}
export type Asker = (method: string, url: string, a?: Ask) => Promise<Answer>;
export function asking(operations: readonly Operation[]) {
  const ajv = formats(new Ajv({ allErrors: true, strictTypes: false }));
  const validators = new Map<string, ReturnType<typeof ajv.compile>>();
  const inspect: Inspect = (op, body) => {
    let valid = validators.get(op.id);
    if (!valid) validators.set(op.id, (valid = ajv.compile(closed(op.response) as object)));
    if (!valid(JSON.parse(JSON.stringify(body))))
      throw Error("Undocumented answer of " + op.id + ": " + ajv.errorsText(valid.errors));
  };
  const routes = operations.map((op) => ({
    op,
    match: new RegExp("^" + op.path.replace(/\{\w+\}/g, "[^/]+") + "$"),
  }));
  const operationAt = (method: string, url: string) => {
    const path = url.split("?")[0]!;
    // A fixed segment wins over a parameter, as it does in the router.
    return routes
      .filter((r) => r.op.method === method && r.match.test(path))
      .sort((a, b) => a.op.path.split("{").length - b.op.path.split("{").length)[0]?.op;
  };
  // One request through the whole pipeline. Every failure must be one that the contract lists.
  const through =
    (app: NestFastifyApplication) =>
    async (
      token: string | undefined,
      method: string,
      url: string,
      a: Ask = {},
    ): Promise<Answer> => {
      const op = operationAt(method, url);
      const response = await app.inject({
        method: method as "GET",
        url,
        headers: {
          ...(token ? { authorization: "Bearer " + token } : {}),
          ...(op?.idempotent && a.key !== null ? { "idempotency-key": a.key ?? randomUUID() } : {}),
          ...(a.revision ? { "if-match": '"' + a.revision + '"' } : {}),
          ...a.headers,
        },
        ...(a.body === undefined ? {} : { payload: a.body as object }),
      });
      const { statusCode: status } = response;
      const json = response.body ? response.json() : undefined;
      if (status >= 400 && op)
        assert.ok(codesOf(op).includes(json.code), op.id + " does not document " + json.code);
      return { status, json, code: json?.code as string, headers: response.headers };
    };
  return { inspect, operationAt, through };
}
