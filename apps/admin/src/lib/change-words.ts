import type { Problem } from "@/api/problem";

/** The words that every change in the console shares. They say what the API said, never more. */

export interface Words {
  title: string;
  body: string;
}

export const TEXT_MAX = 500;
export const REASON_MIN = 12;

/** One line: the API takes no line break and no other control character. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Characters as the API counts them. */
export const lengthOf = (text: string) => [...oneLine(text)].length;

/**
 * - `confirm`: the person has to use the second factor again;
 * - `send`: the same thing may be sent again, and counts once;
 * - `edit`: the text has to change;
 * - `read`: only reading again shows where it stands.
 */
export type Next = "confirm" | "send" | "edit" | "read";
export type Refusal = Words & { next: Next };

/** The API may have made the change, or may still be making it. Only its answer is missing. */
export const unanswered = ({ status, code }: Problem) =>
  status === 0 || status >= 500 || code === "idempotency.in_progress";

/** What a page calls the change that somebody sends from it. */
export interface Change {
  /** "You may not … this". */
  verb: string;
  /** "Your …". */
  noun: string;
  /** "Read … again". */
  thing: string;
  /** Refusals that mean something of their own here. Decided by `code` and `reason` only. */
  own: (problem: Problem) => Refusal | null;
}

/**
 * What to say about a change that was refused or got no answer. `unsure`: an earlier attempt got no
 * answer. A later refusal then says nothing about that one, which may already count.
 */
export const refusalOf =
  (change: Change) =>
  (problem: Problem, unsure: boolean): Refusal =>
    unsure && !unanswered(problem)
      ? {
          next: "read",
          title: "Your first attempt is not confirmed",
          body: `The console cannot tell whether your first attempt counts. Read ${change.thing} again.`,
        }
      : (change.own(problem) ?? shared(change, problem));

function shared({ verb, noun, thing }: Change, { code, status, retryAfter }: Problem): Refusal {
  if (code === "auth.step_up_required")
    return {
      next: "confirm",
      title: "Confirm it is you",
      body: `Nothing has changed. Your last second factor is too old for a ${noun}.`,
    };
  if (code === "auth.csrf_invalid")
    return {
      next: "read",
      title: "Somebody signed in again in this browser",
      body: `Nothing has changed. Read ${thing} again. The console then also checks who is signed in.`,
    };
  if (code === "idempotency.in_progress")
    return {
      next: "send",
      title: `Your ${noun} is still being worked on`,
      body: "Wait a moment, then send it again. It counts once.",
    };
  if (code === "request.validation_failed")
    return {
      next: "edit",
      title: "The API did not accept the text",
      body: "Nothing has changed. Write it without special characters, then send it again.",
    };
  if (status === 429)
    return {
      next: "send",
      title: "Too many requests",
      body: `Nothing has changed. Wait${
        retryAfter ? ` ${retryAfter} seconds` : " a moment"
      }, then send it again.`,
    };
  if (status === 0 || status >= 500)
    return {
      next: "send",
      title: "No confirmation arrived",
      body: `The console cannot tell whether your ${noun} counts. You can send it again: it counts once. Or close this and read ${thing} again.`,
    };
  if (status === 403)
    return {
      next: "read",
      title: `You may not ${verb} this`,
      body: "The administration API refused it. Nothing has changed.",
    };
  return {
    next: "read",
    title: `Your ${noun} was not accepted`,
    body: `Read ${thing} again to see where it stands.`,
  };
}
