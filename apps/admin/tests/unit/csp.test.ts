// @vitest-environment node
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { buildCsp, createNonce, NONCE_BYTES } from "@/lib/csp";
import { config, proxy } from "@/proxy";

/** The same pattern Next.js uses to read a nonce from a policy (get-script-nonce-from-header). */
const NEXT_NONCE_SOURCE = /^'nonce-([A-Za-z0-9+/_-]+={0,2})'$/;

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split(";").map((d) => {
      const [name, ...sources] = d.trim().split(/\s+/);
      return [name!, sources];
    }),
  );
}

/** Every directive other than script-src and connect-src, as it was before the nonce change. */
const UNCHANGED = {
  "default-src": ["'self'"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["'self'", "data:", "blob:"],
  "font-src": ["'self'"],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
  "manifest-src": ["'self'"],
  "worker-src": ["'self'", "blob:"],
};

function nonceOf(csp: string | null): string {
  const source = directives(csp ?? "")
    .get("script-src")
    ?.find((s) => NEXT_NONCE_SOURCE.test(s));
  expect(source, "script-src carries a nonce").toBeDefined();
  return source!.match(NEXT_NONCE_SOURCE)![1]!;
}

describe("nonce", () => {
  it("is 128 random bits in a form Next.js reads", () => {
    const nonce = createNonce();
    expect(Buffer.from(nonce, "base64")).toHaveLength(NONCE_BYTES);
    expect(`'nonce-${nonce}'`).toMatch(NEXT_NONCE_SOURCE);
  });

  it("is never repeated", () => {
    const seen = new Set(Array.from({ length: 2000 }, () => createNonce()));
    expect(seen.size).toBe(2000);
  });

  it("refuses a value that could inject a directive", () => {
    expect(() => buildCsp("abc'; script-src *", { development: false })).toThrow();
    expect(() => buildCsp("", { development: false })).toThrow();
  });
});

describe("policy", () => {
  it("allows scripts only by nonce in a shipping build", () => {
    const nonce = createNonce();
    const d = directives(buildCsp(nonce, { development: false }));
    expect(d.get("script-src")).toEqual(["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"]);
    expect(d.get("connect-src")).toEqual(["'self'"]);
    const all = [...d.values()].flat();
    expect(all).not.toContain("'unsafe-eval'");
    expect(all.filter((s) => s.startsWith("ws"))).toEqual([]);
  });

  it("adds only the development allowances in next dev", () => {
    const nonce = createNonce();
    const d = directives(buildCsp(nonce, { development: true }));
    expect(d.get("script-src")).toEqual([
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      "'unsafe-eval'",
    ]);
    expect(d.get("connect-src")).toEqual(["'self'", "ws:", "wss:"]);
  });

  it("keeps every other directive unchanged in both modes", () => {
    for (const development of [false, true]) {
      const d = directives(buildCsp(createNonce(), { development }));
      for (const [name, sources] of Object.entries(UNCHANGED))
        expect(d.get(name), name).toEqual(sources);
      expect([...d.keys()].sort()).toEqual(
        [...Object.keys(UNCHANGED), "script-src", "connect-src"].sort(),
      );
    }
  });
});

describe("proxy", () => {
  const request = () =>
    new NextRequest("http://127.0.0.1:3302/configuration", {
      headers: {
        // A client cannot choose its own nonce or policy.
        "content-security-policy": "script-src 'nonce-AAAAAAAAAAAAAAAAAAAAAA=='",
        "content-security-policy-report-only": "script-src *",
        "x-nonce": "AAAAAAAAAAAAAAAAAAAAAA==",
      },
    });

  it("sends the same fresh nonce to the renderer and the browser", () => {
    const response = proxy(request());
    const sent = response.headers.get("content-security-policy");
    const nonce = nonceOf(sent);
    expect(nonce).not.toBe("AAAAAAAAAAAAAAAAAAAAAA==");
    // NextResponse.next({ request }) forwards overridden request headers under this prefix.
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(sent);
    expect(
      response.headers.get("x-middleware-request-content-security-policy-report-only"),
    ).toBeNull();
    expect(directives(sent!).get("script-src")).not.toContain("'unsafe-inline'");
  });

  it("uses a different nonce for every request", () => {
    const nonces = new Set(
      Array.from({ length: 50 }, () =>
        nonceOf(proxy(request()).headers.get("content-security-policy")),
      ),
    );
    expect(nonces.size).toBe(50);
  });

  it("keeps nonce-bearing responses out of shared caches", () => {
    const cache = proxy(request()).headers.get("cache-control") ?? "";
    expect(cache).toContain("no-store");
    expect(cache).toContain("private");
    expect(cache).not.toMatch(/public|s-maxage/);
  });

  it("covers documents and prefetches, and skips only static chunks and images", () => {
    expect(config.matcher).toEqual(["/((?!_next/static|_next/image|favicon.ico).*)"]);
  });
});

describe("source", () => {
  const APP = resolve(process.cwd());

  it("sets the policy only in the proxy, never statically in next.config", () => {
    const nextConfig = readFileSync(join(APP, "next.config.ts"), "utf8");
    expect(nextConfig).not.toMatch(/Content-Security-Policy"|script-src|unsafe-inline/);
  });

  it("allows 'unsafe-inline' for styles only", () => {
    const policy = readFileSync(join(APP, "src/lib/csp.ts"), "utf8");
    const lines = policy
      .split("\n")
      .filter((l) => l.includes("'unsafe-inline'") && !l.trim().startsWith("*"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("style-src");
  });
});
