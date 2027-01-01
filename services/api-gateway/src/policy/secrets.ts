// Finds what surely is a secret by the form that its issuer gives it. Whoever has to agree would see it, so
// such a content is refused and not stored. It finds nothing else: a password has no form, and the page for
// approvers says so.
import type { Json } from "@agentforge/policy-engine";
// Each begins with fixed letters and repeats one simple set, so none of them can take long.
const forms = [
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bgh[opsur]_[0-9A-Za-z]{36}/,
  /\bgithub_pat_[0-9A-Za-z_]{40}/,
  /\bglpat-[0-9A-Za-z_-]{20}/,
  /\bsk-ant-[0-9A-Za-z_-]{20}/,
  /\bsk-proj-[0-9A-Za-z_-]{40}/,
  /\bsk-[0-9A-Za-z]{40}/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bxox[abprs]-[0-9A-Za-z-]{10}/,
  /\b[rs]k_live_[0-9A-Za-z]{16}/,
  /\bre_[0-9A-Za-z]{8}_[0-9A-Za-z]{20}/,
  /\bnpm_[0-9A-Za-z]{36}/,
  /\beyJ[0-9A-Za-z_-]{10,200}\.eyJ[0-9A-Za-z_-]{10,4000}\.[0-9A-Za-z_-]{20}/,
];
const holds = (text: string) => forms.some((form) => form.test(text));
export function hasSecret(value: Json): boolean {
  if (typeof value === "string") return holds(value);
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return (value as readonly Json[]).some(hasSecret);
  return Object.entries(value as Readonly<Record<string, Json>>).some(
    ([name, inside]) => holds(name) || hasSecret(inside),
  );
}
