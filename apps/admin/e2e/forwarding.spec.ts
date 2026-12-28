import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * What really leaves the console's server (config/api-forwarding.ts). Two small local listeners stand
 * in for the two APIs and write down every address that arrives. The paths go over a plain socket,
 * because a browser and Playwright's `request` tidy a path before they send it.
 */
const PREFIXES = ["/admin/v1", "/support/v1"] as const;
type Prefix = (typeof PREFIXES)[number];

const arrived: { prefix: Prefix; url: string }[] = [];
const listeners: Server[] = [];

/** The port this build forwards a prefix to, as built. */
function portOf(prefix: Prefix): number {
  const file = fileURLToPath(new URL("../.next-integrated/routes-manifest.json", import.meta.url));
  const { rewrites } = JSON.parse(readFileSync(file, "utf8")) as {
    rewrites: { afterFiles: { destination: string }[] };
  };
  const to = rewrites.afterFiles.map((r) => new URL(r.destination.replace(/:path.*$/, "")));
  const url = to.find((u) => u.pathname === `${prefix}/`);
  expect(url?.hostname, "Build with the origins of README.md, Checks.").toBe("127.0.0.1");
  expect(Number(url?.port), "Build with the origins of README.md, Checks.").toBeGreaterThan(1023);
  return Number(url!.port);
}

test.beforeAll(async () => {
  for (const prefix of PREFIXES) {
    const server = createServer((request, response) => {
      arrived.push({ prefix, url: request.url ?? "" });
      response.end("{}");
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(portOf(prefix), "127.0.0.1", resolve);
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

test("an ordinary address arrives unchanged at its own API", async ({ baseURL }) => {
  for (const [prefix, path] of [
    ["/admin/v1", "/admin/v1/configuration/a_b.c_d/rollback?x=1"],
    ["/support/v1", "/support/v1/projects/prj_01"],
  ] as const) {
    arrived.length = 0;
    expect(await raw(baseURL!, path), path).toBe(200);
    expect(arrived, path).toEqual([{ prefix, url: path }]);
  }
});

for (const prefix of PREFIXES)
  test(`${prefix}: no written path leaves the prefix`, async ({ baseURL }) => {
    const paths = [
      `${prefix}/../../api/v1/tenants`,
      `${prefix}/../api/v1/tenants`,
      `${prefix}/%2e%2e/%2e%2e/api/v1/tenants`,
      `${prefix}/%2e%2e/api/v1/tenants`,
      `${prefix}/..%2f..%2fapi/v1/tenants`,
      `${prefix}/..%2fapi/v1/tenants`,
      `${prefix}/%2e%2e%2f%2e%2e%2fapi/v1/tenants`,
      `${prefix}/%2e%2e%2fapi/v1/tenants`,
      `${prefix}/%252e%252e%252fapi/v1/tenants`,
      `${prefix}/x/..%2f..%2f..%2fapi/v1/tenants`,
      `${prefix}/..%5c..%5capi`,
      `${prefix}\\..\\api`,
      `${prefix}/..\\..\\api`,
      `${prefix}/..;/..;/api/v1/tenants`,
      `/${prefix}/x`,
      `/${prefix}/../../api/v1/tenants`,
      `http://127.0.0.1${prefix}/../../api/v1/tenants`,
    ];
    for (const path of paths) {
      const status = await raw(baseURL!, path);
      // The server answered itself: a page that does not exist, a redirect or a refusal.
      expect(status, path).toBeGreaterThanOrEqual(300);
      expect(status, path).toBeLessThan(500);
      expect(arrived, path).toEqual([]);
    }
    // Written in another way, but still the prefix: it may arrive, and only as the prefix.
    for (const path of [`${prefix.toUpperCase()}/x`, `${prefix}/./x`, `/a/..${prefix}/x`]) {
      await raw(baseURL!, path);
      for (const { prefix: at, url } of arrived)
        expect(resolved(url).startsWith(`${at}/`), `${path} arrived as ${url}`).toBe(true);
    }
  });
