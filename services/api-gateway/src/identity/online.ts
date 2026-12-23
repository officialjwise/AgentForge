// Whether the provider still honours a token. The signature cannot tell: the session behind the
// token may have ended a minute ago. Answers are kept for a short time, which bounds how long a
// session that ended at the provider can still be used here.
import { sha256 } from "../common/crypto";
export const kept = { active: 30_000, unknown: 5_000 } as const;
interface Answer {
  readonly value: Promise<boolean | undefined>;
  until: number;
}
export class Online {
  private readonly answers = new Map<string, Answer>();
  constructor(
    private readonly ask: (token: string) => Promise<boolean>,
    private readonly now: () => number = Date.now,
    private readonly size = 10_000,
  ) {}
  // False: the provider refuses the token. Undefined: the provider cannot be asked at the moment.
  active(token: string): Promise<boolean | undefined> {
    const key = sha256(token).toString("base64url");
    const held = this.answers.get(key);
    if (held && this.now() < held.until) return held.value;
    const value = this.ask(token).catch(() => undefined);
    const answer: Answer = { value, until: this.now() + kept.active };
    this.answers.delete(key);
    if (this.answers.size >= this.size) this.answers.delete(this.answers.keys().next().value!);
    this.answers.set(key, answer);
    void value.then((active) => {
      // A token that was refused once never becomes valid again.
      if (active === false) answer.until = Infinity;
      if (active === undefined) answer.until = this.now() + kept.unknown;
    });
    return value;
  }
  // For what must not rest on a remembered answer. It fails when the provider cannot be asked.
  fresh(token: string) {
    return this.ask(token);
  }
}
