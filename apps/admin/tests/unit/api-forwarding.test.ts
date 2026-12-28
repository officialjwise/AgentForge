// @vitest-environment node
import { readFileSync } from "node:fs";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_ORIGIN_VARIABLE,
  ApiOriginError,
  apiRewrites,
  parseApiOrigin as parse,
} from "../../config/api-forwarding";

const ENV = { [API_ORIGIN_VARIABLE]: "http://127.0.0.1:3002" };

describe("parseApiOrigin", () => {
  it("means nothing is forwarded when the variable is unset or blank", () => {
    for (const value of [undefined, "", "   "]) expect(parse(value)).toBeNull();
  });

  it("accepts a loopback origin over http and any host over https", () => {
    expect(parse("http://127.0.0.1:3002/")).toBe("http://127.0.0.1:3002");
    expect(parse(" HTTP://LOCALHOST:3002 ")).toBe("http://localhost:3002");
    expect(parse("http://[::1]:3002")).toBe("http://[::1]:3002");
    expect(parse("https://admin.internal.test:8443")).toBe("https://admin.internal.test:8443");
  });

  it("refuses everything that is not a plain origin", () => {
    for (const value of [
      "localhost:3002",
      "/admin/v1",
      "file:///tmp/api",
      "javascript:alert(1)",
      "http://admin.internal.test",
      "http://localhost.evil.test",
      "https://user:pass@admin.internal.test",
      "http://127.0.0.1:3002/admin",
      "http://127.0.0.1:3002/?",
      "http://127.0.0.1:3002#x",
    ])
      expect(() => parse(value), value).toThrow(ApiOriginError);
  });

  it("names the variable in its error, never the value", () => {
    expect(() => parse("https://user:hidden@admin.internal.test")).toThrow(API_ORIGIN_VARIABLE);
    try {
      parse("https://user:hidden@admin.internal.test");
    } catch (error) {
      expect(String(error)).not.toContain("hidden");
    }
  });
});

describe("apiRewrites", () => {
  const rules = apiRewrites(ENV, { required: true });
  /** As Next.js matches a rewrite. */
  const forwarded = (path: string) =>
    rules.some(({ source }) => getPathMatch(source, { strict: true })(path));

  it("forwards the administration API and no other address", () => {
    expect(rules.map((r) => r.destination)).toEqual(["http://127.0.0.1:3002/admin/v1/:path*"]);
    for (const path of ["/api/v1/me", "/admin/v2/me", "/admin", "/admin/v1x", "/support/v1/access"])
      expect(forwarded(path), path).toBe(false);
  });

  it("forwards only plain path segments", () => {
    for (const tail of [
      "../api",
      "%2e%2e/api",
      "..%2fapi",
      "%2e%2e%2fapi",
      "..%5capi",
      "..\\api",
      "..;/api",
      "a/./b",
      "a/..",
      "a%00",
      "a//b",
      ".",
    ])
      expect(forwarded(`/admin/v1/${tail}`), tail).toBe(false);
  });

  it("forwards every address of the administration contract", () => {
    const id = "01a2b3c4d5e6f7g8h9j0kmnpqr";
    const file = new URL(
      "../../../../packages/contracts/openapi/administration.v1.json",
      import.meta.url,
    );
    const { paths } = JSON.parse(readFileSync(file, "utf8")) as { paths: object };
    const staff = Object.keys(paths).filter((p) => p.startsWith("/admin/v1/"));
    expect(staff.length).toBeGreaterThan(40);
    for (const path of staff) {
      const real = path.replace("{setting_key}", "a_b.c_d").replace(/\{\w+\}/g, `sup_${id}`);
      expect(forwarded(real), real).toBe(true);
    }
  });

  it("stops a production build that lacks the origin, and lets everything else run", () => {
    expect(() => apiRewrites({}, { required: true })).toThrow(API_ORIGIN_VARIABLE);
    expect(apiRewrites({}, { required: false })).toEqual([]);
  });
});

describe("next.config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function rewrites(preview: boolean, origin: string) {
    vi.resetModules();
    vi.stubEnv("AF_ADMIN_FIXTURE_PREVIEW", preview ? "1" : "");
    vi.stubEnv(API_ORIGIN_VARIABLE, origin);
    const { default: config } = await import("../../next.config");
    return config("phase-production-build").rewrites!();
  }

  it("forwards nothing in the fixture preview, even when the origin is set", async () => {
    expect(await rewrites(true, "http://127.0.0.1:3002")).toEqual([]);
  });

  it("forwards one prefix in the integrated build, which stops without the origin", async () => {
    expect(await rewrites(false, "http://127.0.0.1:3002")).toHaveLength(1);
    await expect(rewrites(false, "")).rejects.toThrow(API_ORIGIN_VARIABLE);
  });
});
