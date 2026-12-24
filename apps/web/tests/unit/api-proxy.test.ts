import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiOriginError, apiProxyRewrites, parseApiOrigin } from "../../config/api-proxy";

describe("parseApiOrigin", () => {
  it("means no proxy when the variable is unset or blank", () => {
    expect(parseApiOrigin(undefined)).toBeNull();
    expect(parseApiOrigin("")).toBeNull();
    expect(parseApiOrigin("   ")).toBeNull();
  });

  it("accepts a loopback origin over http, with or without a trailing slash", () => {
    expect(parseApiOrigin("http://localhost:3001")).toBe("http://localhost:3001");
    expect(parseApiOrigin("http://localhost:3001/")).toBe("http://localhost:3001");
    expect(parseApiOrigin("http://127.0.0.1:3001")).toBe("http://127.0.0.1:3001");
    expect(parseApiOrigin("http://[::1]:3001")).toBe("http://[::1]:3001");
    expect(parseApiOrigin(" HTTP://LOCALHOST:3001 ")).toBe("http://localhost:3001");
  });

  it("accepts any host over https", () => {
    expect(parseApiOrigin("https://api.internal.test")).toBe("https://api.internal.test");
    expect(parseApiOrigin("https://api.internal.test:8443")).toBe("https://api.internal.test:8443");
  });

  it("refuses plain http to a host that is not loopback", () => {
    expect(() => parseApiOrigin("http://api.internal.test")).toThrow(ApiOriginError);
    expect(() => parseApiOrigin("http://10.0.0.5:3001")).toThrow(/only for localhost/);
    expect(() => parseApiOrigin("http://localhost.evil.test")).toThrow(ApiOriginError);
  });

  it("refuses anything that is not an http or https URL", () => {
    for (const value of ["localhost:3001", "/api", "api.internal.test", "not a url"]) {
      expect(() => parseApiOrigin(value), value).toThrow(ApiOriginError);
    }
    for (const value of [
      "ftp://localhost",
      "file:///tmp/api",
      "javascript:alert(1)",
      "ws://localhost:3001",
    ]) {
      expect(() => parseApiOrigin(value), value).toThrow(/only http and https/);
    }
  });

  it("refuses user information, a path, a query or a fragment instead of dropping them", () => {
    expect(() => parseApiOrigin("https://user:pass@api.internal.test")).toThrow(/user information/);
    expect(() => parseApiOrigin("https://user@api.internal.test")).toThrow(/user information/);
    for (const value of [
      "http://localhost:3001/api",
      "http://localhost:3001/v1/",
      "http://localhost:3001?x=1",
      "http://localhost:3001/?",
      "http://localhost:3001#top",
      "http://localhost:3001/#",
    ]) {
      expect(() => parseApiOrigin(value), value).toThrow(/only the origin/);
    }
  });

  it("names the variable in its error, and never the value", () => {
    try {
      parseApiOrigin("https://user:s3cret@api.internal.test");
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toMatch(/AF_WEB_API_ORIGIN/);
      expect(String(error)).not.toMatch(/s3cret/);
    }
  });
});

describe("apiProxyRewrites", () => {
  it("has no rule without an origin", () => {
    expect(apiProxyRewrites(null)).toEqual([]);
  });

  it("covers /api only and keeps the path", () => {
    expect(apiProxyRewrites("http://localhost:3001")).toEqual([
      { source: "/api/:path*", destination: "http://localhost:3001/api/:path*" },
    ]);
  });
});

/**
 * next.config.ts itself: the proxy exists only in a build without the fixture preview. Under Vitest
 * NODE_ENV is "test", which the config treats like development (not "production").
 */
describe("next.config.ts", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load(env: Record<string, string>) {
    for (const name of [
      "AF_WEB_FIXTURE_PREVIEW",
      "AF_WEB_INTEGRATED",
      "AF_WEB_API_ORIGIN",
      "VERCEL",
    ]) {
      vi.stubEnv(name, env[name] ?? "");
    }
    vi.resetModules();
    return (await import("../../next.config")).default;
  }

  it("the development preview ignores the API origin and has no proxy", async () => {
    const config = await load({ AF_WEB_API_ORIGIN: "http://localhost:3001" });
    expect(config.pageExtensions).toContain("preview.tsx");
    expect(config.env?.AF_WEB_FIXTURE_PREVIEW).toBe("1");
    expect(await config.rewrites?.()).toEqual([]);
  });

  it("the development preview ignores even an invalid origin", async () => {
    const config = await load({ AF_WEB_API_ORIGIN: "http://api.internal.test/api" });
    expect(await config.rewrites?.()).toEqual([]);
  });

  it("the integrated development server has no preview and proxies /api to the origin", async () => {
    const config = await load({
      AF_WEB_INTEGRATED: "1",
      AF_WEB_API_ORIGIN: "http://localhost:3001",
    });
    expect(config.pageExtensions).not.toContain("preview.tsx");
    expect(config.env?.AF_WEB_FIXTURE_PREVIEW).toBe("0");
    expect(await config.rewrites?.()).toEqual([
      { source: "/api/:path*", destination: "http://localhost:3001/api/:path*" },
    ]);
  });

  it("an integrated build without an origin has no proxy", async () => {
    const config = await load({ AF_WEB_INTEGRATED: "1" });
    expect(await config.rewrites?.()).toEqual([]);
  });

  it("an integrated build with an invalid origin fails", async () => {
    await expect(
      load({ AF_WEB_INTEGRATED: "1", AF_WEB_API_ORIGIN: "http://localhost:3001/api" }),
    ).rejects.toThrow(/AF_WEB_API_ORIGIN is not a usable API origin/);
  });

  it("an integrated production build without an origin fails instead of guessing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(load({ AF_WEB_INTEGRATED: "1" })).rejects.toThrow(/needs AF_WEB_API_ORIGIN/);
  });

  it("an integrated production build has the proxy and the live routes, not the preview's", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const config = await load({ AF_WEB_INTEGRATED: "1", AF_WEB_API_ORIGIN: "http://127.0.0.1:9" });
    expect(config.pageExtensions).toEqual(["live.tsx", "tsx", "ts"]);
    expect(await config.rewrites?.()).toEqual([
      { source: "/api/:path*", destination: "http://127.0.0.1:9/api/:path*" },
    ]);
  });

  it("a preview build compiles the preview's routes and never the live ones", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const config = await load({
      AF_WEB_FIXTURE_PREVIEW: "1",
      AF_WEB_API_ORIGIN: "http://localhost:3001",
    });
    expect(config.pageExtensions).toEqual(["preview.tsx", "tsx", "ts"]);
    expect(await config.rewrites?.()).toEqual([]);
  });

  it("refuses the fixture preview and the integrated flag together", async () => {
    await expect(load({ AF_WEB_FIXTURE_PREVIEW: "1", AF_WEB_INTEGRATED: "1" })).rejects.toThrow(
      /cannot both be set/,
    );
  });
});
