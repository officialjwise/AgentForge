import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * What really leaves this application's server (config/api-proxy.ts). A small local listener stands
 * in for the API at the address this build passes `/api` on to, and writes down each address that
 * arrives. The paths go over a plain socket, because a browser and Playwright's `request` tidy a path
 * before they send it. One worker: the tests share the listener.
 */
test.describe.configure({ mode: "serial" });

const PREFIX = "/api";
const arrived: string[] = [];
let listener: Server | undefined;

/** Every rewrite of this build, as built. */
function rules(): { source: string; destination: string }[] {
  const file = fileURLToPath(new URL("../.next-integrated/routes-manifest.json", import.meta.url));
  const { rewrites } = JSON.parse(readFileSync(file, "utf8")) as {
    rewrites: Record<string, { source: string; destination: string }[]>;
  };
  return Object.values(rewrites).flat();
}

test.beforeAll(async () => {
  const [rule] = rules();
  const { hostname, port } = new URL(rule!.destination.replace(/:path.*$/, ""));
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
  listener = server;
});

test.afterAll(async () => {
  listener?.closeAllConnections();
  await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()));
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

test("an ordinary address arrives unchanged, and only /api is passed on", async ({ baseURL }) => {
  const path = `${PREFIX}/v1/orgs/org_01/settings/a_b.c_d?x=1&y=%2F..`;
  expect(await raw(baseURL!, path)).toBe(200);
  expect(arrived).toEqual([path]);
  expect(rules().map((r) => r.destination.replace(/^http:\/\/[^/]+/, ""))).toEqual([
    `${PREFIX}/:path*`,
  ]);
});

test("no written path leaves the prefix", async ({ baseURL }) => {
  // Outside the prefix, and not the address of a page of this app, which would rightly answer 200.
  const paths = [
    `${PREFIX}/../other/v1/me`,
    `${PREFIX}/%2e%2e/other/v1/me`,
    `${PREFIX}/..%2fother/v1/me`,
    `${PREFIX}/%2e%2e%2fother/v1/me`,
    `${PREFIX}/%252e%252e%252fother/v1/me`,
    `${PREFIX}/x/..%2f..%2fother/v1/me`,
    `${PREFIX}/v1/..%2f..%2f..%2fother/v1/me`,
    `${PREFIX}/..%5cother/v1/me`,
    `${PREFIX}\\..\\other\\v1\\me`,
    `${PREFIX}/..\\other\\v1\\me`,
    `${PREFIX}/..;/other/v1/me`,
    `/${PREFIX}/x`,
    `/${PREFIX}/../other/v1/me`,
    `http://127.0.0.1${PREFIX}/../other/v1/me`,
  ];
  for (const path of paths) {
    const status = await raw(baseURL!, path);
    expect(arrived, `${path} reached the API`).toEqual([]);
    // The server answered itself: a page that does not exist, a redirect or a refusal.
    expect(status, path).toBeGreaterThanOrEqual(300);
    expect(status, path).toBeLessThan(500);
  }
  // Written in another way, but still the prefix: it may arrive, and only as the prefix.
  for (const path of [`${PREFIX.toUpperCase()}/x`, `${PREFIX}/./x`, `/a/..${PREFIX}/x`]) {
    await raw(baseURL!, path);
    for (const url of arrived)
      expect(resolved(url).startsWith(`${PREFIX}/`), `${path} arrived as ${url}`).toBe(true);
  }
});
