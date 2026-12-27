// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_ORIGIN_VARIABLE,
  ApiOriginError,
  apiRewrites,
  parseApiOrigin,
  SUPPORT_ORIGIN_VARIABLE,
} from "../../config/api-forwarding";

const parse = (value: string | undefined) => parseApiOrigin(ADMIN_ORIGIN_VARIABLE, value);
const BOTH = {
  [ADMIN_ORIGIN_VARIABLE]: "http://127.0.0.1:3002",
  [SUPPORT_ORIGIN_VARIABLE]: "http://127.0.0.1:3001",
};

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
    expect(() => parse("https://user:hidden@admin.internal.test")).toThrow(ADMIN_ORIGIN_VARIABLE);
    try {
      parse("https://user:hidden@admin.internal.test");
    } catch (error) {
      expect(String(error)).not.toContain("hidden");
    }
  });
});

describe("apiRewrites", () => {
  it("forwards the two prefixes, unchanged, and nothing else", () => {
    expect(apiRewrites(BOTH, { required: true })).toEqual([
      { source: "/admin/v1/:path*", destination: "http://127.0.0.1:3002/admin/v1/:path*" },
      { source: "/support/v1/:path*", destination: "http://127.0.0.1:3001/support/v1/:path*" },
    ]);
  });

  it("stops a production build that lacks either origin, and lets everything else run", () => {
    for (const variable of Object.keys(BOTH)) {
      const env = { ...BOTH, [variable]: undefined };
      expect(() => apiRewrites(env, { required: true }), variable).toThrow(variable);
      expect(apiRewrites(env, { required: false })).toHaveLength(1);
    }
  });
});

describe("next.config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function rewrites(preview: boolean, phase: string) {
    vi.resetModules();
    vi.stubEnv("AF_ADMIN_FIXTURE_PREVIEW", preview ? "1" : "");
    for (const [name, value] of Object.entries(BOTH)) vi.stubEnv(name, value);
    const { default: config } = await import("../../next.config");
    return config(phase).rewrites!();
  }

  it("forwards nothing in the fixture preview, even when both origins are set", async () => {
    expect(await rewrites(true, "phase-production-build")).toEqual([]);
  });

  it("forwards both prefixes in the integrated build", async () => {
    expect(await rewrites(false, "phase-production-build")).toHaveLength(2);
  });
});
