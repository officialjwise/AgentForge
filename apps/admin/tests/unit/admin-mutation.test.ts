// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { sendMutation, type MutationDeps } from "@/lib/admin-mutation";

/**
 * A fake administration API that follows the proposed contract (docs/staff-action-inventory.md):
 * it executes a business operation once per Idempotency-Key, answers a repeated key with the first
 * result, refuses the same key with a different body, and demands step-up until the session has it.
 */
function fakeApi(opts: { needsStepUp?: boolean; expired?: boolean } = {}) {
  let steppedUp = !opts.needsStepUp;
  const executed: string[] = [];
  const seen = new Map<string, { body: string; result: { status: number; json: unknown } }>();
  const send: MutationDeps["send"] = async ({ headers, body }) => {
    if (opts.expired) return { status: 401, json: { code: "auth.session_expired" } };
    if (!steppedUp)
      return {
        status: 401,
        json: { code: "auth.step_up_required", acr_values: "phr", max_age: 300 },
      };
    const key = headers["idempotency-key"]!;
    const prior = seen.get(key);
    if (prior)
      return prior.body === body
        ? prior.result
        : { status: 422, json: { code: "idempotency_key_reused" } };
    executed.push(key);
    const result = {
      status: 201,
      json: { outcome: "proposed", approval_id: `APR-${executed.length}`, audit_id: "AUD-1" },
    };
    seen.set(key, { body, result });
    return result;
  };
  return {
    send: vi.fn(send),
    stepUp: vi.fn(async () => {
      steppedUp = true;
      return true;
    }),
    executed,
  };
}

const PATH = "/admin/v1/organizations/org-x:reinstate";
const BODY = { reason: "A readable reason for the record." };

describe("one administrative mutation", () => {
  it("sends one Idempotency-Key and executes once", async () => {
    const api = fakeApi();
    const r = await sendMutation(api, PATH, BODY);
    expect(r.ok).toBe(true);
    expect(api.executed).toHaveLength(1);
    expect(api.send.mock.calls[0]![0].headers["idempotency-key"]).toBe(r.idempotencyKey);
  });

  it("steps up on auth.step_up_required and retries with the same key and body, executing once", async () => {
    const api = fakeApi({ needsStepUp: true });
    const r = await sendMutation(api, PATH, BODY);
    expect(r.ok).toBe(true);
    expect(api.stepUp).toHaveBeenCalledWith({ acr_values: "phr", max_age: 300 });
    expect(api.send).toHaveBeenCalledTimes(2);
    const [first, second] = api.send.mock.calls.map((c) => c[0]);
    expect(second!.headers["idempotency-key"]).toBe(first!.headers["idempotency-key"]);
    expect(second!.body).toBe(first!.body);
    expect(api.executed).toHaveLength(1);
  });

  it("does not retry when the user abandons step-up", async () => {
    const api = fakeApi({ needsStepUp: true });
    api.stepUp.mockResolvedValueOnce(false);
    const r = await sendMutation(api, PATH, BODY);
    expect(r).toMatchObject({ ok: false, problem: { code: "auth.step_up_required", status: 401 } });
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.executed).toHaveLength(0);
  });

  it("never retries an expired session; the user must sign in and act again", async () => {
    const api = fakeApi({ expired: true });
    const r = await sendMutation(api, PATH, BODY);
    expect(r).toMatchObject({ ok: false, problem: { code: "auth.session_expired" } });
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.stepUp).not.toHaveBeenCalled();
  });

  it("makes a new key for each new intent", async () => {
    const api = fakeApi();
    const a = await sendMutation(api, PATH, BODY);
    const b = await sendMutation(api, PATH, BODY);
    expect(a.idempotencyKey).not.toBe(b.idempotencyKey);
    expect(api.executed).toHaveLength(2);
  });

  it("returns the server's refusal as it was sent, without deciding anything itself", async () => {
    const send: MutationDeps["send"] = async () => ({
      status: 403,
      json: { code: "self_approval_prohibited", detail: "class D" },
    });
    const r = await sendMutation({ send, stepUp: vi.fn() }, PATH, BODY);
    expect(r).toMatchObject({
      ok: false,
      problem: { code: "self_approval_prohibited", status: 403, detail: "class D" },
    });
  });

  it("treats a response without a problem code as unexpected", async () => {
    const send: MutationDeps["send"] = async () => ({ status: 500, json: "oops" });
    const r = await sendMutation({ send, stepUp: vi.fn() }, PATH, BODY);
    expect(r).toMatchObject({ ok: false, problem: { code: "unexpected_response", status: 500 } });
  });
});
