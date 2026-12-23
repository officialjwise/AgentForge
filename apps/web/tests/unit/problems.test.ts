import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROBLEM_CODES, PROBLEM_REASONS, describeProblem, type Problem } from "@/lib/problems";

// The contract on main: the code registry and the Problem schema's reason list.
const contracts = join(process.cwd(), "../../packages/contracts");
const registry = JSON.parse(
  readFileSync(join(contracts, "errors/error-codes.v1.json"), "utf8"),
) as Record<string, { status: number; retryable: boolean }>;
const openapi = JSON.parse(
  readFileSync(join(contracts, "openapi/control-plane.v1.json"), "utf8"),
) as {
  components: { schemas: { Problem: { properties: { reason: { enum: string[] } } } } };
};

const problem = (code: string, extra: Partial<Problem> = {}): Problem => ({
  type: "about:blank",
  title: "server title, never shown",
  status: registry[code]?.status ?? 400,
  code,
  retryable: registry[code]?.retryable ?? false,
  correlation_id: "req_example",
  ...extra,
});

describe("the problem mapping (S7)", () => {
  it("covers exactly the contract's codes and reasons", () => {
    expect([...PROBLEM_CODES].sort()).toEqual(Object.keys(registry).sort());
    expect([...PROBLEM_REASONS].sort()).toEqual(
      [...openapi.components.schemas.Problem.properties.reason.enum].sort(),
    );
  });

  it("gives every code a state and words of its own, never the server's title", () => {
    for (const code of PROBLEM_CODES) {
      const v = describeProblem(problem(code));
      expect(v.title, code).not.toBe("");
      expect(v.message, code).not.toBe("");
      expect(v.title, code).not.toContain("server title");
      expect(v.reference, code).toBe("req_example");
    }
  });

  it("offers trying again later exactly when the server says it may work", () => {
    for (const code of PROBLEM_CODES) {
      const v = describeProblem(problem(code));
      expect(v.retryLater, code).toBe(registry[code]!.retryable);
      if (["limit", "refused", "suspended"].includes(v.state))
        expect(registry[code]!.retryable, code).toBe(false);
    }
  });

  it("never turns an unavailable evidence store into an empty list", () => {
    const v = describeProblem(problem("evidence.store_unavailable"));
    expect(v.state).toBe("unavailable");
    expect(v.message).toMatch(/doesn.t mean there is none/);
  });

  it("asks for a second factor, or a fresh sign-in when the reason says so", () => {
    expect(describeProblem(problem("auth.step_up_required")).stepUp).toBe("mfa");
    const again = describeProblem(problem("auth.step_up_required", { reason: "sign_in_again" }));
    expect(again.state).toBe("step_up");
    expect(again.stepUp).toBe("sign_in_again");
  });

  it("lets a reason refine the words without changing what the code means", () => {
    const v = describeProblem(problem("auth.forbidden", { reason: "email_unverified" }));
    expect(v.state).toBe("refused");
    expect(v.message).toMatch(/Confirm your email address/);
    const archived = describeProblem(problem("resource.conflict", { reason: "archived" }));
    expect(archived.state).toBe("conflict");
    expect(archived.message).toMatch(/archived/);
  });

  it("says changes are paused for maintenance, and reading still works", () => {
    const v = describeProblem(
      problem("service.unavailable", { status: 503, retryable: true, reason: "maintenance" }),
      120,
    );
    expect(v.state).toBe("unavailable");
    expect(v.message).toMatch(/paused for maintenance/);
    expect(v.message).toMatch(/still read/);
    expect(v.retryLater).toBe(true);
    expect(v.retryAfter).toBe(120);
  });

  it("says a feature is switched off for everyone, not by the organization", () => {
    const v = describeProblem(problem("policy.denied", { reason: "feature_off" }));
    expect(v.state).toBe("refused");
    expect(v.message).toMatch(/for everyone/);
    expect(v.retryLater).toBe(false);
  });

  it("shows field errors only for a validation failure", () => {
    const errors = [{ pointer: "/name", code: "invalid" }];
    expect(describeProblem(problem("request.validation_failed", { errors })).fields).toEqual(
      errors,
    );
    expect(describeProblem(problem("resource.conflict", { errors })).fields).toEqual([]);
  });

  it("falls back safely for a code or a reason added later", () => {
    const later = describeProblem(problem("future.code", { status: 403, retryable: false }));
    expect(later.state).toBe("refused");
    const down = describeProblem(problem("future.outage", { status: 503, retryable: true }));
    expect(down.state).toBe("unavailable");
    expect(down.retryLater).toBe(true);
    const reason = describeProblem(problem("policy.denied", { reason: "future_reason" }));
    expect(reason.message).toBe(describeProblem(problem("policy.denied")).message);
  });

  it("keeps Retry-After only when retrying may work", () => {
    expect(describeProblem(problem("rate_limit.exceeded"), 30).retryAfter).toBe(30);
    expect(describeProblem(problem("policy.denied"), 30).retryAfter).toBeUndefined();
  });
});
