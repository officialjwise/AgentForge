import type { FastifyRequest } from "fastify";
// Every cookie uses the __Host- prefix: Secure, no Domain, Path=/. Browsers accept it on localhost.
export function cookie(name: string, value: string, seconds?: number) {
  if (!/^[A-Za-z0-9_.-]+$/.test(value)) throw Error("Cookie value");
  return (
    `__Host-${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax` +
    (seconds === undefined ? "" : "; Max-Age=" + Math.max(0, Math.floor(seconds)))
  );
}
export const expired = (name: string) =>
  `__Host-${name}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
export function cookies(req: Pick<FastifyRequest, "headers">) {
  const out = new Map<string, string>();
  const header = req.headers.cookie;
  if (!header || header.length > 16384) return out;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    // A repeated name is ambiguous, so neither value is used.
    if (at > 0 && name.startsWith("__Host-"))
      out.set(name.slice(7), out.has(name.slice(7)) ? "" : part.slice(at + 1).trim());
  }
  return out;
}
