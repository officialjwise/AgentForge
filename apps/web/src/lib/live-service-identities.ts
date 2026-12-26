import type {
  CreateServiceIdentity,
  ServiceAction,
  ServiceIdentity,
  ServiceKind,
  ServicePublicKey,
} from "@/api/service-identities";
import { UNSAFE_TEXT } from "./text-rules";

/**
 * Words and checks for API Access in the live app. The kinds and the actions are exactly the
 * contract's (`CreateServiceIdentity`); a test compares them. The server checks everything again.
 */

export const SERVICE_KINDS: readonly ServiceKind[] = [
  "automation",
  "integration",
  "runtime_worker",
  "collector",
];

export const SERVICE_KIND_LABELS: Readonly<Record<ServiceIdentity["kind"], string>> = {
  automation: "Automation",
  integration: "Integration",
  runtime_worker: "Runtime worker",
  collector: "Collector",
  internal: "AgentForge internal",
};

/** The actions a service identity can be given, in the order the form lists them. */
export const SERVICE_ACTIONS: readonly ServiceAction[] = [
  "organization.read",
  "project.read",
  "project.create",
  "project.update",
  "environment.read",
  "team.read",
  "entitlement.read",
  "audit.read",
];

export const SERVICE_ACTION_LABELS: Readonly<Record<ServiceAction, string>> = {
  "organization.read": "Read the organization",
  "project.read": "Read projects",
  "project.create": "Create projects",
  "project.update": "Change projects",
  "environment.read": "Read environments",
  "team.read": "Read teams",
  "entitlement.read": "Read usage and limits",
  "audit.read": "Read the audit trail",
};

export const SERVICE_NAME_MAX = 100;

export interface ServiceDraft {
  name: string;
  kind: ServiceKind;
  actions: readonly ServiceAction[];
  /** `secret`: the server issues a secret, shown once. `key`: the program's own public key. */
  credential: "secret" | "key";
  publicKey: string;
}

export function serviceDraftErrors(draft: ServiceDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = draft.name.trim();
  if (!name) errors.name = "Name it after the program that uses it, for example “CI pipeline”.";
  else if (name.length > SERVICE_NAME_MAX)
    errors.name = `Use at most ${SERVICE_NAME_MAX} characters.`;
  else if (UNSAFE_TEXT.test(name)) errors.name = "Remove control characters.";
  if (!draft.actions.length) errors.actions = "Choose at least one action.";
  if (draft.credential === "key") {
    const parsed = parsePublicKey(draft.publicKey);
    if (!parsed.ok) errors.publicKey = parsed.error;
  }
  return errors;
}

/** The request body for a valid draft. */
export function serviceBody(draft: ServiceDraft): CreateServiceIdentity {
  const parsed = draft.credential === "key" ? parsePublicKey(draft.publicKey) : null;
  return {
    name: draft.name.trim(),
    kind: draft.kind,
    allowed_actions: SERVICE_ACTIONS.filter((a) => draft.actions.includes(a)),
    ...(parsed?.ok ? { public_key: parsed.key } : {}),
  };
}

const COORDINATE = /^[A-Za-z0-9_-]{43}$/;

/**
 * A public key as the contract takes it: a JSON Web Key for EC P-256 with `x` and `y` only. A
 * private key (with `d`) is refused here, so it is never sent anywhere.
 */
export function parsePublicKey(
  text: string,
): { ok: true; key: ServicePublicKey } | { ok: false; error: string } {
  const PASTE = "Paste the program’s public key as a JSON Web Key (EC, P-256).";
  if (!text.trim()) return { ok: false, error: PASTE };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: PASTE };
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { ok: false, error: PASTE };
  const jwk = value as Record<string, unknown>;
  if ("d" in jwk) {
    return {
      ok: false,
      error: "This is a private key. Paste only the public part: kty, crv, x and y.",
    };
  }
  if (
    jwk.kty !== "EC" ||
    jwk.crv !== "P-256" ||
    typeof jwk.x !== "string" ||
    typeof jwk.y !== "string" ||
    !COORDINATE.test(jwk.x) ||
    !COORDINATE.test(jwk.y)
  ) {
    return { ok: false, error: "Only an EC key on the P-256 curve can be used here." };
  }
  return { ok: true, key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } };
}
