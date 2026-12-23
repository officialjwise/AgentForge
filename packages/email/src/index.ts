// The design tokens are exported too: a preview shows the same colours without copying them.
export * as tokens from "./tokens.ts";
export { catalogue, entry, type Entry, type Variable } from "./catalogue.ts";
export type { Audience, Block, Document, Family, Link } from "./document.ts";
export { mailbox, mime, type Address, type Letter } from "./mime.ts";
export {
  active,
  document,
  letter,
  render,
  type Message,
  type Recipient,
  type Rendered,
  type Setting,
} from "./render.ts";
export { reader, samples } from "./samples.ts";
export { MailError, Smtp, type SmtpOptions, type Transport } from "./smtp.ts";
