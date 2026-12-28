import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * What really leaves the console's server (config/api-forwarding.ts). A small local listener stands
 * in for every API this build forwards to and writes down each address that arrives. The paths go
 * over a plain socket, because a browser and Playwright's `request` tidy a path before they send it.
 */
const PREFIX = "/admin/v1";

const arrived: string[] = [];
const listeners: Server[] = [];

/** Every forwarding rule of this build, as built. */
function rules(): { source: string; destination: string }[] {
  const file = fileURLToPath(new URL("../.next-integrated/routes-manifest.json", import.meta.url));
  const { rewrites } = JSON.parse(readFileSync(file, "utf8")) as {
    rewrites: Record<string, { source: string; destination: string }[]>;
  };
  return Object.values(rewrites).flat();
}

test.beforeAll(async () => {
  const origins = new Set(
    rules().map((r) => new URL(r.destination.replace(/:path.*$/, "")).origin),
  );
  for (const origin of origins) {
    const { hostname, port } = new URL(origin);
    expect(hostname, "Build with the origin of README.md, Checks.").toBe("127.0.0.1");
    expect(Number(port), "Build with the origin of README.md, Checks.").toBeGreaterThan(1023);
    const server = createServer((request, response) => {
      arrived.push(request.url ?? "");
      response.end("{}");
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(Number(port), "127.0.0.1", resolve);
    });
    listeners.push(server);
  }
});

test.afterAll(async () => {
  for (const server of listeners) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test.beforeEach(() => {
  arrived.length = 0;
});

/** Sends the path exactly as written and gives the status of the answer. */
function raw(baseURL: string, path: string): Promise<number> {
  const { hostname, port, host } = new URL(baseURL);
  return new Promise((resolve, reject) => {
    let answer = "";
    const socket = connect(Number(port), hostname, () =>
      socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`),
    );
    socket.setTimeout(10_000, () => socket.destroy(new Error(`No answer: ${path}`)));
    socket.on("data", (chunk) => (answer += chunk.toString("latin1")));
    socket.on("error", reject);
    socket.on("close", () => resolve(Number(/^HTTP\/1\.1 (\d{3})/.exec(answer)?.[1] ?? 0)));
  });
}

/** The address as the most lenient API could read it: decoded twice, then with its dots resolved. */
function resolved(url: string): string {
  let path = url.split("?")[0]!;
  for (let i = 0; i < 2; i++)
    path = path.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
  return posix.normalize(path.replace(/\\/g, "/").replace(/;[^/]*/g, ""));
}

test("an ordinary address arrives unchanged", async ({ baseURL }) => {
  const path = `${PREFIX}/configuration/a_b.c_d/rollback?x=1`;
  expect(await raw(baseURL!, path)).toBe(200);
  expect(arrived).toEqual([path]);
});

test("the support addresses of the customer API lead nowhere", async ({ baseURL }) => {
  for (const path of ["/support/v1", "/support/v1/access", "/support/v1/projects/prj_01?x=1"])
    expect(await raw(baseURL!, path), path).toBe(404);
  for (const path of [
    "/SUPPORT/v1/access",
    "/support/v1/..%2fapi/v1/tenants",
    "/a/../support/v1/access",
    `${PREFIX}/../../support/v1/access`,
  ]) {
    const status = await raw(baseURL!, path);
    expect(status, path).toBeGreaterThanOrEqual(300);
    expect(status, path).toBeLessThan(500);
  }
  expect(arrived).toEqual([]);
  expect(rules().map((r) => r.destination.replace(/^http:\/\/[^/]+/, ""))).toEqual([
    `${PREFIX}/:path*`,
  ]);
});

test("no written path leaves the prefix", async ({ baseURL }) => {
  const paths = [
    `${PREFIX}/../../api/v1/tenants`,
    `${PREFIX}/../api/v1/tenants`,
    `${PREFIX}/%2e%2e/%2e%2e/api/v1/tenants`,
    `${PREFIX}/%2e%2e/api/v1/tenants`,
    `${PREFIX}/..%2f..%2fapi/v1/tenants`,
    `${PREFIX}/..%2fapi/v1/tenants`,
    `${PREFIX}/%2e%2e%2f%2e%2e%2fapi/v1/tenants`,
    `${PREFIX}/%2e%2e%2fapi/v1/tenants`,
    `${PREFIX}/%252e%252e%252fapi/v1/tenants`,
    `${PREFIX}/x/..%2f..%2f..%2fapi/v1/tenants`,
    `${PREFIX}/..%5c..%5capi`,
    `${PREFIX}\\..\\api`,
    `${PREFIX}/..\\..\\api`,
    `${PREFIX}/..;/..;/api/v1/tenants`,
    `/${PREFIX}/x`,
    `/${PREFIX}/../../api/v1/tenants`,
    `http://127.0.0.1${PREFIX}/../../api/v1/tenants`,
  ];
  for (const path of paths) {
    const status = await raw(baseURL!, path);
    // The server answered itself: a page that does not exist, a redirect or a refusal.
    expect(status, path).toBeGreaterThanOrEqual(300);
    expect(status, path).toBeLessThan(500);
    expect(arrived, path).toEqual([]);
  }
  // Written in another way, but still the prefix: it may arrive, and only as the prefix.
  for (const path of [`${PREFIX.toUpperCase()}/x`, `${PREFIX}/./x`, `/a/..${PREFIX}/x`]) {
    await raw(baseURL!, path);
    for (const url of arrived)
      expect(resolved(url).startsWith(`${PREFIX}/`), `${path} arrived as ${url}`).toBe(true);
  }
});
