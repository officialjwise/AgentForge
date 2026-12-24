/**
 * Serves a built gallery folder on the loopback interface only (development use).
 *
 *   node packages/notification-design/gallery/serve.ts <folder> [port, default 3301]
 *
 * Static files only: GET and HEAD, no directory listing, no path outside the folder.
 */
import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".css": "text/css; charset=utf-8",
};

/** The file a request path names inside `root`, or null when it is outside it or not a file. */
export function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]!);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const base = realpathSync(root);
  const wanted = resolve(base, "." + (decoded.endsWith("/") ? decoded + "index.html" : decoded));
  if (wanted !== base && !wanted.startsWith(base + sep)) return null;
  if (!existsSync(wanted)) return null;
  const real = realpathSync(wanted);
  if (!real.startsWith(base + sep) || !statSync(real).isFile()) return null;
  return TYPES[extname(real)] ? real : null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.argv[2];
  const port = Number(process.argv[3] ?? 3301);
  if (!root || !existsSync(join(root, "index.html")) || !Number.isInteger(port)) {
    console.error("Use: serve.ts <built gallery folder> [port]");
    process.exit(2);
  }
  createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const file = resolveInside(root, req.url ?? "/");
    if (!file) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file)]!,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  }).listen(port, "127.0.0.1", () =>
    console.log(`Gallery at http://127.0.0.1:${port}/ (Ctrl-C stops it)`),
  );
}
