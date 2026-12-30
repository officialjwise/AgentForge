// The gateway as a process of its own, with the provider of the test and no way to name callers.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { waitFor } from "./setup";
async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return String(port);
}
export const answers = (url: string) =>
  fetch(url).then(
    (r) => r.ok,
    () => false,
  );
export async function started(
  t: TestContext,
  issuer: { readonly url: string },
  settings: Readonly<Record<string, string>>,
) {
  const { TEST_AUTH: _, ...env } = process.env;
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port;
  const gateway = spawn(process.execPath, ["dist/main.js"], {
    env: { ...env, API_PORT: port, OIDC_ISSUER: issuer.url, ...settings },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const end = once(gateway, "exit");
  t.after(() => void (gateway.exitCode ?? gateway.signalCode ?? gateway.kill("SIGKILL")));
  await waitFor(() => answers(origin + "/readyz"), 10000);
  return { gateway, origin, end };
}
