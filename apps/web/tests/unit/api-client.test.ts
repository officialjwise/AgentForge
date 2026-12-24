import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { call, createApiClient, newIdempotencyKey, refreshCsrfToken } from "@/api/client";
import { clearCsrfToken, getCsrfToken, setCsrfToken } from "@/api/csrf";
import { retryAfterSeconds, toProblem } from "@/api/problem-response";
import { describeProblem } from "@/lib/problems";

const ORIGIN = "http://localhost:3200";

interface Seen {
  method: string;
  url: string;
  csrf: string | null;
  idempotencyKey: string | null;
  cache: RequestCache;
  credentials: RequestCredentials;
  redirect: RequestRedirect;
}

/** A fetch that records each request and answers from a queue of responses. */
function fakeFetch(answers: (() => Response)[]) {
  const seen: Seen[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    seen.push({
      method: request.method,
      url: request.url,
      csrf: request.headers.get("X-CSRF-Token"),
      idempotencyKey: request.headers.get("Idempotency-Key"),
      cache: request.cache,
      credentials: request.credentials,
      redirect: request.redirect,
    });
    const next = answers.shift();
    if (!next) throw new Error("no answer queued");
    return next();
  };
  return { fetch: fetch as typeof globalThis.fetch, seen };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      type: "about:blank",
      title: "Refused",
      status,
      code,
      retryable: false,
      correlation_id: "req_test",
      ...extra,
    }),
    { status, headers: { "Content-Type": "application/problem+json", "X-Request-Id": "req_test" } },
  );

const session = (csrf: string | null) =>
  json(200, {
    user: { id: "usr_1", name: null, display_name: null, email: null, email_verified: true },
    csrf_token: csrf,
    signed_in_at: null,
    second_factor_at: null,
    expires_at: null,
    idle_timeout_seconds: null,
  });

beforeEach(() => clearCsrfToken());
afterEach(() => clearCsrfToken());

describe("the CSRF token", () => {
  it("lives in memory only and is cleared by null or an empty value", () => {
    expect(getCsrfToken()).toBeNull();
    setCsrfToken("tok_a");
    expect(getCsrfToken()).toBe("tok_a");
    setCsrfToken("");
    expect(getCsrfToken()).toBeNull();
    setCsrfToken("tok_b");
    setCsrfToken(null);
    expect(getCsrfToken()).toBeNull();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("is read from the session, and cleared when nobody is signed in", async () => {
    const { fetch } = fakeFetch([
      () => session("tok_s"),
      () => problem(401, "auth.unauthenticated"),
    ]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    expect(await refreshCsrfToken(client)).toBe(true);
    expect(getCsrfToken()).toBe("tok_s");
    expect(await refreshCsrfToken(client)).toBe(false);
    expect(getCsrfToken()).toBeNull();
  });

  it("counts a session without a usable token as no token", async () => {
    const { fetch } = fakeFetch([() => session(""), () => session(null)]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    setCsrfToken("tok_old");
    expect(await refreshCsrfToken(client)).toBe(false);
    expect(getCsrfToken()).toBeNull();
    expect(await refreshCsrfToken(client)).toBe(false);
    expect(getCsrfToken()).toBeNull();
  });
});

describe("createApiClient", () => {
  it("sends the token with a change and never with a read", async () => {
    setCsrfToken("tok_1");
    const { fetch, seen } = fakeFetch([
      () => session("tok_1"),
      () => json(200, { end_session_url: null }),
    ]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    await client.GET("/api/v1/auth/session");
    await client.POST("/api/v1/sessions/current/revoke");
    expect(seen[0]).toMatchObject({ method: "GET", csrf: null });
    expect(seen[1]).toMatchObject({ method: "POST", csrf: "tok_1" });
  });

  it("stays on this origin under /api, caches nothing and follows no redirect", async () => {
    const { fetch, seen } = fakeFetch([() => session(null)]);
    await createApiClient({ baseUrl: ORIGIN, fetch }).GET("/api/v1/auth/session");
    expect(seen[0]).toMatchObject({
      url: `${ORIGIN}/api/v1/auth/session`,
      cache: "no-store",
      credentials: "same-origin",
      redirect: "manual",
    });
  });

  it("sends no token header at all before a session was read", async () => {
    const { fetch, seen } = fakeFetch([() => json(200, { end_session_url: null })]);
    await createApiClient({ baseUrl: ORIGIN, fetch }).POST("/api/v1/sessions/current/revoke");
    expect(seen[0]?.csrf).toBeNull();
  });
});

describe("call", () => {
  it("gives the data of a success", async () => {
    const { fetch } = fakeFetch([() => session("tok")]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    const result = await call(client, () => client.GET("/api/v1/auth/session"));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.csrf_token).toBe("tok");
  });

  it("on auth.csrf_invalid reads the session again and repeats once, with the same key", async () => {
    setCsrfToken("tok_old");
    const { fetch, seen } = fakeFetch([
      () => problem(403, "auth.csrf_invalid"),
      () => session("tok_new"),
      () => json(200, { end_session_url: null }),
    ]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    const key = newIdempotencyKey();
    const result = await call(client, () =>
      client.POST("/api/v1/sessions/current/revoke", { headers: { "Idempotency-Key": key } }),
    );
    expect(result.ok).toBe(true);
    expect(seen.map((s) => [s.method, s.csrf])).toEqual([
      ["POST", "tok_old"],
      ["GET", null],
      ["POST", "tok_new"],
    ]);
    expect(seen[0]?.idempotencyKey).toBe(key);
    expect(seen[2]?.idempotencyKey).toBe(key);
  });

  it("repeats only once, and not at all when the session is gone", async () => {
    setCsrfToken("tok");
    const twice = fakeFetch([
      () => problem(403, "auth.csrf_invalid"),
      () => session("tok_2"),
      () => problem(403, "auth.csrf_invalid"),
    ]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch: twice.fetch });
    const result = await call(client, () => client.POST("/api/v1/sessions/current/revoke"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem.code).toBe("auth.csrf_invalid");
    expect(twice.seen).toHaveLength(3);

    const gone = fakeFetch([
      () => problem(403, "auth.csrf_invalid"),
      () => problem(401, "auth.unauthenticated"),
    ]);
    const client2 = createApiClient({ baseUrl: ORIGIN, fetch: gone.fetch });
    const result2 = await call(client2, () => client2.POST("/api/v1/sessions/current/revoke"));
    expect(result2.ok).toBe(false);
    expect(gone.seen).toHaveLength(2);
    expect(getCsrfToken()).toBeNull();
  });

  it("does not repeat any other refusal", async () => {
    const { fetch, seen } = fakeFetch([() => problem(401, "auth.step_up_required")]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    const result = await call(client, () => client.POST("/api/v1/sessions/current/revoke"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(describeProblem(result.problem).state).toBe("step_up");
    expect(seen).toHaveLength(1);
  });

  it("turns the proxy's plain-text 500 into an unavailable state with no code", async () => {
    const { fetch } = fakeFetch([
      () =>
        new Response("Internal Server Error", {
          status: 500,
          headers: { "Content-Type": "text/plain" },
        }),
    ]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    const result = await call(client, () => client.GET("/api/v1/auth/session"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problem.code).toBe("");
      expect(result.problem.title).toBe("");
      const view = describeProblem(result.problem);
      expect(view.state).toBe("unavailable");
      expect(view.reference).toBeNull();
      expect(JSON.stringify(view)).not.toMatch(/Internal Server Error/);
    }
  });

  it("turns a network failure into an unavailable state with no response", async () => {
    const fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof globalThis.fetch;
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    const result = await call(client, () => client.GET("/api/v1/auth/session"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response).toBeNull();
      expect(describeProblem(result.problem).state).toBe("unavailable");
    }
  });

  it("passes Retry-After on", async () => {
    const { fetch } = fakeFetch([
      () =>
        new Response(
          JSON.stringify({
            type: "about:blank",
            title: "Paused",
            status: 503,
            code: "service.unavailable",
            reason: "maintenance",
            retryable: true,
            correlation_id: "req_m",
          }),
          {
            status: 503,
            headers: { "Content-Type": "application/problem+json", "Retry-After": "120" },
          },
        ),
    ]);
    const client = createApiClient({ baseUrl: ORIGIN, fetch });
    const result = await call(client, () => client.GET("/api/v1/auth/session"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryAfter).toBe(120);
      expect(describeProblem(result.problem, result.retryAfter).message).toMatch(
        /paused for maintenance/,
      );
    }
  });
});

describe("toProblem", () => {
  const response = (status: number, headers: Record<string, string> = {}) =>
    new Response(null, { status, headers });

  it("keeps a problem document and fills a missing correlation from X-Request-Id", () => {
    const p = toProblem(
      {
        type: "about:blank",
        title: "No",
        status: 404,
        code: "resource.not_found",
        retryable: false,
      },
      response(404, { "X-Request-Id": "req_h" }),
    );
    expect(p.code).toBe("resource.not_found");
    expect(p.correlation_id).toBe("req_h");
  });

  it("does not trust a body whose status disagrees with the response, or that lacks a code", () => {
    const mismatched = toProblem(
      { type: "x", title: "x", status: 200, code: "auth.forbidden", retryable: false },
      response(403),
    );
    expect(mismatched.code).toBe("");
    const noCode = toProblem(
      { type: "x", title: "x", status: 403, retryable: false },
      response(403),
    );
    expect(noCode.code).toBe("");
    expect(toProblem("<html>Bad gateway</html>", response(502)).code).toBe("");
    expect(toProblem(undefined, response(502)).retryable).toBe(true);
  });

  it("shows a bare 429 as waiting and a bare 4xx as refused", () => {
    expect(describeProblem(toProblem("Too Many Requests", response(429))).state).toBe("wait");
    expect(describeProblem(toProblem(undefined, response(400))).state).toBe("refused");
  });
});

describe("retryAfterSeconds", () => {
  const withHeader = (value: string) => new Response(null, { headers: { "Retry-After": value } });
  it("reads whole seconds and ignores dates, zero and junk", () => {
    expect(retryAfterSeconds(withHeader("30"))).toBe(30);
    expect(retryAfterSeconds(withHeader(" 5 "))).toBe(5);
    expect(retryAfterSeconds(withHeader("0"))).toBeUndefined();
    expect(retryAfterSeconds(withHeader("Wed, 21 Oct 2026 07:28:00 GMT"))).toBeUndefined();
    expect(retryAfterSeconds(withHeader("-1"))).toBeUndefined();
    expect(retryAfterSeconds(new Response(null))).toBeUndefined();
  });
});

describe("newIdempotencyKey", () => {
  it("is a fresh value of 16 to 128 printable characters each time", () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[\x21-\x7e]{16,128}$/);
  });
});
