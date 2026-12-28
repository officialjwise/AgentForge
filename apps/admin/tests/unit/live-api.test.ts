import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAdminClient, send, setCsrfToken } from "@/api/client";
import { toProblem } from "@/api/problem";
import { CONSOLE_ROLE, heldRoles } from "@/api/roles";
import { resetSession, signOut } from "@/api/session";
import { returnPath, signInError, signInHref } from "@/lib/sign-in";
import { json, problem, SESSION, staffMe } from "./live-answers";

const BASE = "http://127.0.0.1:3302";

function api(...answers: (Response | Error)[]) {
  const seen: Request[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    seen.push(input as Request);
    const next = answers.shift();
    if (!next) throw new Error("No answer was prepared for this request.");
    if (next instanceof Error) throw next;
    return next;
  });
  return {
    seen,
    client: createAdminClient({ baseUrl: BASE, fetch: fetch as typeof globalThis.fetch }),
  };
}

beforeEach(() => {
  resetSession();
});

describe("the staff client", () => {
  it("sends the CSRF token with a change and never with a read", async () => {
    setCsrfToken("token-1");
    const { seen, client } = api(json(SESSION), json({ end_session_url: null }));
    await send(() => client.GET("/admin/v1/auth/session"));
    await send(() => client.POST("/admin/v1/sessions/current/revoke"));
    expect(seen.map((r) => r.headers.get("X-CSRF-Token"))).toEqual([null, "token-1"]);
    expect(seen.map((r) => r.url)).toEqual([
      `${BASE}/admin/v1/auth/session`,
      `${BASE}/admin/v1/sessions/current/revoke`,
    ]);
  });

  it("gives a failed connection as a problem without a code, and does not repeat it", async () => {
    const { seen, client } = api(new TypeError("offline"));
    const result = await send(() => client.GET("/admin/v1/me"));
    expect(result).toEqual({
      ok: false,
      problem: { status: 0, code: "", retryable: true, reference: "" },
    });
    expect(seen).toHaveLength(1);
  });
});

describe("toProblem", () => {
  it("keeps the code, the reason and the reference of a problem document", async () => {
    const response = problem(403, "policy.separation_of_duties", { reason: "own_action" });
    expect(toProblem(await response.json(), response)).toEqual({
      status: 403,
      code: "policy.separation_of_duties",
      reason: "own_action",
      retryable: false,
      reference: "ref-403",
    });
  });

  it("keeps nothing of a body that is not one", () => {
    const response = new Response("Internal Server Error", {
      status: 500,
      headers: { "X-Request-Id": "req-1", "Retry-After": "30" },
    });
    expect(toProblem("Internal Server Error", response)).toEqual({
      status: 500,
      code: "",
      retryable: true,
      reference: "req-1",
      retryAfter: 30,
    });
    // A code for another status is not this answer's code.
    expect(toProblem({ code: "auth.forbidden", status: 403 }, response).code).toBe("");
  });
});

describe("roles", () => {
  it("uses the console identifiers of the contract's matrix", () => {
    const matrix = JSON.parse(
      readFileSync(
        join(resolve(process.cwd()), "../../packages/contracts/authz/platform-matrix.v1.json"),
        "utf8",
      ),
    ) as { roles: Record<string, { console_id: string }> };
    expect(CONSOLE_ROLE).toEqual(
      Object.fromEntries(Object.entries(matrix.roles).map(([id, r]) => [id, r.console_id])),
    );
  });

  it("leaves out a role this console does not know", () => {
    const me = staffMe("platform_auditor", "a_later_role");
    expect(heldRoles(me)).toEqual(["platform_auditor"]);
    expect(heldRoles(staffMe("constructor"))).toEqual([]);
  });
});

describe("signOut", () => {
  it("leads to the identity provider's page when there is one, and to the signed-out page if not", async () => {
    for (const end of ["https://sign-in.example/end?x=1", "http://127.0.0.1:8080/end"])
      expect(await signOut(api(json({ end_session_url: end })).client)).toEqual({ next: end });
    expect(await signOut(api(json({ end_session_url: null })).client)).toEqual({
      next: "/auth/signed-out",
    });
  });

  it("never opens an address that is not a safe web page", async () => {
    for (const address of [
      "javascript:alert(1)",
      "data:text/html,x",
      "http://sign-in.example/end",
      "http://localhost.evil.test/end",
      "not an address",
    ])
      expect(await signOut(api(json({ end_session_url: address })).client)).toEqual({
        next: "/auth/signed-out",
      });
  });

  it("treats 401 as already signed out", async () => {
    const { client } = api(problem(401, "auth.session_revoked"));
    expect(await signOut(client)).toEqual({ next: "/auth/signed-out" });
  });

  it("reads a new token once after auth.csrf_invalid, then sends the sign-out again", async () => {
    setCsrfToken("old");
    const { seen, client } = api(
      problem(403, "auth.csrf_invalid"),
      json({ ...SESSION, csrf_token: "new" }),
      json({ end_session_url: null }),
    );
    expect(await signOut(client)).toEqual({ next: "/auth/signed-out" });
    expect(seen.map((r) => r.headers.get("X-CSRF-Token"))).toEqual(["old", null, "new"]);
  });

  it("says so when nothing confirmed the end, and sends nothing more", async () => {
    const { seen, client } = api(new Response("Internal Server Error", { status: 500 }));
    const result = await signOut(client);
    expect("problem" in result && result.problem.status).toBe(500);
    expect(seen).toHaveLength(1);
  });
});

describe("the way back after signing in", () => {
  it("keeps a page of this console", () => {
    expect(returnPath("/approvals/apr_1?view=mine")).toBe("/approvals/apr_1?view=mine");
    expect(returnPath("/support")).toBe("/support");
    expect(signInHref("/staff")).toBe("/admin/v1/auth/login?return=%2Fstaff");
  });

  it("refuses every other address", () => {
    for (const value of [
      undefined,
      "",
      "https://evil.test",
      "//evil.test",
      "/\\evil.test",
      "/\t/evil.test",
      "/a/..//evil.test",
      "/a/%2e%2e//evil.test",
      "approvals",
      "/auth/sign-in",
      "/x/../auth/signed-out",
      "/admin/v1/auth/login",
      "/Admin/V1/me",
      "/support/v1/tickets",
      "/AUTH/sign-in",
      "/api",
      "/API/v1/me",
      "/staff?x=\\",
      `/staff?x=${" ".repeat(400)}y`,
      `/${"a".repeat(1024)}`,
    ])
      expect(returnPath(value), String(value)).toBe("/");
  });

  it("knows the API's failures and calls any other one a failed sign-in", () => {
    expect(signInError("account_disabled")).toBe("account_disabled");
    expect(signInError("something_new")).toBe("failed");
    expect(signInError(undefined)).toBeNull();
  });
});
