// On Linux a container cannot reach its host's loopback address, where the gateway listens. There, a
// forwarder waits at the one address that Keycloak can reach. Docker Desktop needs no such help.
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
export async function bridge(port: number) {
  if (process.platform !== "linux") return () => {};
  const address = execFileSync(
    "docker",
    ["network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}"],
    { encoding: "utf8" },
  ).trim();
  const open = new Set<Socket>();
  const server = createServer((from) => {
    const to = connect(port, "127.0.0.1");
    for (const socket of [from, to]) {
      open.add(socket);
      socket.on("close", () => open.delete(socket));
      socket.on("error", () => {
        from.destroy();
        to.destroy();
      });
    }
    from.pipe(to).pipe(from);
  }).listen(port, address);
  await once(server, "listening");
  // Keycloak keeps its connections for later. They would keep this process alive for a quarter of an
  // hour after the last test.
  return () => {
    server.close();
    for (const socket of open) socket.destroy();
  };
}
