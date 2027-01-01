import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import { mailbox } from "@agentforge/email";
import { suffix } from "../common/ids";
import { evidenceLimits } from "../vault/limits";
import { openKey, type Signer } from "../vault/keys";
import { variables, stages, type Name, type Service, type Stage, type Variable } from "./variables";
type Integers = {
  [
    K in Name as (typeof variables)[K] extends { kind: "integer"; default: number } ? K : never
  ]: number;
};
export const defaults = Object.fromEntries(
  Object.entries(variables).flatMap(([k, v]) =>
    v.kind === "integer" && "default" in v ? [[k, v.default]] : [],
  ),
) as unknown as Integers;
// Technical bounds. None of them is a commercial limit: those come from the entitlements.
export const limits = {
  page: 25,
  maxPage: 100,
  keyMin: 16,
  keyMax: 128,
  slug: 63,
  name: 200,
  ownedOrganizations: 20,
  teams: 200,
  projects: 1000,
  environments: 50,
  pendingInvitations: 200,
  serviceIdentities: 100,
  cases: 1000,
  caseMembers: 100,
  caseSources: 100,
  evidenceRanges: 64,
  pendingExports: 20,
  // Records that one person has asked for a step, as long as they are neither over nor used up.
  openAsked: 100,
} as const;
export type Environment = Record<string, string | undefined>;
const complaint = "Invalid configuration for ";
export function invalid(...names: string[]): never {
  throw new Error(complaint + names.join(", "));
}
// What a process prints when it cannot start. Any other error could repeat a secret.
export const reason = (e: unknown, other: string) =>
  e instanceof Error && e.message.startsWith(complaint)
    ? e.message +
      ". On a developer's computer, pnpm setup:dev adds what is missing. See docs/setup/environment-variables.md"
    : other;
type Value<V> = V extends { kind: "integer" }
  ? number
  : V extends { kind: "flag" }
    ? boolean
    : V extends { kind: "key" | "verifier" }
      ? KeyObject
      : V extends { kind: "choice"; values: readonly (infer E)[] }
        ? E
        : V extends { kind: "choices"; values: readonly (infer E)[] }
          ? readonly E[]
          : V extends { kind: "names" | "addresses" }
            ? readonly string[]
            : string;
export const deployed = (stage: Stage) => stage === "staging" || stage === "production";
const loopback = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/;
// Plain HTTP is for this machine only. Staging and production always need TLS.
function url(value: string, stage: Stage) {
  const u = new URL(value);
  if (u.username || u.password || u.search || u.hash) throw Error();
  if (u.protocol !== "https:")
    if (u.protocol !== "http:" || deployed(stage) || !loopback.test(u.hostname)) throw Error();
  return u;
}
const client = /^[a-z][a-z0-9-]{1,62}$/;
const host = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
function parse(v: Variable, value: string, stage: Stage): unknown {
  switch (v.kind) {
    case "integer":
      if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > v.max || Number(value) < (v.min ?? 1))
        throw Error();
      return Number(value);
    case "secret":
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(value)) throw Error();
      return value;
    case "password":
      if (!/^[\x21-\x7e]{1,512}$/.test(value)) throw Error();
      return value;
    case "host":
      if (!isIP(value) && !host.test(value)) throw Error();
      return value;
    case "address":
      if (mailbox(value) !== value) throw Error();
      return value;
    case "addresses": {
      const list = value.split(",");
      const once = new Set(list.map((x) => x.toLowerCase()));
      if (list.length > 20 || once.size !== list.length || !list.every((x) => mailbox(x) === x))
        throw Error();
      return list;
    }
    case "key": {
      if (!/^[A-Za-z0-9_-]{64,512}$/.test(value)) throw Error();
      const key = createPrivateKey({
        key: Buffer.from(value, "base64url"),
        format: "der",
        type: "pkcs8",
      });
      if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw Error();
      return key;
    }
    case "verifier": {
      if (!/^[A-Za-z0-9_-]{32,512}$/.test(value)) throw Error();
      const key = createPublicKey({
        key: Buffer.from(value, "base64url"),
        format: "der",
        type: "spki",
      });
      if (key.asymmetricKeyType !== "ed25519") throw Error();
      return key;
    }
    case "id":
      if (!/^[A-Za-z0-9._:-]{1,128}$/.test(value)) throw Error();
      return value;
    case "path":
      if (!isAbsolute(value) || value.length > 1024) throw Error();
      return value;
    case "origin":
      if (url(value, stage).origin !== value) throw Error();
      return value;
    case "issuer":
      if (url(value, stage).href !== value) throw Error();
      return value;
    case "name":
      if (!client.test(value)) throw Error();
      return value;
    case "names": {
      const list = value.split(",");
      if (!list.every((x) => client.test(x)) || new Set(list).size !== list.length) throw Error();
      return list;
    }
    case "choice":
      if (!v.values.includes(value)) throw Error();
      return value;
    case "choices": {
      const list = value.split(",");
      if (!list.every((x) => v.values.includes(x)) || new Set(list).size !== list.length)
        throw Error();
      return list;
    }
    case "flag":
      if (value !== "true" && value !== "false") throw Error();
      return value === "true";
  }
}
// An error names the variable and never repeats its value.
export function read<K extends Name>(
  env: Environment,
  name: K,
  stage: Stage,
):
  | Value<(typeof variables)[K]>
  | ((typeof variables)[K] extends { optional: true } ? undefined : never) {
  const v: Variable = variables[name];
  let value = env[name];
  if (value === undefined || value === "") {
    if (v.source === "local" && deployed(stage) && !v.optional) invalid(name);
    const fallback = "default" in v ? v.default : undefined;
    if (fallback === undefined) {
      if (v.optional) return undefined as never;
      invalid(name);
    }
    value = String(fallback);
  }
  try {
    return parse(v, value, stage) as never;
  } catch {
    return invalid(name);
  }
}
export function stageOf(env: Environment): Stage {
  if (env.TEST_AUTH && (env.NODE_ENV !== "test" || env.TEST_AUTH !== "1")) invalid("TEST_AUTH");
  const mode = read(env, "NODE_ENV", "development");
  const stage = (env.AF_STAGE || mode) as Stage;
  if (!stages.includes(stage)) invalid("AF_STAGE");
  if (deployed(stage) !== (mode === "production")) invalid("AF_STAGE");
  return stage;
}
const services = {
  app: "api",
  relay: "relay",
  owner: "migrate",
  admin: "admin",
  policy: "policy",
} as const;
export type Role = keyof typeof services;
const databasePasswords = {
  app: "PG_APP_PASSWORD",
  relay: "PG_RELAY_PASSWORD",
  owner: "PG_OWNER_PASSWORD",
  admin: "PG_ADMIN_PASSWORD",
  policy: "PG_POLICY_PASSWORD",
} as const;
const brokerPasswords = {
  app: "NATS_APP_PASSWORD",
  relay: "NATS_RELAY_PASSWORD",
  owner: "NATS_OWNER_PASSWORD",
} as const;
// Reads only what the table lists for this process.
function reader(env: Environment, stage: Stage, service: Service) {
  return <K extends Name>(name: K) => {
    if (!(variables[name].services as readonly Service[]).includes(service))
      throw Error("The configuration table does not list " + name + " for " + service);
    return read(env, name, stage);
  };
}
// What every process of the control plane has, whatever it does.
function common(env: Environment, role: Role) {
  const stage = stageOf(env);
  const get = reader(env, stage, services[role]);
  const tuning = (name: keyof Integers) => read(env, name, stage) as number;
  const timeout = get("TIMEOUT_MS"),
    shutdown = get("SHUTDOWN_MS");
  return {
    db: {
      host: "127.0.0.1",
      port: get("PG_PORT"),
      database: "agentforge",
      user: "af_" + role,
      password: get(databasePasswords[role]) as string,
      max: get("DB_POOL"),
      connectionTimeoutMillis: timeout,
      statement_timeout: timeout,
      // A transaction may wait for three calls to the identity provider, each with its own limit.
      idle_in_transaction_session_timeout: Math.max(shutdown, 4 * timeout),
      // Whose sessions, keys and people the shared code means.
      options: "-c search_path=" + (role === "admin" ? "platform" : "control"),
    },
    stage,
    role,
    body: tuning("BODY_BYTES"),
    timeout,
    shutdown,
    rate: tuning("RATE_PER_MINUTE"),
    callerRate: tuning("CALLER_RATE_PER_MINUTE"),
    visitorRate: tuning("VISITOR_RATE_PER_MINUTE"),
    cursorTtl: tuning("CURSOR_TTL_S"),
    retention: tuning("IDEMPOTENCY_TTL_S"),
    retries: get("DB_RETRIES"),
    retryBase: get("RETRY_BASE_MS"),
  };
}
const some = (...values: (string | undefined)[]) => values.filter((v) => v !== undefined);
export function configuration(env: Environment, role: Exclude<Role, "admin" | "policy"> = "app") {
  const shared = common(env, role);
  const { stage, timeout } = shared;
  const get = reader(env, stage, services[role]);
  const tuning = (name: keyof Integers) => read(env, name, stage) as number;
  return {
    ...shared,
    port: tuning("API_PORT"),
    cursor: role === "app" ? get("CURSOR_SECRET") : "",
    // The first one seals. The relay process also opens what the administration API queued.
    mailSecrets:
      role === "owner"
        ? []
        : some(
            get("MAIL_SECRET"),
            get("MAIL_SECRET_PREVIOUS"),
            ...(role === "relay"
              ? [get("STAFF_MAIL_SECRET"), get("STAFF_MAIL_SECRET_PREVIOUS")]
              : []),
          ),
    // The first one belongs to the process for decisions as well, which seals with it.
    approvalSecrets:
      role === "app" ? some(get("APPROVAL_SECRET"), get("APPROVAL_SECRET_PREVIOUS")) : [],
    nats: {
      servers: "nats://127.0.0.1:" + get("NATS_PORT"),
      user: role,
      pass: get(brokerPasswords[role]) as string,
      timeout,
      ignoreClusterUpdates: true,
    },
    poll: tuning("RELAY_POLL_MS"),
    batch: tuning("RELAY_BATCH"),
    attempts: tuning("RELAY_ATTEMPTS"),
    retryCap: tuning("RETRY_CAP_S"),
    duplicateWindow: tuning("DUPLICATE_WINDOW_S"),
    streamBytes: tuning("STREAM_BYTES"),
    streamAge: tuning("STREAM_AGE_S"),
  };
}
export type Config = ReturnType<typeof configuration>;
const labels: Readonly<Record<Stage, string | undefined>> = {
  development: "Local development",
  test: "Test",
  staging: "Staging",
  production: undefined,
};
// What the delivery of email needs, or nothing while it is switched off.
export function delivery(env: Environment) {
  const stage = stageOf(env);
  const get = <K extends Name>(name: K) => read(env, name, stage);
  if (get("MAIL_DELIVERY") === "off") return;
  const host = get("SMTP_HOST"),
    security = get("SMTP_SECURITY"),
    user = get("SMTP_USER"),
    password = get("SMTP_PASSWORD"),
    reply = get("MAIL_REPLY_TO"),
    environment = labels[stage];
  // No message leaves a workstation, and none leaves a server unencrypted.
  if (!deployed(stage) && !loopback.test(host)) invalid("SMTP_HOST");
  if (security === "none" && (deployed(stage) || password)) invalid("SMTP_SECURITY");
  if (!user !== !password) invalid(user ? "SMTP_PASSWORD" : "SMTP_USER");
  return {
    server: {
      host,
      port: get("SMTP_PORT"),
      security,
      ...(user && password ? { user, password } : {}),
    },
    sender: {
      from: {
        address: get("MAIL_FROM"),
        name: "AgentForge" + (environment ? ` (${environment.toLowerCase()})` : ""),
      },
      ...(reply ? { reply_to: { address: reply } } : {}),
      setting: environment ? { environment } : {},
    },
  };
}
// Everything that is wrong with the settings of one process, so it takes one round to repair them.
export function problems(env: Environment, service: Exclude<Service, "compose">): string[] {
  const found = new Set<string>();
  const attempt = <T>(fn: () => T): T | undefined => {
    try {
      return fn();
    } catch (e) {
      const { message } = e as Error;
      if (!message.startsWith(complaint)) throw e;
      found.add(message.slice(complaint.length));
      return undefined;
    }
  };
  const stage = attempt(() => stageOf(env));
  if (!stage) return [...found];
  const off = attempt(() => read(env, "MAIL_DELIVERY", stage)) === "off";
  const seen = new Set<string>();
  for (const name of Object.keys(variables) as Name[]) {
    const { services: readers, group, kind }: Variable = variables[name];
    if (!readers.includes(service) || (off && group === "Email")) continue;
    attempt(() => read(env, name, stage));
    // Whoever learns one of them must not learn another.
    const value = kind === "secret" || kind === "key" ? env[name] : undefined;
    if (value && seen.has(value)) found.add(name);
    if (value) seen.add(value);
  }
  // Rules that concern more than one of them.
  if (service === "relay") {
    attempt(() => delivery(env));
    attempt(() => operations(env));
  }
  if (service === "admin") attempt(() => staff(env));
  if (service === "api") attempt(() => evidence(env));
  return [...found];
}
export function verify(env: Environment, service: Exclude<Service, "compose">) {
  const found = problems(env, service);
  if (found.length) invalid(...found);
}
// What the customer API needs besides the database and the broker.
export function identity(env: Environment) {
  const stage = stageOf(env);
  const get = <K extends Name>(name: K) => read(env, name, stage);
  const previous = get("SESSION_SECRET_PREVIOUS");
  return {
    webOrigin: get("WEB_ORIGIN"),
    trustProxy: get("TRUST_PROXY") === "loopback",
    secrets: [get("SESSION_SECRET"), ...(previous ? [previous] : [])],
    issuer: get("OIDC_ISSUER"),
    audience: get("OIDC_AUDIENCE"),
    webClient: get("OIDC_WEB_CLIENT_ID"),
    userClients: get("OIDC_USER_CLIENTS"),
    clientKey: get("OIDC_CLIENT_KEY"),
    apiKey: get("OIDC_API_KEY"),
    registrarClient: get("OIDC_REGISTRAR_CLIENT_ID"),
    registrarKey: get("OIDC_REGISTRAR_KEY"),
    methods: get("AUTH_PROVIDERS"),
    selfRegistration: get("AUTH_SELF_REGISTRATION"),
    provisioner: get("PROVISIONER_CLIENT_ID"),
    timeout: get("TIMEOUT_MS"),
  };
}
export type Identity = ReturnType<typeof identity>;
// The store knows the two processes as two services, and its records show which of them asked.
const speakers = {
  api: ["EVIDENCE_SERVICE_ID", "EVIDENCE_KEY_FILE"],
  relay: ["EVIDENCE_RELAY_SERVICE_ID", "EVIDENCE_RELAY_KEY_FILE"],
} as const;
// How a process reaches the vault, or nothing while there is none.
export function evidence(env: Environment, process: keyof typeof speakers = "api") {
  const stage = stageOf(env);
  const get = reader(env, stage, process);
  const [as, file_of] = speakers[process],
    connection = ["EVIDENCE_COMMAND", "EVIDENCE_SOCKET", "EVIDENCE_VAULT_ID", as, file_of] as const;
  if (get("EVIDENCE_STORE") === "none") return;
  // Nobody has decided yet where a vault runs outside of a workstation, or who keeps its keys.
  if (deployed(stage)) invalid("EVIDENCE_STORE");
  const [program, socket, vault, service, file] = connection.map((name) => get(name));
  if (!program || !socket || !vault || !service || !file)
    return invalid(...connection.filter((name) => !get(name)));
  if (!new RegExp("^svc_" + suffix + "$").test(service)) invalid(as);
  // The API waits for a read that has begun before it stops. The relay finishes what it does anyway.
  if (process === "api" && get("SHUTDOWN_MS") <= evidenceLimits.place + evidenceLimits.call)
    invalid("SHUTDOWN_MS");
  let signer: Signer;
  try {
    signer = openKey(service, file);
  } catch {
    return invalid(file_of);
  }
  return { program, socket, vault, signer };
}
// What the administration API needs: a realm, keys and secrets of its own, and the durations that the
// owner has decided on so far.
export function staff(env: Environment) {
  const stage = stageOf(env);
  const get = reader(env, stage, "admin");
  const factor = get("STAFF_FACTOR"),
    issuer = get("STAFF_OIDC_ISSUER"),
    webOrigin = get("ADMIN_ORIGIN"),
    customerOrigin = get("WEB_ORIGIN");
  // A code can be typed into a page that only looks like ours.
  if (factor === "second_factor" && deployed(stage)) invalid("STAFF_FACTOR");
  if (issuer === get("OIDC_ISSUER")) invalid("STAFF_OIDC_ISSUER");
  // Cookies belong to a host, whatever its port.
  if (new URL(webOrigin).hostname === new URL(customerOrigin).hostname) invalid("ADMIN_ORIGIN");
  return {
    port: get("ADMIN_PORT"),
    webOrigin,
    // Only for links in messages to customers.
    customerOrigin,
    trustProxy: get("TRUST_PROXY") === "loopback",
    secrets: some(get("STAFF_SESSION_SECRET"), get("STAFF_SESSION_SECRET_PREVIOUS")),
    cursor: get("STAFF_CURSOR_SECRET"),
    mailSecrets: some(get("STAFF_MAIL_SECRET"), get("STAFF_MAIL_SECRET_PREVIOUS")),
    issuer,
    audience: get("STAFF_OIDC_AUDIENCE"),
    webClient: get("STAFF_OIDC_CLIENT_ID"),
    clientKey: get("STAFF_OIDC_CLIENT_KEY"),
    apiKey: get("STAFF_OIDC_API_KEY"),
    factor,
    timeout: get("TIMEOUT_MS"),
    // Minutes, or nothing while the owner has not decided.
    decided: {
      cooling_off: get("COOLING_OFF_MINUTES"),
      emergency_access: get("EMERGENCY_ACCESS_MINUTES"),
    },
  };
}
export type Staff = ReturnType<typeof staff>;
// What the relay process needs to carry out decisions of the administration: a client of its own in each
// realm, and the secret with which the administration seals its messages.
export function operations(env: Environment) {
  const stage = stageOf(env);
  const get = reader(env, stage, "relay");
  const issuer = get("STAFF_OIDC_ISSUER"),
    customers = get("OIDC_ISSUER");
  if (issuer === customers) invalid("STAFF_OIDC_ISSUER");
  return {
    timeout: get("TIMEOUT_MS"),
    webOrigin: get("ADMIN_ORIGIN"),
    mailSecrets: some(get("STAFF_MAIL_SECRET"), get("STAFF_MAIL_SECRET_PREVIOUS")),
    // Nothing while the owner has not decided where the anchors are kept.
    anchors: get("AUDIT_ANCHOR_FILE"),
    staff: {
      issuer,
      operator: {
        id: get("STAFF_OIDC_OPERATOR_CLIENT_ID"),
        key: get("STAFF_OIDC_OPERATOR_KEY"),
      },
      console: get("STAFF_OIDC_CLIENT_ID"),
    },
    customers: {
      issuer: customers,
      operator: { id: get("OIDC_OPERATOR_CLIENT_ID"), key: get("OIDC_OPERATOR_KEY") },
    },
  };
}
export type Operations = ReturnType<typeof operations>;
// What a ceremony on the command line needs besides the database of the owner.
export function ceremonies(env: Environment) {
  const stage = stageOf(env);
  const get = reader(env, stage, "migrate");
  return {
    issuer: get("STAFF_OIDC_ISSUER"),
    audience: get("STAFF_OIDC_AUDIENCE"),
    client: get("STAFF_OIDC_CEREMONY_CLIENT_ID"),
    webOrigin: get("ADMIN_ORIGIN"),
    mailSecrets: some(get("STAFF_MAIL_SECRET"), get("STAFF_MAIL_SECRET_PREVIOUS")),
    timeout: get("TIMEOUT_MS"),
    // Minutes.
    token: get("BOOTSTRAP_MINUTES"),
    // Nothing while the owner has not decided.
    wait: get("RECOVERY_WAIT_MINUTES"),
    anchor: get("RECOVERY_ANCHOR"),
    contacts: get("RECOVERY_CONTACTS"),
  };
}
export type Ceremonies = ReturnType<typeof ceremonies>;
export const administration = (env: Environment) => common(env, "admin");
export type Shared = ReturnType<typeof administration>;
// What the process needs that programs ask whether a step may happen. The content of a step has at most
// 256 KiB. There is room for more, so that a larger one gets an answer that says so.
export function judging(env: Environment) {
  const shared = common(env, "policy");
  const get = reader(env, shared.stage, "policy");
  return {
    ...shared,
    body: 512 * 1024,
    port: get("POLICY_PORT"),
    approvalSecret: get("APPROVAL_SECRET"),
  };
}
export type Judging = ReturnType<typeof judging>;
