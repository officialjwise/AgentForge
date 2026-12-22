// What a message says, not how it looks. Every string is plain text: the renderer escapes all of
// it, so a value can never add markup, a style or a link of its own.
import type { families, ToneName } from "./tokens.ts";

export type Family = keyof typeof families;
export type Audience = "customer" | "staff";

export interface Fact {
  readonly label: string;
  readonly value: string;
}
export interface Column {
  readonly label: string;
  readonly align?: "left" | "right";
}
export type Block =
  | { readonly type: "text"; readonly text: string; readonly muted?: boolean }
  // The message's one action. The hint introduces the address itself, for a reader who cannot use
  // the button. An address too long to read is not printed.
  | {
      readonly type: "button";
      readonly label: string;
      readonly url: string;
      readonly hint?: string;
    }
  | { readonly type: "link"; readonly label: string; readonly url: string }
  | { readonly type: "steps"; readonly items: readonly string[] }
  | { readonly type: "facts"; readonly title?: string; readonly rows: readonly Fact[] }
  | {
      readonly type: "notice";
      readonly tone: ToneName;
      readonly title?: string;
      readonly text: string;
    }
  | { readonly type: "status"; readonly tone: ToneName; readonly label: string }
  | { readonly type: "code"; readonly label?: string; readonly text: string }
  | {
      readonly type: "table";
      readonly columns: readonly Column[];
      readonly rows: readonly (readonly string[])[];
      readonly total?: readonly string[];
    }
  | { readonly type: "divider" }
  // A reading that is unknown gets no bar at all: the caller leaves the block out.
  | {
      readonly type: "progress";
      readonly label: string;
      readonly value: number;
      readonly max: number;
      readonly tone?: ToneName;
      readonly value_text: string;
    }
  | {
      readonly type: "metrics";
      readonly items: readonly (Fact & { readonly tone?: ToneName })[];
    }
  | {
      readonly type: "amount";
      readonly label: string;
      readonly value: string;
      readonly note?: string;
    };
export interface Link {
  readonly label: string;
  readonly url: string;
}
export interface Document {
  readonly audience: Audience;
  readonly family: Family;
  // BCP 47, "en" when absent.
  readonly language?: string;
  readonly subject: string;
  // The line a mailbox shows after the subject.
  readonly preheader: string;
  readonly heading: string;
  readonly greeting?: string;
  readonly blocks: readonly Block[];
  // Why this person gets the message.
  readonly reason: string;
  // For example "Local development". Absent in production.
  readonly environment?: string;
  readonly links?: readonly Link[];
  // Marks an example with made-up data, so nobody takes it for a real message.
  readonly preview?: { readonly id: string; readonly note: string };
}
