// The only way from this service to the evidence store. One call is one run of the store's own client
// program, with a place, a signature and a time limit of its own. A call is never repeated here: the
// store may have released something although nobody received it, so a second one is a new access.
import type { Logger } from "pino";
import { judge } from "./answer";
import { described } from "./contract";
import type { Json } from "./document";
import type { Signer } from "./keys";
import { evidenceLimits, type Limits } from "./limits";
import { Places } from "./places";
import { run, type End, type Run } from "./program";
import { signed, type Question } from "./request";
import { stateOf, type State } from "./state";
export interface Connection {
  // The client program and the local socket on which the store listens.
  readonly program: string;
  readonly socket: string;
  readonly vault: string;
  readonly signer: Signer;
}
export type Ending = "refused" | "failed" | "unknown";
// How the run of the client program ended, for the record of the access.
export interface Trace {
  readonly end: End;
  readonly exit: number | null;
  readonly duration_ms: number;
}
export type Outcome =
  | {
      readonly served: true;
      readonly custody_id: string | null;
      readonly result: Json;
      readonly trace: Trace;
    }
  | {
      readonly served: false;
      readonly ending: Ending;
      // From the contract, or one of our own below. A caller never sees it.
      readonly code: string;
      // The store's record of its refusal.
      readonly custody_id: string | null;
      // Which scope of the case the store holds, if its refusal says so.
      readonly registered: string | null;
      readonly trace: Trace;
    };
// What the staff may know about the store: numbers and moments, and the name of nobody.
export interface Report {
  // It answers, it is the one that the settings name, it leaves this service enough time, and it serves.
  readonly usable: boolean;
  readonly listens: boolean;
  // How many organizations it holds of which nothing is read, because nobody has verified them lately or
  // the store refuses them.
  readonly unverified: number | null;
  // When the one that waits longest had its last full verification.
  readonly verified_at: Date | null;
}
const never: Trace = { end: "not_started", exit: null, duration_ms: 0 };
// Codes of this service. The contract has none of these, which a test compares.
export const own = {
  // Nothing was asked: no place, nobody there, nobody has verified the organization lately, or the
  // store itself says that it refuses to serve this one.
  busy: "vault_busy",
  unreachable: "vault_unreachable",
  stale: "vault_verification_missing",
  closed: "vault_refuses_organization",
  // This service could not put the request into words of the contract. Nothing was sent.
  unsigned: "request_not_signed",
  // Something was asked, and what came back says nothing for certain.
  ended: "call_ended",
  stopped: "call_stopped",
  unusable: "answer_unusable",
  // A refusal in words that this version does not know.
  other: "unregistered_code",
} as const;
export class EvidenceVault {
  private readonly places: Places;
  private readonly limits: Limits;
  private state: State | undefined;
  private seen = 0;
  private asked = 0;
  private looking: Promise<void> | undefined;
  private watching: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  constructor(
    private readonly to: Connection,
    private readonly log: Logger,
    changed: Partial<Limits> = {},
    private readonly now: () => number = Date.now,
  ) {
    this.limits = { ...evidenceLimits, ...changed };
    this.places = new Places(this.limits.all, this.limits.each);
  }
  get id() {
    return this.to.vault;
  }
  // The service starts without the store, because everything else has to go on working.
  start(after?: () => Promise<void>) {
    const look = () => (this.watching = this.look().then(after));
    this.timer = setInterval(() => void look(), this.limits.look).unref();
    return look();
  }
  async stop() {
    clearInterval(this.timer);
    await Promise.all([this.looking, this.watching]);
  }
  look() {
    return (this.looking ??= this.inquire().finally(() => (this.looking = undefined)));
  }
  private async inquire() {
    this.asked = this.now();
    const { end, exit, output } = await run(
      this.to.program,
      ["status", "--socket", this.to.socket],
      undefined,
      this.limits.call,
    );
    // It says the same about itself while it verifies or refuses, with another exit code.
    const state = exit === 0 || exit === 4 ? stateOf(output) : undefined,
      problem = state ? this.unfit(state) : "no_answer";
    if (problem) this.log.error({ event: "evidence.vault_unfit", problem, end, exit });
    // This may not go away by itself, so somebody has to hear of it. Its own state says which they are.
    else if (state?.refused.size)
      this.log.error({ event: "evidence.vault_refuses", organizations: state.refused.size });
    // An answer that does not come leaves the last one in place until that is too old.
    if (state) this.seen = this.now();
    if (state) this.state = problem ? undefined : state;
  }
  private unfit({ vault, limit, word }: State) {
    if (vault !== this.to.vault) return "another_vault";
    // Otherwise a slow call would always end here, and never as something that the store recorded.
    if (limit >= this.limits.call) return "its_limit_is_not_shorter";
    if (word === "verifying") return "it_is_verifying";
    if (word !== "ready") return "it_serves_nobody";
    return;
  }
  private current() {
    return this.now() - this.seen > this.limits.stale ? undefined : this.state;
  }
  // Whether it can be told what this service knows.
  get listens() {
    return !!this.current()?.listens;
  }
  report(): Report {
    const state = this.current();
    if (!state) return { usable: false, listens: false, unverified: null, verified_at: null };
    const all = [...state.verified.values()],
      unverified = all.filter((at) => this.unverified(at)).length,
      since = all.length && all.every((at) => at !== null) ? Math.min(...(all as number[])) : null;
    const verified_at = since === null ? null : new Date(since);
    return { usable: true, listens: state.listens, unverified, verified_at };
  }
  // Too long ago, never since it was started, or at a time that has not come yet.
  private unverified(at: number | null) {
    const now = this.now();
    return at === null || now - at > this.limits.verified || at - now > 60_000;
  }
  // Why nothing is asked at all.
  private reason({ operation, tenant_id }: Question) {
    const state = this.current();
    if (!state) return own.unreachable;
    // Telling the store something releases nothing, so that needs no verification.
    if (!described(operation).read) return;
    if (state.refused.has(tenant_id)) return own.closed;
    if (this.unverified(state.verified.get(tenant_id) ?? null)) return own.stale;
    return;
  }
  async ask(question: Question): Promise<Outcome> {
    const reason = this.reason(question);
    if (reason) {
      if (this.now() - this.asked > this.limits.again) void this.look();
      return this.not("failed", reason, never, question);
    }
    const leave = await this.places.take(question.tenant_id, this.limits.place);
    if (!leave) return this.not("refused", own.busy, never, question);
    try {
      return await this.send(question);
    } finally {
      leave();
    }
  }
  private async send(question: Question): Promise<Outcome> {
    const { program, socket, vault, signer } = this.to,
      wait = String(Math.ceil(this.limits.call / 1000));
    let request;
    try {
      // Only now, because it is valid for a few seconds.
      request = signed(vault, signer, question, this.now());
    } catch {
      return this.not("failed", own.unsigned, never, question);
    }
    const args = ["call", "--socket", socket, "--wait-seconds", wait];
    const done = await run(program, args, request, this.limits.call);
    const { end, exit, duration_ms } = done,
      trace = { end, exit, duration_ms };
    if (end === "not_started") return this.not("failed", own.unreachable, trace, question);
    if (end === "our_limit") return this.not("unknown", own.stopped, trace, question);
    // Without a document it says that the request reached nobody.
    if (exit === 2 && !done.output.length)
      return this.not("failed", own.unreachable, trace, question);
    if (exit === null || exit === 1)
      return this.not("unknown", done.overflow ? own.unusable : own.ended, trace, question);
    return this.judged(done, exit, trace, question);
  }
  private judged({ output }: Run, exit: number, trace: Trace, question: Question): Outcome {
    const answer = judge(exit, output, question);
    if (answer.kind === "served")
      return { served: true, custody_id: answer.custody_id, result: answer.result, trace };
    if (answer.kind === "unusable")
      return this.not("unknown", own.unusable, trace, question, { why: answer.why });
    const { code, known, custody_id, registered } = answer;
    const more = known ? {} : { said: code },
      ending = exit === 3 ? "refused" : "failed";
    const refusal = this.not(ending, known ? code : own.other, trace, question, more, custody_id);
    return { ...refusal, registered };
  }
  // What an operator needs to find the call in the store's own log. Nothing here is about evidence.
  private not(
    ending: Ending,
    code: string,
    trace: Trace,
    { operation, access_id, attempt, correlation_id: request_id }: Question,
    more: { readonly why?: string; readonly said?: string } = {},
    custody_id: string | null = null,
  ) {
    const entry = { event: "evidence.vault_call", request_id, access_id, attempt, operation };
    const level = ending === "refused" || code === "lock_timeout" ? "warn" : "error";
    this.log[level]({ ...entry, ending, code, custody_id, ...trace, ...more });
    return { served: false, ending, code, custody_id, registered: null, trace } as const;
  }
}
